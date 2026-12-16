/**
 * `etherpk-mcp app check` and `app preview`: run an App Block as EtherPK runs it, before a person sees
 * it (ADR 0219, ADR 0220). An agent that writes an app can otherwise only find out what the App Frame
 * refuses by handing the app over and waiting to hear.
 *
 * Both build the document with the Client's own `buildAppDocument`, so the frame here holds the same
 * policy, base styles, colour variables and runtime as the frame in EtherPK and on a published page.
 * The frame is sandboxed to scripts and carries the policy in its document, as a published page's
 * frame does. `app check` adds the advice read from the block's text (app-advice.ts), then runs the
 * app in the Chromium `diagrams setup` installs, in the light and dark theme, at a desktop's and a
 * phone's width, and says what failed, what was refused and how the frame's height would behave.
 */
import { mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'

import { adviseOnApp, appBlocksIn, followAppHeights, type AppAdvice, type HeightReport } from '#lib/document/app/app-advice.js'
import { APP_HEIGHT_DEFAULT, APP_HEIGHT_MAX, clampAppHeight, importsNotKept, readAppSource, type AppSource } from '#lib/document/app/app-block.js'
import { APP_COLOURS_DARK, APP_COLOURS_LIGHT, buildAppDocument, escapeAttribute } from '#lib/document/app/app-document.js'
import { APP_FRAME_ALLOW, APP_FRAME_SANDBOX } from '#lib/document/app/app-frame-policy.js'
import { readAppModules } from '#lib/document/app/app-imports.js'

type Browser = import('playwright-core').Browser

/** One App Block to check: where it came from, its text, and where its kept imports are read from. */
export interface AppInput {
    /** What to call it in a report: the file, and the line its fence opens on in a document. */
    label: string
    body: string
    /** The folder an Asset Reference (`../assets/<name>`) is read against. */
    base: string
}

/** The apps a file holds: every App Block of a markdown document, or the whole file as one block. */
export function appInputs(file: string, text: string, folder: string | undefined): AppInput[] {
    // A reference is written from a document in pages/ or journals/, so it is read from one of them.
    const base = folder ? join(folder, 'pages') : dirname(resolve(file))
    if (extname(file).toLowerCase() !== '.md') return [{ label: file, body: text, base }]
    return appBlocksIn(text).map((block) => ({ label: `${file}, line ${block.line}`, body: block.body, base }))
}

export type AppTheme = 'light' | 'dark'

/** One run of an app in the browser. */
export interface AppRun {
    theme: AppTheme
    width: number
    started: boolean
    errors: string[]
    refused: string[]
    /** The last height the app's content reported, in pixels, or null when it reported none. */
    contentHeight: number | null
    /** When a frame that follows its content would have stopped following, in ms from the start, or null. */
    heldAt: number | null
    scrollsSideways: boolean
    screenshot: string | null
}

export interface AppReport {
    label: string
    title: string
    bytes: number
    /** The height the block names, or null when its frame follows its content. */
    height: number | null
    advice: AppAdvice[]
    runs: AppRun[]
}

/** The widths an app is run at: a desktop's pane and a phone's screen. */
export const APP_CHECK_WIDTHS = [1100, 390] as const
/** How long an app has to say it started, and how long it then runs before it is read. */
const START_MS = 15_000
const SETTLE_MS = 2_500

/**
 * Where the page around an app's frame is served from, by a route of the check's own browser context,
 * so the frame's parent has an origin, as it has in EtherPK. A sandboxed frame inside a page with no
 * site (`page.setContent` on `about:blank`) stops Chrome 159 outright, in a check of its site isolation.
 * `.invalid` is a name that never resolves, so nothing else can answer for it.
 */
const HOST_URL = 'https://app-check.invalid/'

/** A page that holds one app's frame, as a published page holds it, and keeps what the frame says. */
function hostPage(appDocument: string, source: AppSource, background: string): string {
    const height = clampAppHeight(source.height ?? APP_HEIGHT_DEFAULT)
    const follows = source.height === null
    return [
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>App check</title>',
        `<style>html,body{margin:0;background:${background}}iframe{display:block;width:100%;border:0}</style></head><body>`,
        `<iframe id="app" title="${escapeAttribute(source.title)}" sandbox="${APP_FRAME_SANDBOX}" allow="${APP_FRAME_ALLOW}" height="${height}" srcdoc="${escapeAttribute(appDocument)}"></iframe>`,
        '<script>',
        'window.__appReports=[];var frame=document.getElementById("app");',
        'addEventListener("message",function(e){var d=e.data;if(e.source!==frame.contentWindow||!d||d.etherpkApp!==1)return;',
        'window.__appReports.push({type:String(d.type),height:Number(d.height),message:String(d.message||""),at:performance.now()});',
        `if(${follows}&&d.type==="height"&&isFinite(d.height))frame.height=String(Math.min(${APP_HEIGHT_MAX},Math.max(80,Math.round(d.height))))});`,
        '</script></body></html>',
    ].join('')
}

/**
 * A listener added to the app's document for a check, and only for a check: it tells the page around
 * the frame what the policy refused. A browser writes those refusals to the frame's own console, which
 * a sandboxed frame with no origin does not share with the page.
 */
const REFUSALS =
    "<script>document.addEventListener('securitypolicyviolation',function(e){parent.postMessage({etherpkApp:1,type:'refused',message:'The frame refused '+(e.blockedURI==='inline'?'an inline script or style':e.blockedURI==='eval'?'eval':e.blockedURI||'a load')+' ('+e.effectiveDirective+')'},'*')})</script>"

/** The app's document with {@link REFUSALS} at the end of its head, after EtherPK's own scripts. */
export function withRefusalReports(appDocument: string): string {
    const at = appDocument.indexOf('</head><body>')
    return at < 0 ? appDocument : appDocument.slice(0, at) + REFUSALS + appDocument.slice(at)
}

interface FrameReport {
    type: string
    height: number
    message: string
    at: number
}

async function runOnce(browser: Browser, source: AppSource, modules: ReadonlyMap<string, string>, theme: AppTheme, width: number, screenshot: string | null): Promise<AppRun> {
    const colours = theme === 'dark' ? APP_COLOURS_DARK : APP_COLOURS_LIGHT
    const appDocument = buildAppDocument(source, { modules, theme, colours })
    // The device says the other theme, so an app that asks the device instead of the page shows it in the screenshot.
    const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme === 'dark' ? 'light' : 'dark' })
    try {
        const host = hostPage(withRefusalReports(appDocument), source, colours.background)
        await context.route(HOST_URL, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: host }))
        const page = await context.newPage()
        await page.goto(HOST_URL)
        const reports = () => page.evaluate(() => (window as unknown as { __appReports: FrameReport[] }).__appReports)
        const started = await page
            .waitForFunction(() => (window as unknown as { __appReports: FrameReport[] }).__appReports.some((report) => report.type === 'started'), undefined, { timeout: START_MS })
            .then(() => true, () => false)
        if (started) await page.waitForTimeout(SETTLE_MS)
        const said = await reports()
        const heights: HeightReport[] = said.filter((report) => report.type === 'height' && Number.isFinite(report.height)).map((report) => ({ at: report.at, height: report.height }))
        const frame = page.frames().find((candidate) => candidate !== page.mainFrame())
        const scrollsSideways = started && frame ? await frame.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1).catch(() => false) : false
        if (screenshot) {
            await mkdir(dirname(screenshot), { recursive: true })
            await page.locator('#app').screenshot({ path: screenshot })
        }
        return {
            theme,
            width,
            started,
            errors: [...new Set(said.filter((report) => report.type === 'error').map((report) => report.message))],
            refused: [...new Set(said.filter((report) => report.type === 'refused').map((report) => report.message))],
            contentHeight: heights.at(-1)?.height ?? null,
            heldAt: source.height === null ? followAppHeights(heights).heldAt : null,
            scrollsSideways,
            screenshot,
        }
    } finally {
        await context.close()
    }
}

/** A file name from a label (the file's own name and the block's line), for a screenshot. */
function slug(label: string): string {
    return basename(label).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'app'
}

/**
 * Check one app: the advice its text gives, then a run in each theme at each width when there is a
 * browser and EtherPK would start the app. Screenshots go in `out` when it is given.
 */
export async function checkApp(input: AppInput, browser: Browser | null, out?: string): Promise<AppReport> {
    const source = readAppSource(input.body)
    const advice = adviseOnApp(input.body)
    const report: AppReport = { label: input.label, title: source.title, bytes: new TextEncoder().encode(input.body).byteLength, height: source.height, advice, runs: [] }
    // EtherPK starts no app whose import map it cannot use, or that imports a file the graph has no copy of.
    if (!browser || source.importMapProblem !== null || source.imports.some((entry) => entry.kind === 'unsupported') || importsNotKept(source).length > 0) return report
    const { modules, missing } = await readAppModules(source, async (reference) => {
        try {
            return { bytes: new Uint8Array(await readFile(resolve(input.base, decodeURI(reference)))) }
        } catch {
            return null
        }
    })
    for (const entry of missing) {
        advice.push({ level: 'error', code: 'import-missing', message: `"${entry.specifier}" imports ${entry.name}, and ${resolve(input.base, '../assets', entry.name)} could not be read: ${entry.reason} Pass --folder with the graph's folder.` })
    }
    if (missing.length > 0) return report
    // The four runs are independent, each in a browser context of its own, so they run at once.
    const runs = (['light', 'dark'] as const).flatMap((theme) => APP_CHECK_WIDTHS.map((width) => ({ theme, width })))
    report.runs = await Promise.all(runs.map(({ theme, width }) => runOnce(browser, source, modules, theme, width, out ? join(out, `${slug(input.label)}-${theme}-${width}.png`) : null)))
    return report
}

/** What the runs showed, as advice, each said once with the runs it was seen in when not all of them. */
export function runAdvice(report: AppReport): AppAdvice[] {
    if (report.runs.length === 0) return []
    const advice: AppAdvice[] = []
    const where = (runs: AppRun[]) => (runs.length === report.runs.length ? '' : ` (${runs.map((run) => `${run.theme}, ${run.width} px`).join('; ')})`)
    const seen = (pick: (run: AppRun) => string[]) => {
        const all = new Map<string, AppRun[]>()
        for (const run of report.runs) for (const said of pick(run)) all.set(said, [...(all.get(said) ?? []), run])
        return all
    }
    const notStarted = report.runs.filter((run) => !run.started)
    if (notStarted.length > 0) advice.push({ level: 'error', code: 'not-started', message: `The app did not start within ${START_MS / 1000} seconds${where(notStarted)}. A script that never finishes stops the page.` })
    for (const [message, runs] of seen((run) => run.errors)) advice.push({ level: 'error', code: 'script-error', message: `A script failed: ${message}${where(runs)}` })
    for (const [message, runs] of seen((run) => run.refused)) {
        // An address the block's text already names is said once, by the advice read from the text.
        const address = /^The frame refused (\S+) \(/.exec(message)?.[1]
        if (address && report.advice.some((entry) => entry.message.includes(address))) continue
        advice.push({ level: 'warning', code: 'refused', message: `${message}${where(runs)}.` })
    }
    const held = report.runs.filter((run) => run.heldAt !== null)
    if (held.length > 0) {
        advice.push({ level: 'warning', code: 'height-held', message: `The app changed its height so often that EtherPK would stop following it${where(held)}. Set a height with <meta name="etherpk:height" content="...">.` })
    }
    const tall = report.runs.filter((run) => report.height === null && (run.contentHeight ?? 0) > APP_HEIGHT_MAX)
    if (tall.length > 0) {
        advice.push({ level: 'warning', code: 'too-tall', message: `The app's content is ${Math.max(...tall.map((run) => run.contentHeight ?? 0))} pixels tall, and a frame is ${APP_HEIGHT_MAX} at most${where(tall)}. Set a height, and let the app scroll inside its frame.` })
    }
    const sideways = report.runs.filter((run) => run.scrollsSideways)
    if (sideways.length > 0) advice.push({ level: 'warning', code: 'sideways', message: `The app is wider than its frame and scrolls sideways${where(sideways)}.` })
    return advice
}

const MARK: Record<AppAdvice['level'], string> = { error: 'Error:  ', warning: 'Warning:', note: 'Note:   ' }

/** The report a person or an agent reads, as lines of text. */
export function describeReport(report: AppReport, browserNote: string | null): string {
    const height = report.height === null ? 'its frame follows its content' : `${report.height} pixels tall`
    const lines = [`${report.label}: "${report.title}", ${Math.max(1, Math.round(report.bytes / 1024))} KB, ${height}`]
    const advice = [...report.advice, ...runAdvice(report)]
    for (const entry of advice) lines.push(`  ${MARK[entry.level]} ${entry.message}`)
    if (report.runs.length > 0) {
        const shots = report.runs.flatMap((run) => (run.screenshot ? [run.screenshot] : []))
        lines.push(`  Ran in Chromium in the light and dark theme, ${APP_CHECK_WIDTHS.join(' and ')} pixels wide${advice.some((entry) => entry.level === 'error') ? '.' : ': it started, and no script failed.'}`)
        if (shots.length > 0) lines.push(`  Screenshots: ${shots.join(', ')}`)
    } else if (browserNote) lines.push(`  ${browserNote}`)
    else if (!advice.some((entry) => entry.level === 'error')) lines.push('  Not run: EtherPK would not start this app until each import has a copy in the graph.')
    else lines.push('  Not run, because of the errors above.')
    return lines.join('\n')
}

/** Whether any report holds an error, which makes the command fail. */
export function anyError(reports: readonly AppReport[]): boolean {
    return reports.some((report) => [...report.advice, ...runAdvice(report)].some((entry) => entry.level === 'error'))
}

/** The page `app preview` serves: each app of the file in its own frame, with a switch between the two themes. */
export async function previewPage(inputs: readonly AppInput[]): Promise<string> {
    const apps: { title: string; label: string; height: number | null; light: string; dark: string }[] = []
    for (const input of inputs) {
        const source = readAppSource(input.body)
        const { modules } = await readAppModules(source, async (reference) => {
            try {
                return { bytes: new Uint8Array(await readFile(resolve(input.base, decodeURI(reference)))) }
            } catch {
                return null
            }
        })
        apps.push({
            title: source.title,
            label: input.label,
            height: source.height,
            light: buildAppDocument(source, { modules, theme: 'light', colours: APP_COLOURS_LIGHT }),
            dark: buildAppDocument(source, { modules, theme: 'dark', colours: APP_COLOURS_DARK }),
        })
    }
    const frames = apps
        .map(
            (app, n) =>
                `<section><h2>${escapeAttribute(app.title)} <small>${escapeAttribute(app.label)}</small></h2>` +
                `<iframe data-n="${n}" data-follows="${app.height === null}" title="${escapeAttribute(app.title)}" sandbox="${APP_FRAME_SANDBOX}" allow="${APP_FRAME_ALLOW}" height="${clampAppHeight(app.height ?? APP_HEIGHT_DEFAULT)}"></iframe></section>`,
        )
        .join('')
    const documents = JSON.stringify(apps.map((app) => ({ light: app.light, dark: app.dark }))).replace(/</g, '\\u003c')
    return [
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>App preview</title>',
        '<style>body{margin:0;padding:16px;font:16px/1.5 system-ui,sans-serif}body.dark{background:#171717;color:#fafafa}body.light{background:#fff;color:#171717}',
        'iframe{display:block;width:100%;border:1px solid #a3a3a3;box-sizing:content-box}h2{font-size:1rem;margin:24px 0 8px}small{font-weight:normal;color:#737373}</style></head>',
        '<body class="light"><p role="group" aria-label="Theme"><button type="button" data-theme="light">Light</button> <button type="button" data-theme="dark">Dark</button></p>',
        '<p>Reload the page after you change the file. An app starts again when the theme changes, as it does in EtherPK.</p>',
        frames,
        `<script>var docs=${documents};var frames=[].slice.call(document.querySelectorAll("iframe"));`,
        'function show(theme){document.body.className=theme;frames.forEach(function(f){f.srcdoc=docs[Number(f.dataset.n)][theme]});',
        '[].forEach.call(document.querySelectorAll("button[data-theme]"),function(b){b.setAttribute("aria-pressed",String(b.dataset.theme===theme))})}',
        '[].forEach.call(document.querySelectorAll("button[data-theme]"),function(b){b.addEventListener("click",function(){show(b.dataset.theme)})});',
        `addEventListener("message",function(e){var d=e.data;if(!d||d.etherpkApp!==1||d.type!=="height"||!isFinite(d.height))return;frames.forEach(function(f){if(f.contentWindow===e.source&&f.dataset.follows==="true")f.height=String(Math.min(${APP_HEIGHT_MAX},Math.max(80,Math.round(d.height))))})});`,
        'show("light")</script></body></html>',
    ].join('')
}

/** Write the reports as JSON, for an agent that reads `--json`. */
export function reportsJson(reports: readonly AppReport[]): string {
    return JSON.stringify({ apps: reports.map((report) => ({ ...report, advice: [...report.advice, ...runAdvice(report)] })) }, null, 2)
}

/**
 * Why a file could not be read, in words a person can act on. The sentence is all the terminal
 * shows, and Node's own has a code and no advice. A fault with no sentence of its own keeps Node's.
 */
function whyNotRead(path: string, error: unknown): string {
    const code = (error as NodeJS.ErrnoException | null)?.code
    // Nothing there, a folder, or a path that goes through a file.
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') return `${path} is not a file on this device. Check the path.`
    if (code === 'EACCES' || code === 'EPERM') return `${path} could not be read: your account on this device does not have permission to read the file.`
    return `${path} could not be read: ${error instanceof Error ? error.message : String(error)}`
}

/**
 * Read a file, or standard input for `-`. A file that cannot be read is refused with its whole
 * path, so that a path typed from another folder shows where it was looked for, and the fault
 * itself is kept as the error's cause.
 */
export async function readInput(file: string): Promise<string> {
    if (file !== '-') {
        const path = resolve(file)
        // Read, and the failure put into words: asking first whether the file is there would leave
        // a moment for it to go.
        return readFile(path, 'utf8').catch((error: unknown) => {
            throw new Error(whyNotRead(path, error), { cause: error })
        })
    }
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    return Buffer.concat(chunks).toString('utf8')
}
