/**
 * The document an App Frame shows (ADR 0219, ADR 0220), built from an App Block's text and the text of
 * its kept imports. The Client and the publisher build it with this one function, so a published page
 * runs what the editor ran.
 *
 * The document holds everything the app needs, because its frame can fetch nothing:
 *
 * - its policy, in a `meta` tag (app-frame-policy.ts),
 * - a few colours as CSS variables, so an app can match the page around it,
 * - the text of each kept import, which a short script turns into `blob:` addresses and an import map
 *   before any of the app's own scripts run,
 * - the same script's reports to the page around the frame: that the app started, how tall its content
 *   is, and what failed (app-frame-protocol.ts).
 */
import { APP_HEIGHT_DEFAULT, type AppSource, clampAppHeight } from './app-block'
import { APP_FRAME_ALLOW, APP_FRAME_SANDBOX, appDocumentPolicy } from './app-frame-policy'

/** The colours an app is told, as CSS variables `--app-<name>`. */
export interface AppColours {
    background: string
    text: string
    muted: string
    border: string
    accent: string
}

/** The Client's own light and dark colours, for a page that names none. */
export const APP_COLOURS_LIGHT: AppColours = { background: '#ffffff', text: '#171717', muted: '#525252', border: '#d4d4d4', accent: '#0a66c2' }
export const APP_COLOURS_DARK: AppColours = { background: '#171717', text: '#fafafa', muted: '#a3a3a3', border: '#404040', accent: '#5ab3ff' }

export interface AppDocumentOptions {
    /** The text of each kept import, by the name the app imports it under. */
    modules: ReadonlyMap<string, string>
    /** `light` or `dark` where the page around the frame says which, `auto` to follow the device. */
    theme: 'light' | 'dark' | 'auto'
    /** The colours of the page around the frame, in place of the Client's own for `theme`. */
    colours?: AppColours
}

/** A colour as CSS writes one, and nothing that could end the declaration or the style element. */
const CSS_COLOUR = /^[#(),.%/\w\s-]{1,80}$/

function variables(colours: AppColours, fallback: AppColours): string {
    return (Object.keys(fallback) as (keyof AppColours)[]).map((name) => `--app-${name}:${CSS_COLOUR.test(colours[name]) ? colours[name].trim() : fallback[name]}`).join(';')
}

function baseStyle(options: AppDocumentOptions): string {
    const light = `color-scheme:light;${variables(options.theme === 'light' && options.colours ? options.colours : APP_COLOURS_LIGHT, APP_COLOURS_LIGHT)}`
    const dark = `color-scheme:dark;${variables(options.theme === 'dark' && options.colours ? options.colours : APP_COLOURS_DARK, APP_COLOURS_DARK)}`
    const scheme = options.theme === 'dark' ? `:root{${dark}}` : options.theme === 'light' ? `:root{${light}}` : `:root{${light}}@media (prefers-color-scheme:dark){:root{${dark}}}`
    return `${scheme}html{background:var(--app-background);color:var(--app-text);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}body{margin:0;padding:12px}`
}

const LINE_SEPARATORS = new RegExp('[\\u2028\\u2029]', 'g')

/** JSON that can sit inside a `script` element: no `<` to end the element or open a comment. */
function scriptJson(value: unknown): string {
    // U+2028 and U+2029 end a line in a script, as older browsers read one.
    return JSON.stringify(value).replace(/</g, '\\u003c').replace(LINE_SEPARATORS, (char) => (char === '\u2028' ? '\\u2028' : '\\u2029'))
}

/**
 * The script every app's document starts with. It runs before the app's own scripts, since it is in
 * the head and they are parsed after it, and an import map must come before the first module.
 */
const RUNTIME = [
    '(function(){',
    // WebRTC reaches the network past any policy, so an app has none (app-frame-policy.ts).
    "['RTCPeerConnection','webkitRTCPeerConnection','mozRTCPeerConnection','RTCDataChannel','RTCIceTransport'].forEach(function(n){try{Object.defineProperty(window,n,{value:undefined,writable:false,configurable:false})}catch(e){}});",
    "var send=function(m){m.etherpkApp=1;parent.postMessage(m,'*')};",
    "var held=document.getElementById('etherpk-app-modules');",
    'var modules=held?JSON.parse(held.textContent):{};var imports={};var any=false;',
    "for(var name in modules){imports[name]=URL.createObjectURL(new Blob([modules[name]],{type:'text/javascript'}));any=true}",
    "if(any){var map=document.createElement('script');map.type='importmap';map.textContent=JSON.stringify({imports:imports});document.head.appendChild(map)}",
    "addEventListener('error',function(e){send({type:'error',message:String(e.message||'A script failed').slice(0,300)})});",
    "addEventListener('unhandledrejection',function(e){var r=e.reason;send({type:'error',message:String(r&&r.message||r||'A promise was rejected').slice(0,300)})});",
    "var tell=function(){send({type:'height',height:Math.ceil(document.documentElement.getBoundingClientRect().height)})};",
    "addEventListener('load',function(){send({type:'started'});tell();if(window.ResizeObserver)new ResizeObserver(tell).observe(document.documentElement)});",
    '})()',
].join('')

/** The whole document for an app. */
export function buildAppDocument(source: AppSource, options: AppDocumentOptions): string {
    const modules: Record<string, string> = {}
    for (const [specifier, text] of options.modules) modules[specifier] = text
    return [
        '<!doctype html><html lang="en"><head><meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(appDocumentPolicy())}">`,
        '<meta http-equiv="x-dns-prefetch-control" content="off">',
        '<meta name="referrer" content="no-referrer">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<style>${baseStyle(options)}</style>`,
        `<script type="application/json" id="etherpk-app-modules">${scriptJson(modules)}</script>`,
        `<script>${RUNTIME}</script>`,
        '</head><body>',
        source.markup,
        '</body></html>',
    ].join('')
}

/** Text as the value of a double-quoted attribute. */
export function escapeAttribute(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** The file a published site keeps beside its pages: it sets a frame's height to what its app reports. */
export const APP_FRAMES_SCRIPT_PATH = 'app-frames.js'

/** That file's text. A frame is found by the window that spoke, and a height is held to what a frame may be. */
export const APP_FRAMES_SCRIPT = [
    "addEventListener('message',function(e){var d=e.data;if(!d||d.etherpkApp!==1||d.type!=='height'||typeof d.height!=='number'||!isFinite(d.height))return;",
    "var frames=document.querySelectorAll('iframe.app-frame[data-app-height=\"content\"]');",
    'for(var i=0;i<frames.length;i++)if(frames[i].contentWindow===e.source)frames[i].height=String(Math.min(2000,Math.max(80,Math.round(d.height))))});',
    '',
].join('\n')

/**
 * An app as a published page holds it: a sandboxed frame whose document is its `srcdoc`. Never a file
 * of its own, which could be opened directly and would then run in the site's own origin.
 */
export function publishedAppFrame(source: AppSource, modules: ReadonlyMap<string, string>): string {
    const document = buildAppDocument(source, { modules, theme: 'auto' })
    const height = source.height ?? APP_HEIGHT_DEFAULT
    const follows = source.height === null ? 'content' : 'fixed'
    return (
        `<figure class="app"><iframe class="app-frame" title="${escapeAttribute(source.title)}" sandbox="${APP_FRAME_SANDBOX}" allow="${APP_FRAME_ALLOW}" ` +
        `loading="lazy" width="100%" height="${clampAppHeight(height)}" data-app-height="${follows}" srcdoc="${escapeAttribute(document)}"></iframe></figure>\n`
    )
}
