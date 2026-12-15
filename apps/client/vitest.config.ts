import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'url'
import { resolve } from 'path'

import { compiledInExtensionFolders } from './compiled-in-extensions'
import { extensionFramePlugin } from './extension-frame-plugin'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
    // The Frame Runtime as the build has it, for the code that writes a Native App's frame pages.
    plugins: [extensionFramePlugin()],
    define: {
        // SvelteKit build-time constants — needed by error() helper in @sveltejs/kit
        __SVELTEKIT_DEV__: false,
        __SVELTEKIT_APP_VERSION_FILE__: JSON.stringify('/_app/version.json'),
        __SVELTEKIT_APP_VERSION_POLL_INTERVAL__: 0,
        // The release version vite.config.ts reads from package.json.
        __RELEASE_VERSION__: JSON.stringify('0.0.0-test'),
        __INSTALLED_BUILD__: 'null'
    },
    // Provide inline esbuild tsconfig so vitest doesn't try to resolve
    // ./.svelte-kit/tsconfig.json (which is only present after `svelte-kit sync`)
    esbuild: {
        tsconfigRaw: {
            compilerOptions: {
                target: 'ESNext',
                module: 'ESNext',
                moduleResolution: 'bundler',
                strict: true,
                esModuleInterop: true,
                skipLibCheck: true,
                allowJs: true,
                resolveJsonModule: true,
                verbatimModuleSyntax: true
            }
        }
    },
    resolve: {
        // Exact matches: a plain '$app/env' key would also catch '$app/env/private'.
        alias: [
            { find: /^\$app\/env\/private$/, replacement: resolve(__dirname, 'src/__mocks__/env.private.ts') },
            { find: /^\$app\/env\/public$/, replacement: resolve(__dirname, 'src/__mocks__/env.public.ts') },
            { find: /^\$app\/env$/, replacement: resolve(__dirname, 'src/__mocks__/app-env.ts') },
            { find: '#lib', replacement: resolve(__dirname, 'src/lib') },
        ]
    },
    test: {
        environment: 'node',
        // Vitest answers every css-shaped id from its own empty stub unless told to process it,
        // which turned the bundled themes' stylesheets (read through `?raw`) into empty files in
        // the publish tests while the real build carried them. Only the raw reads are let through.
        css: { include: [/\.css\?raw$/] },
        globals: true,
        // The compiled-in Built-in Extensions' tests too (ADR 0121): they are compiled with the Client
        // and import its modules, so they run with its aliases and settings.
        include: ['src/**/*.test.ts', ...compiledInExtensionFolders().map((folder) => `../../extensions/${folder}/{src,build-plugins}/**/*.test.ts`)],
        // Records each test's declaration line so the generated report can point at
        // file:line rather than just the file.
        includeTaskLocation: true,
        coverage: {
            provider: 'v8',
            reportsDirectory: 'coverage',
            // json-summary feeds scripts/test-report.mjs; html is the browsable drill-down.
            reporter: ['text-summary', 'html', 'json-summary'],
            // The unit suites reach the whole TypeScript surface of the app, not only the
            // server slice. Scoping this to src/lib/server/** reported coverage for a
            // fraction of the code the tests actually exercise -- and for the Client, which
            // has no src/routes/api at all, for almost nothing.
            //
            // .svelte files are absent by design: these suites run in the node environment and
            // never import a component, so including them would report 0% for untested reasons.
            include: ['src/**/*.ts'],
            exclude: [
                'src/**/*.test.ts',
                'src/**/*.d.ts',
                'src/__mocks__/**',
                'src/app.d.ts',
                // Rune modules need the Svelte compiler, which this config does not load.
                'src/**/*.svelte.ts'
            ]
        }
    }
})

