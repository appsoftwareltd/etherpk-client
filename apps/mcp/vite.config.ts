import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { readFileSync } from 'node:fs'

import { headlessExternal } from './src/bundle-imports'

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

/**
 * What an installed Headless Client has: the packages in `dependencies`, and no others. A bare import
 * of any other package stops the build (src/bundle-imports.ts), since the bundle would start only
 * where an installer happened to hoist that package.
 */
const { dependencies } = JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }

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
            // Two entries: `etherpk-mcp git` is a process that loads nothing of the account (ADR 0202).
            // A part of the Client's library that the app fetches when it is first needed, such as the
            // table of Node icons, is a file of its own in dist, which the package publishes with the rest.
            input: { main: resolve(here, 'src/main.ts'), 'git-bridge': resolve(here, 'src/git-bridge/main.ts') },
            output: { entryFileNames: '[name].js', format: 'es' },
            external: headlessExternal({ dependencies: Object.keys(dependencies), bundled: isBundled }),
        },
    },
    ssr: {
        // Vite's SSR build externalises bare imports by default; the shared package is source.
        noExternal: [...bundled],
    },
})
