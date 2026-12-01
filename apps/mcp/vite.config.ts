import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { builtinModules } from 'node:module'

const here = fileURLToPath(new URL('.', import.meta.url))

/**
 * A Node bundle of the headless client. `#lib` resolves into the client's own source, so the
 * sync engine, crypto, index and server store are compiled in rather than copied (ADR 0072).
 * Everything else that is a real package stays external and is installed with this one; the
 * shared workspace package exports TypeScript source, so it has to be bundled too.
 */
const bundled = new Set([
    '@appsoftwareltd/etherpk-shared',
    '@appsoftwareltd/etherpk-themes',
    // Modules the Headless Client shares with the app ask whether they run in an installed app, which
    // the Headless Client never is. TypeScript source, as the shared package is.
    '@appsoftwareltd/etherpk-native-bridge',
    // The Graph View's model, for graph_insights and graph_path (ADR 0122): TypeScript source while
    // the extension is built in this repository.
    '@appsoftwareltd/etherpk-extension-graph-view',
    // The maps extension's `/picture`, for the basemap a published map is drawn over (ADR 0118).
    '@appsoftwareltd/etherpk-extension-maps',
    // The Excalidraw extension's `/format`, for the name of the fence a publish draws (ADR 0175).
    '@appsoftwareltd/etherpk-extension-excalidraw',
])
/** A bundled package, or one of its entry points (`@appsoftwareltd/etherpk-extension-graph-view/model`). */
const isBundled = (id: string) => [...bundled].some((name) => id === name || id.startsWith(`${name}/`))

export default defineConfig({
    // The Client's library reads this build setting in a Native App (apps/client/src/app.d.ts).
    define: { __INSTALLED_BUILD__: 'null' },
    resolve: {
        alias: {
            '#lib': resolve(here, '../client/src/lib'),
        },
    },
    build: {
        target: 'node24',
        ssr: true,
        outDir: 'dist',
        emptyOutDir: true,
        sourcemap: true,
        minify: false,
        rollupOptions: {
            input: resolve(here, 'src/main.ts'),
            output: { entryFileNames: 'main.js', format: 'es' },
            external: (id) =>
                builtinModules.includes(id) ||
                id.startsWith('node:') ||
                (!id.startsWith('.') && !id.startsWith('/') && !id.startsWith('#lib') && !isBundled(id) && !id.includes('/client/src/lib')),
        },
    },
    ssr: {
        // Vite's SSR build externalises bare imports by default; the shared package is source.
        noExternal: [...bundled],
    },
})
