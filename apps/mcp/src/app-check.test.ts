import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { anyError, appInputs, checkApp, describeReport, previewPage, readInput, runAdvice, type AppReport } from './app-check'
import { chromiumOnThisMachine, warmChromium, WARM_UP_TIMEOUT } from './chromium-fixture'
import { launchChromium } from './diagrams'

describe('the apps a file holds', () => {
    it('reads every app block of a document, and the whole of any other file as one block', () => {
        const page = '- Garden\n  ```app\n  <title>One</title>\n  ```\n- ```js\n  1\n  ```\n```app\n<title>Two</title>\n```'
        expect(appInputs('/graph/pages/Garden.md', page, undefined)).toEqual([
            { label: '/graph/pages/Garden.md, line 2', body: '<title>One</title>', base: '/graph/pages' },
            { label: '/graph/pages/Garden.md, line 8', body: '<title>Two</title>', base: '/graph/pages' },
        ])
        expect(appInputs('/work/beans.html', '<title>Beans</title>', '/graph')).toEqual([{ label: '/work/beans.html', body: '<title>Beans</title>', base: '/graph/pages' }])
    })
})

describe('the file an app command is given', () => {
    let dir: string
    beforeAll(async () => {
        dir = await mkdtemp(join(tmpdir(), 'app-check-input-'))
        await mkdir(join(dir, 'pages'))
        await writeFile(join(dir, 'pages', 'Garden.md'), '- water the beans')
    })
    afterAll(() => rm(dir, { recursive: true }))

    it('is read as text', async () => {
        expect(await readInput(join(dir, 'pages', 'Garden.md'))).toBe('- water the beans')
    })

    // The sentence is all a person or an agent sees of the fault. Node's own has a code and no advice.
    it('says in plain words that a file is not there, with its whole path and what to do', async () => {
        const missing = join(dir, 'pages', 'Kitchen.md')
        await expect(readInput(missing)).rejects.toThrow(new Error(`${missing} is not a file on this device. Check the path.`))
        await expect(readInput(missing)).rejects.not.toThrow(/ENOENT|no such file/)
        // The fault itself is kept for whoever debugs it.
        await expect(readInput(missing)).rejects.toMatchObject({ cause: { code: 'ENOENT' } })
    })

    it('says the same of a folder, and of a path through a file', async () => {
        await expect(readInput(join(dir, 'pages'))).rejects.toThrow(`${join(dir, 'pages')} is not a file on this device. Check the path.`)
        const through = join(dir, 'pages', 'Garden.md', 'Beds.md')
        await expect(readInput(through)).rejects.toThrow(`${through} is not a file on this device. Check the path.`)
    })

    // An administrator reads every file, and Windows has no such permission to take away.
    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says when the file is there and may not be read', async () => {
        const locked = join(dir, 'pages', 'Shed.md')
        await writeFile(locked, '- oil the hinges')
        await chmod(locked, 0o000)
        await expect(readInput(locked)).rejects.toThrow(new Error(`${locked} could not be read: your account on this device does not have permission to read the file.`))
    })
})

describe('the report of an app that was not run', () => {
    it('gives the advice from its text, and says why it was not run', async () => {
        const report = await checkApp({ label: 'beans.html', body: '<title>Beans</title><script>localStorage.setItem("a", "b")</script>', base: '/nowhere' }, null)
        const text = describeReport(report, 'Not run: no browser is set up.')
        expect(text).toContain('beans.html: "Beans", 1 KB, its frame follows its content')
        expect(text).toContain('Warning: The app uses localStorage.')
        expect(text).toContain('Not run: no browser is set up.')
        expect(anyError([report])).toBe(false)
    })

    it('is an error when an import cannot be used', async () => {
        const report = await checkApp({ label: 'a.html', body: '<script type="importmap">{ "imports": { "seeds": "./seeds.js" } }</script>', base: '/nowhere' }, null)
        expect(anyError([report])).toBe(true)
    })

    it('says once what every run saw, and names the runs for what only some saw', () => {
        const run = { started: true, errors: [], refused: [], contentHeight: 300, heldAt: null, scrollsSideways: false, screenshot: null }
        const report: AppReport = {
            label: 'a.html',
            title: 'A',
            bytes: 10,
            height: null,
            advice: [],
            runs: [
                { ...run, theme: 'light', width: 1100, errors: ['boom'] },
                { ...run, theme: 'light', width: 390, errors: ['boom'], scrollsSideways: true },
            ],
        }
        expect(runAdvice(report)).toEqual([
            { level: 'error', code: 'script-error', message: 'A script failed: boom' },
            { level: 'warning', code: 'sideways', message: 'The app is wider than its frame and scrolls sideways (light, 390 px).' },
        ])
    })
})

describe('the preview page', () => {
    it('holds each app’s document for both themes, with nothing that could end its script', async () => {
        const page = await previewPage([{ label: 'a.html', body: '<title>Seeds</title><p>a</p><script>"</script>"</script>', base: '/nowhere' }])
        expect(page).toContain('<h2>Seeds <small>a.html</small></h2>')
        expect(page).toContain(`sandbox="allow-scripts"`)
        const script = page.slice(page.lastIndexOf('<script>'))
        expect(script.indexOf('</script>')).toBe(script.length - '</script></body></html>'.length)
    })
})

const chromium = chromiumOnThisMachine()

describe.skipIf(!chromium)('running an app in Chromium', () => {
    let browser: Awaited<ReturnType<typeof launchChromium>>
    let folder: string
    const env = { ...process.env, ETHERPK_CHROMIUM: chromium ?? '' }
    const check = (body: string, base = folder) => checkApp({ label: 'app.html', body, base }, browser)

    beforeAll(async () => {
        await warmChromium(chromium)
        browser = await launchChromium(env)
        folder = await mkdtemp(join(tmpdir(), 'app-check-'))
    }, WARM_UP_TIMEOUT)
    afterAll(async () => {
        await browser?.close()
        await rm(folder, { recursive: true, force: true })
    })

    it('runs an app that keeps to the frame in both themes and both widths, and finds nothing', async () => {
        const report = await check('<title>Beans</title><p id="n">0</p><script>document.getElementById("n").textContent = "1"</script>')
        expect(report.runs.map((run) => `${run.theme} ${run.width}`)).toEqual(['light 1100', 'light 390', 'dark 1100', 'dark 390'])
        expect(report.runs.every((run) => run.started && run.errors.length === 0 && run.refused.length === 0)).toBe(true)
        expect(runAdvice(report)).toEqual([])
        expect(describeReport(report, null)).toContain('it started, and no script failed.')
    }, 60_000)

    it('says what a script got wrong, such as using storage the frame does not have', async () => {
        const report = await check('<title>Beans</title><script>localStorage.setItem("a", "b")</script>')
        expect(runAdvice(report).map((entry) => entry.code)).toEqual(['script-error'])
        expect(runAdvice(report)[0].message).toMatch(/^A script failed: .*localStorage/)
        expect(anyError([report])).toBe(true)
    }, 60_000)

    it('says what the frame refused to load, once, where the block’s text did not already name it', async () => {
        // An address a script puts together is one the text cannot name.
        const built = await check("<title>Beans</title><script>const i = new Image(); i.src = 'https://pictures.' + 'example/pea.png'; document.body.append(i)</script>")
        expect(runAdvice(built).filter((entry) => entry.code === 'refused')).toEqual([{ level: 'warning', code: 'refused', message: 'The frame refused https://pictures.example/pea.png (img-src).' }])
        const written = await check('<title>Beans</title><img src="https://pictures.example/pea.png">')
        expect(written.advice.map((entry) => entry.code)).toEqual(['load-refused'])
        expect(runAdvice(written)).toEqual([])
    }, 60_000)

    it('says when a frame that follows its content would stop following, and when content is wider than the frame', async () => {
        const growing = await check('<title>Grows</title><div id="d" style="height:100px"></div><script>let h = 100; setInterval(() => { h += 20; document.getElementById("d").style.height = h + "px" }, 160)</script>')
        expect(runAdvice(growing).map((entry) => entry.code)).toContain('height-held')
        const wide = await check('<title>Wide</title><div style="width:800px">Beans</div>')
        expect(runAdvice(wide).find((entry) => entry.code === 'sideways')?.message).toBe('The app is wider than its frame and scrolls sideways (light, 390 px; dark, 390 px).')
    }, 60_000)

    it('runs an app with a library kept in the graph’s assets', async () => {
        await mkdir(join(folder, 'assets'), { recursive: true })
        await writeFile(join(folder, 'assets', 'seeds.0f0f0f0f.js'), "export const seeds = ['bean', 'pea']")
        const body = '<title>Seeds</title><script type="importmap">{ "imports": { "seeds": "../assets/seeds.0f0f0f0f.js" } }</script><p id="list"></p><script type="module">import { seeds } from "seeds"; document.getElementById("list").textContent = seeds.join(", "); if (!seeds.length) throw new Error("no seeds")</script>'
        const report = await check(body, join(folder, 'pages'))
        expect(report.runs).toHaveLength(4)
        expect(runAdvice(report)).toEqual([])
        const missing = await check(body.replace('seeds.0f0f0f0f.js', 'peas.0f0f0f0f.js'), join(folder, 'pages'))
        expect(missing.runs).toEqual([])
        expect(missing.advice.map((entry) => entry.code)).toEqual(['import-missing'])
    }, 60_000)
})
