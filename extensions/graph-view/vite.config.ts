/**
 * The Graph View's bundle (ADR 0122): one ES module and one stylesheet, which the Client hands to
 * each of the extension's frames (ADR 0236).
 *
 * Everything it uses is bundled, Svelte's runtime included, because a precompiled Svelte component
 * must run against the exact Svelte that compiled it (ADR 0121). One file and no chunks: a frame
 * runs the module from a `blob:` address, which has nothing beside it to load a chunk from, and
 * its policy lets it fetch nothing from the Client.
 */
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [tailwindcss(), svelte()],
    base: './',
    // A library build leaves `process.env.NODE_ENV` for its consumer, but this bundle has none:
    // the browser imports it as it is.
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        target: 'es2022',
        sourcemap: true,
        // One stylesheet, handed whole to every frame a Graph View draws in.
        cssCodeSplit: false,
        // One module: what would be a chunk loaded on first use is part of it.
        rollupOptions: { output: { codeSplitting: false } },
        lib: {
            entry: 'src/main.ts',
            formats: ['es'],
            fileName: 'main',
            cssFileName: 'main',
        },
    },
})
