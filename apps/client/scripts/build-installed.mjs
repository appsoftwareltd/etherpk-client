/**
 * Builds the Installed Build (`installed-build.ts` says what it holds) into `build-installed/`, or the
 * `build-installed-<name>/` that `--out` names.
 *
 * It is the Client's ordinary production build with its pages captured: the built server is started
 * once on a free loopback port, with no setting but the public ones, and the shell page, the page an
 * EBook reads in and the settings file are saved from it. Nothing of the server ships.
 *
 * The server build goes to folders of its own, so this can run beside a web build or a test server
 * that serves one.
 *
 * Run via: pnpm build:installed (after build-extensions.mjs)
 */
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { build } from 'esbuild'

import { SETTINGS_FILE, SIZE_LIMIT_BYTES, checkInstalledBuild, installedSettings, isShippedFile, settingsFileOf, staticPage } from '../installed-build.ts'

const clientRoot = dirname(dirname(fileURLToPath(import.meta.url)))
/**
 * `--out <folder>` builds into another folder of the Client, with working folders of its own, so a
 * test can build a second Installed Build with other settings beside the first.
 */
const folder = outFolder(process.argv.slice(2))
const output = join(clientRoot, folder)
// Under node_modules, which a dev server in this folder does not watch.
const work = join(clientRoot, 'node_modules', '.cache', folder === 'build-installed' ? 'installed-build' : folder)
const serverBuild = join(work, 'server-build')
/** Assembled here and moved into place once it passes its check, so a failed run leaves no half of one. */
const staging = join(work, 'staging')

/**
 * The pages that answer with a policy of their own: the one an EBook reads in, the one an App Frame
 * opens and the one a video player is held in. The pages the frames of a Built-in Extension open
 * are found in the build (`framePagesOf`).
 */
const OWN_POLICY_PAGES = ['__etherpk-ebook/reader.html', '__etherpk-app/frame.html', '__etherpk-player/frame.html']
/** How long the built server may take to answer its first request. */
const SERVER_START_MS = 60_000

const settings = installedSettings(process.env)

rmSync(staging, { recursive: true, force: true })
const { status } = spawnSync('vite build', {
    cwd: clientRoot,
    shell: true,
    stdio: 'inherit',
    env: {
        ...process.env,
        // As in vite-build.mjs: a development `.env` must not make this a development build.
        NODE_ENV: 'production',
        INSTALLED_BUILD: 'true',
        INSTALLED_ACCOUNT_ISSUER: settings.accountIssuer ?? '',
        INSTALLED_WEB_CLIENT_URL: settings.webClientUrl ?? '',
        SVELTEKIT_OUT_DIR: relative(clientRoot, join(work, 'kit')),
        INSTALLED_SERVER_DIR: serverBuild,
    },
})
if (status !== 0) process.exit(status ?? 1)

const client = join(serverBuild, 'client')
cpSync(client, staging, {
    recursive: true,
    filter: (source) => {
        const path = relative(client, source).split(sep).join('/')
        return path === '' || isShippedFile(path) && isShippedFile(`${path}/`)
    },
})
await captureServedPages()
await build({
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2022',
    entryPoints: [join(clientRoot, 'src/service-worker/installed.ts')],
    outfile: join(staging, 'service-worker.js'),
})

const files = new Map(readdirSync(staging, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
        const path = join(entry.parentPath, entry.name)
        return [relative(staging, path).split(sep).join('/'), readFileSync(path)]
    }))
const problems = checkInstalledBuild(files, { secrets: privateValues(), sizeLimit: SIZE_LIMIT_BYTES })
if (problems.length > 0) {
    console.error(`build-installed: the build is not fit to ship:\n- ${problems.join('\n- ')}`)
    process.exit(1)
}
rmSync(output, { recursive: true, force: true })
renameSync(staging, output)
const size = [...files.values()].reduce((sum, content) => sum + content.byteLength, 0)
console.log(`build-installed: ${files.size} files, ${(size / 1024 / 1024).toFixed(1)} MB, in ${output}`)

/** Start the built server, save what only it can say, and stop it. */
async function captureServedPages() {
    const port = await freePort()
    const origin = `http://127.0.0.1:${port}`
    const server = spawn(process.execPath, [join(serverBuild, 'index.js')], {
        // The whole environment it gets: a private setting of this machine cannot reach a page.
        env: { PATH: process.env.PATH, HOST: '127.0.0.1', PORT: String(port), ORIGIN: origin, LOG_LEVEL: 'error', EXTENSION_DIRECTORY_URL: '', ...settings.publicEnvironment },
        stdio: ['ignore', 'ignore', 'inherit'],
    })
    const stopped = once(server, 'exit')
    try {
        const shell = await answered(`${origin}/offline-shell`, server)
        const page = staticPage(await shell.text(), policyOf(shell))
        save('index.html', page.html)
        save('csp.txt', page.policy)
        for (const path of [...OWN_POLICY_PAGES, ...framePagesOf(client)]) {
            const page = await answered(`${origin}/${path}`, server)
            save(path, await page.text())
            save(`${path}.csp.txt`, policyOf(page))
        }
        save('_app/env.js', await (await answered(`${origin}/_app/env.js`, server)).text())
        save(SETTINGS_FILE, settingsFileOf(settings))
    } finally {
        server.kill()
        await stopped
    }
}

/**
 * The page the frames of each Built-in Extension that runs in frames open (ADR 0236), as the build
 * lists them with the extensions' files: each has a policy of its own, written from its manifest.
 */
function framePagesOf(clientBuild) {
    let listed
    try {
        listed = JSON.parse(readFileSync(join(clientBuild, 'extensions', 'built-in-files.json'), 'utf8'))
    } catch {
        return []
    }
    return listed.filter((path) => typeof path === 'string' && path.startsWith('/__etherpk-extension/')).map((path) => path.slice(1))
}

function save(path, text) {
    const file = join(staging, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
}

function policyOf(response) {
    const policy = response.headers.get('content-security-policy')
    if (!policy) throw new Error(`${response.url} was served with no Content-Security-Policy.`)
    return policy
}

/** The server's answer, waiting for it to start. Fails at once when the server has stopped. */
async function answered(url, server) {
    const deadline = Date.now() + SERVER_START_MS
    for (;;) {
        if (server.exitCode !== null) throw new Error(`The built server stopped with ${server.exitCode} before it answered ${url}.`)
        const response = await fetch(url).catch(() => null)
        if (response?.ok) return response
        if (response) throw new Error(`${url} answered ${response.status}.`)
        if (Date.now() > deadline) throw new Error(`The built server did not answer ${url}.`)
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
}

async function freePort() {
    const probe = createServer().listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const { port } = probe.address()
    probe.close()
    await once(probe, 'close')
    return port
}

/** This machine's private settings that look like credentials, which no file of the build may hold. */
function privateValues() {
    const local = join(clientRoot, '.env')
    const all = { ...(existsSync(local) ? parseEnv(readFileSync(local, 'utf8')) : {}), ...process.env }
    return Object.fromEntries(Object.entries(all).filter(([name, value]) => /SECRET|PASSWORD|TOKEN|_AUTH$|_KEY$/.test(name) && !name.startsWith('PUBLIC_') && (value ?? '').length >= 12))
}

/** The folder to build into: `build-installed`, or a `build-installed-<name>` that `--out` names. */
function outFolder(args) {
    const at = args.indexOf('--out')
    if (at === -1) return 'build-installed'
    const name = args[at + 1] ?? ''
    if (!/^build-installed-[a-z0-9-]+$/.test(name)) throw new Error(`--out must name a folder build-installed-<name>, not "${name}".`)
    return name
}
