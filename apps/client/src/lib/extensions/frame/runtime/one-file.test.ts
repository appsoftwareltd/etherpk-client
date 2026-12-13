import { describe, expect, it } from 'vitest'

import { importsOfOtherFiles, splitModuleReason } from './one-file'

describe('the other files a main module imports', () => {
    it('finds none in a module that imports nothing, though its text says import', () => {
        expect(importsOfOtherFiles('export function activate(context) { context.notify("Import done"); const important = 1 }')).toEqual([])
    })

    it('finds each way a module imports another file', () => {
        const code = ['import { a } from "./chunk-a.js";', "import'./side-effect.js';", 'export * from "../shared.js"', 'const later = () => import("./later.js")', 'await import(`/root.js`)'].join('\n')
        expect(importsOfOtherFiles(code)).toEqual(['./chunk-a.js', './side-effect.js', '../shared.js', './later.js', '/root.js'])
    })

    it('leaves out a bare package name and a full address, which are not files of the release', () => {
        expect(importsOfOtherFiles('import x from "garden"; import("https://example.com/x.js")')).toEqual([])
    })
})

describe('why a main module that failed to start did', () => {
    it('names the file it imports', () => {
        expect(splitModuleReason('Meadow', 'import "./chunk-1.js"; export function activate() {}')).toBe('The main module of Meadow imports another file, "./chunk-1.js". An extension that runs in frames is built as one file.')
    })

    it('says nothing of a module that imports no file, so its own failure is told', () => {
        expect(splitModuleReason('Meadow', 'throw new Error("broken")')).toBeNull()
    })
})
