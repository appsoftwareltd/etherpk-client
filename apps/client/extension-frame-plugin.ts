/**
 * Vite plugin: the Frame Runtime (ADR 0236), as `virtual:etherpk-extension-frame`, which the frame
 * page's route answers with. One script, bundled from `src/lib/extensions/frame/runtime/main.ts` and
 * written into the page itself, because a document with no origin can load nothing from this server
 * and none of its requests reach the service worker. The page's policy names the script by its hash:
 * never by a nonce, which a script's own `import()` would carry on to any host.
 */
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import type { Plugin } from 'vite'

const VIRTUAL_ID = 'virtual:etherpk-extension-frame'
const RESOLVED_ID = `\0${VIRTUAL_ID}`
const ENTRY = fileURLToPath(new URL('./src/lib/extensions/frame/runtime/main.ts', import.meta.url))
const API = fileURLToPath(new URL('../../packages/extension-api/src/index.ts', import.meta.url))

/** The runtime as one script, and every file it was made from. */
export async function bundleFrameRuntime(): Promise<{ script: string; hash: string; inputs: string[] }> {
    const result = await build({
        entryPoints: [ENTRY],
        bundle: true,
        format: 'iife',
        target: 'es2022',
        minify: true,
        write: false,
        metafile: true,
        legalComments: 'none',
        logLevel: 'silent',
        alias: { '@appsoftwareltd/etherpk-extension-api': API },
    })
    // Inside an inline script, so no closing tag may appear in it.
    const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
    return { script, hash: createHash('sha256').update(script).digest('base64'), inputs: Object.keys(result.metafile.inputs) }
}

export function extensionFramePlugin(): Plugin {
    return {
        name: 'etherpk-extension-frame',
        resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : undefined),
        async load(id) {
            if (id !== RESOLVED_ID) return undefined
            const { script, hash, inputs } = await bundleFrameRuntime()
            for (const input of inputs) this.addWatchFile(input)
            return `export const script = ${JSON.stringify(script)}\nexport const hash = ${JSON.stringify(hash)}\n`
        },
    }
}
