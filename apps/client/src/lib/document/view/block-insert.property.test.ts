/**
 * Property tests over where the caret waits after a fence goes in on an empty bullet
 * (`planBlockInsert`, Editor Content Rules → Interactive fences, "Put in, it leaves the caret where
 * the person was"). The rows pin the cases found by hand; these hunt the outlines they missed: any
 * depth of nesting, the empty bullet anywhere, children under it or not, a map in the bullets after.
 */

import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createContributionRegistry, setActiveContributionRegistry } from '#lib/surface/index.js'

import { ownerBulletIndex } from '../outliner'
import { interactiveFenceAugmentation } from './augmentations/interactive-fence'
import { registerInteractiveFence } from './augmentations/interactive-fence-contract'
import { collapsedInteractiveFences } from './augmentations/interactive-fence-state'
import { blockInsertPlan } from './block-insert'
import { editorFixture } from './testing/editor-state-fixture'

/** A fixed seed keeps CI deterministic; `EDITOR_FUZZ_SEED` and `EDITOR_FUZZ_RUNS` hunt further. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261130 : Number(seed) }
}

const WORDS = ['garden', 'beans', 'water the peas', 'shed']
const widget = { height: () => 200, mount: () => ({ update: () => {}, destroy: () => {} }) }

/**
 * An outline of bullets, each nested at most one level below the one before, some of them a map
 * opened on the bullet's line, some with a soft line of text under them, and one of them (`empty`)
 * empty: where the fence goes.
 */
const outline = fc
    .array(fc.record({ step: fc.integer({ min: -3, max: 1 }), text: fc.constantFrom(...WORDS), kind: fc.constantFrom('bullet', 'bullet', 'map', 'soft') }), { minLength: 1, maxLength: 8 })
    .chain((rows) => fc.record({ rows: fc.constant(rows), empty: fc.integer({ min: 0, max: rows.length - 1 }) }))
    .map(({ rows, empty }) => {
        let level = 0
        const lines: string[] = []
        let emptyLine = 0
        rows.forEach((row, i) => {
            // A soft line of text belongs to the bullet before it, at that bullet's content column.
            if (row.kind === 'soft' && i > 0 && i !== empty) {
                lines.push(`${'  '.repeat(level)}  ${row.text}`)
                return
            }
            level = i === 0 ? 0 : Math.max(0, level + row.step)
            const indent = '  '.repeat(level)
            if (i === empty) {
                emptyLine = lines.length
                lines.push(`${indent}- `)
            } else if (row.kind === 'map') {
                lines.push(`${indent}- \`\`\`map`, `${indent}  \`\`\``)
            } else {
                lines.push(`${indent}- ${row.text}`)
            }
        })
        return { lines, emptyLine }
    })

const fenceText = fc.array(fc.constantFrom('https://garden.example/plot', 'north', 'south'), { minLength: 1, maxLength: 3 }).map((body) => ['```video', ...body, '```'].join('\n'))

describe('a fence put on an empty bullet', () => {
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'video', widget)
        registerInteractiveFence(registry, 'map', widget)
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    it('leaves the caret in that bullet, every fence drawn, and the other lines as they were', () => {
        fc.assert(
            fc.property(outline, fenceText, ({ lines, emptyLine }, text) => {
                const doc = lines.join('\n')
                const at = lines.slice(0, emptyLine).reduce((sum, line) => sum + line.length + 1, 0) + lines[emptyLine].length
                const editor = editorFixture(`${doc.slice(0, at)}|${doc.slice(at)}`, { extensions: [interactiveFenceAugmentation()] })
                const plan = blockInsertPlan(editor.state, text)
                expect(plan, doc).not.toBeNull()
                editor.dispatch(editor.state.update({ changes: { from: plan!.from, to: plan!.to, insert: plan!.insert }, selection: { anchor: plan!.caret }, userEvent: 'input.complete' }))

                const after = editor.text().split('\n')
                const caretLine = editor.state.doc.lineAt(editor.state.selection.main.head).number - 1
                const fenceLines = text.split('\n').length
                const context = JSON.stringify({ doc, text, after: editor.fixture() })
                // The caret is on the line under the fence, and that line is the bullet's own.
                expect(caretLine, context).toBe(emptyLine + fenceLines)
                expect(ownerBulletIndex(after, caretLine), context).toBe(emptyLine)
                // No fence shows its text: the new one and every map are drawn.
                expect(collapsedInteractiveFences(editor.state).length, context).toBe(lines.filter((line) => line.endsWith('```map')).length + 1)
                // The lines before the bullet are the ones that were there, and so are the lines after the
                // fence: from the caret's line when it went to the bullet's own text, else after the
                // empty line added for it.
                expect(after.slice(0, emptyLine), context).toEqual(lines.slice(0, emptyLine))
                const added = after[caretLine].trim() === ''
                expect(after.slice(added ? caretLine + 1 : caretLine), context).toEqual(lines.slice(emptyLine + 1))
            }),
            fuzz(200),
        )
    })

    it('leaves nothing behind for the caret once the caret moves to another bullet untyped', () => {
        fc.assert(
            fc.property(outline, fenceText, ({ lines, emptyLine }, text) => {
                // Another bullet with text for the caret to move to.
                const target = lines.findIndex((line, i) => i !== emptyLine && !line.trimEnd().endsWith('-') && !line.includes('```'))
                fc.pre(target >= 0)
                const doc = lines.join('\n')
                const at = lines.slice(0, emptyLine).reduce((sum, line) => sum + line.length + 1, 0) + lines[emptyLine].length
                const editor = editorFixture(`${doc.slice(0, at)}|${doc.slice(at)}`, { extensions: [interactiveFenceAugmentation()] })
                const plan = blockInsertPlan(editor.state, text)!
                editor.dispatch(editor.state.update({ changes: { from: plan.from, to: plan.to, insert: plan.insert }, selection: { anchor: plan.caret }, userEvent: 'input.complete' }))

                const fenceLines = text.split('\n')
                // One more line than the fence, where an empty line was added for the caret.
                const added = editor.state.doc.lines - lines.length - (fenceLines.length - 1)
                const targetLine = target < emptyLine ? target : target + fenceLines.length - 1 + added
                editor.select(editor.state.doc.line(targetLine + 1).to)

                const indent = lines[emptyLine].slice(0, lines[emptyLine].length - 2)
                const expected = [...lines.slice(0, emptyLine), `${indent}- ${fenceLines[0]}`, ...fenceLines.slice(1).map((line) => `${indent}  ${line}`), ...lines.slice(emptyLine + 1)]
                expect(editor.text(), JSON.stringify({ doc, text })).toBe(expected.join('\n'))
            }),
            fuzz(200),
        )
    })
})
