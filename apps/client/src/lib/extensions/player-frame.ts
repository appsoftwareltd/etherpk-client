/**
 * The page a video player is framed in (ADR 0137, ADR 0236): a page of the Client's own, which
 * holds the player in a frame inside it.
 *
 * A frame can be sent to any address the policy of the page around it allows, with words in the
 * address. While the Client's own policy named the player hosts, a frame holding somebody's code
 * (an App Frame, an extension's frame) could send itself to one of them with a graph's text in the
 * address. So the Client's policy names no other site in `frame-src`, and only this page names the
 * players. It takes one video's address and nothing else of it (`playerAddress`), so a frame sent
 * here can tell a player's host which video, and no more.
 *
 * The page has no data of the Client's and asks for none. Its one script is allowed by its hash.
 */
import { PLAYER_ADDRESS_RULES, PLAYER_FRAME_HOSTS, type PlayerAddressRule } from '@appsoftwareltd/etherpk-shared/frame-hosts'

/** The page, on the Client's own origin. What to play is in the address's fragment, which no server is sent. */
export const PLAYER_FRAME_PATH = '/__etherpk-player/frame.html'

/** What the player inside the page carries: as `frames.ts` gives the page's own frame. */
const PLAYER_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox'
const PLAYER_ALLOW = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen'
const PLAYER_REFERRER_POLICY = 'strict-origin-when-cross-origin'

/** The address of the page for one player: the video's address and the frame's title, in the fragment. */
export function playerFrameAddress(options: { src: string; title: string }): string {
    return `${PLAYER_FRAME_PATH}#${encodeURIComponent(JSON.stringify({ src: options.src, title: options.title }))}`
}

/**
 * The page's one script. Plain JavaScript as text, since it is written into the page and named by
 * its hash. It reads what to play from the fragment, checks the address as `playerAddress` does, and
 * puts the player in the page. Anything else leaves the page empty.
 */
export function playerFrameScript(rules: readonly PlayerAddressRule[] = PLAYER_ADDRESS_RULES): string {
    return [
        '(function(){',
        `var rules=${JSON.stringify(rules)};`,
        'function address(src){var url;try{url=new URL(src)}catch(e){return null}',
        "if(url.protocol!=='https:'||url.username!==''||url.password!=='')return null;",
        'var rule=null;for(var i=0;i<rules.length;i++)if(rules[i].origin===url.origin)rule=rules[i];',
        'if(!rule||!new RegExp(rule.path).test(url.pathname))return null;',
        "if(url.hash!==''&&(typeof rule.fragment!=='string'||!new RegExp(rule.fragment).test(url.hash.slice(1))))return null;",
        'var seen={},ok=true;url.searchParams.forEach(function(value,name){',
        'if(seen[name]===true||!Object.prototype.hasOwnProperty.call(rule.params,name)||!new RegExp(rule.params[name]).test(value))ok=false;seen[name]=true});',
        'return ok?url.href:null}',
        'window.__playerAddress=address;',
        'var asked;try{asked=JSON.parse(decodeURIComponent(location.hash.slice(1)))}catch(e){return}',
        "if(!asked||typeof asked.src!=='string'||typeof asked.title!=='string')return;",
        'var src=address(asked.src);if(src===null)return;',
        "var frame=document.createElement('iframe');",
        `frame.setAttribute('sandbox',${JSON.stringify(PLAYER_SANDBOX)});`,
        `frame.setAttribute('allow',${JSON.stringify(PLAYER_ALLOW)});`,
        `frame.setAttribute('referrerpolicy',${JSON.stringify(PLAYER_REFERRER_POLICY)});`,
        "frame.setAttribute('allowfullscreen','');",
        'frame.title=asked.title.slice(0,200);frame.src=src;document.body.appendChild(frame)',
        '})()',
    ].join('')
}

/** The policy the page answers with, for a script whose SHA-256 is `scriptHash` (base64). */
export function playerFramePolicy(scriptHash: string, hosts: readonly string[] = PLAYER_FRAME_HOSTS): string {
    if (!/^[A-Za-z0-9+/]+=*$/.test(scriptHash)) throw new Error('The player page’s script has no hash to be allowed by.')
    return ["default-src 'none'", `script-src 'sha256-${scriptHash}'`, "style-src 'unsafe-inline'", `frame-src ${hosts.join(' ')}`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'"].join('; ')
}

/** The page: the script, and a player that fills it. */
export function playerFramePage(script: string): string {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Video</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#000}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><script>${script}</script></body></html>`
}
