/**
 * Properties of what an extension's menu rows are handed (`protected-reach.ts`, and the rows a
 * scoped context registers), over any Context Menu target and any Command Menu context:
 *
 * - **Nothing of a Protected Document's text reaches a row.** A made-up word is put in every text
 *   field of a target raised in a Protected Document. Whatever the target's kind and shape, no
 *   function of an extension's row (`when`, `label`, `separatorBefore`) is called with a value that
 *   holds the word, and the row is not offered.
 * - **A target the rule cannot place is treated as protected.** Any value that is not one of the
 *   Client's kinds, or lacks the document it came from, hides the row.
 * - **Outside a Protected Document nothing changes.** The row's functions get the target itself.
 * - **A Command Menu row is told no concept in a Protected Document**, whatever the menu worked out.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `PROTECTED_REACH_FUZZ_SEED=<n>` (any integer) and optionally `PROTECTED_REACH_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { ExtensionPackage } from '@appsoftwareltd/etherpk-extension-api'

import { BLOCK_VIEW_KIND, blockViewTarget } from '#lib/document/block-view.js'
import { type CommandMenuContext, listCommandMenuItems, commandMenuDetail } from '#lib/surface/command-menu.js'
import { type ContextMenuTarget, listContextMenuItems } from '#lib/surface/context-menu.js'
import { createPersonSettings } from '#lib/person-settings/person-settings.js'

import type { CatalogueEntry } from './catalogue'
import { targetFromProtectedDocument } from './protected-reach'
import { createScopedContext } from './scoped-context'
import { fakeClientServices, fakeGraphServices, memoryStorage } from './testing'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.PROTECTED_REACH_FUZZ_SEED
    return { numRuns: Number(process.env.PROTECTED_REACH_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

/** The word that stands for a Protected Document's text. No arbitrary below makes it by chance. */
const SECRET = 'rhubarb-crumble'
const PROTECTED = 'Shed'
const OPEN = 'Kitchen'

const garden: ExtensionPackage = {
    name: '@example/etherpk-extension-garden',
    version: '1.0.0',
    manifest: { id: 'garden', displayName: 'Garden', publisher: 'example', main: './dist/main.js' },
}

/** A context for the garden extension, in a graph whose one Protected Document is Shed. */
function setUp() {
    const entry: CatalogueEntry = { id: 'garden', package: garden, source: 'loaded', base: '/extensions/garden/1.0.0/', builtIn: true }
    const { services } = fakeGraphServices()
    services.isProtected = (concept) => concept === PROTECTED
    const client = fakeClientServices(memoryStorage(), createPersonSettings(() => memoryStorage()))
    const { context } = createScopedContext(entry, services, client, () => () => {}, () => ['garden'])
    return { context, contributions: services.contributions }
}

/** Words that never hold the secret: short, and from letters it does not start with. */
const words = fc.stringMatching(/^[a-g ]{0,12}$/)
const lineNumber = fc.integer({ min: 0, max: 400 })

/** The line an editor target stands on, in `document`, holding `text`. */
const editorLine = (document: string, text: string) => fc.record({ concept: fc.constant(document), panelId: fc.constant('p1'), line: lineNumber, text: fc.constant(text) })

/** Every kind of target an editor raises on a document's text, in `document`, each text field holding `text`. */
function targetsInTheTextOf(document: string, text: string): fc.Arbitrary<Record<string, unknown>> {
    const line = editorLine(document, text)
    return fc.oneof(
        line.map((at) => ({ kind: 'line', ...at })),
        line.map((at) => ({ kind: 'block', ...at, touch: false })),
        line.map((at) => ({ kind: 'wikilink', concept: text, panelId: 'p1', document, line: at })),
        // A link whose line the editor could not read still names its document.
        fc.constant({ kind: 'wikilink', concept: text, panelId: 'p1', document }),
        line.map((at) => ({ kind: 'wikilink', concept: text, panelId: 'p1', line: at })),
        line.map((at) => ({ kind: 'misspelling', word: text, from: 0, to: 4, suggestions: [text], line: at })),
        lineNumber.map((at) => ({ kind: 'asset', ref: `../assets/${text}.pdf`, concept: document, line: at, occurrence: 0 })),
        line.map((at) => ({ kind: 'asset', ref: `../assets/${text}.pdf`, editorLine: at })),
        fc.constantFrom('table-row', 'table-column').map((kind) => ({ kind, concept: document, header: false, columns: 2, align: null, selectedRows: 1, selectedColumns: 1 })),
        lineNumber.map((at) => ({ kind: 'task', document, line: at, label: text, done: false })),
        lineNumber.map((at) => ({ kind: 'backlink', concept: document, panelId: 'p1', line: at })),
        // The tab of a Block View, whose title is the Block's words.
        lineNumber.map((at) => ({ kind: 'tab', panelId: 'p1', view: { kind: BLOCK_VIEW_KIND, target: blockViewTarget({ document, line: at, fingerprint: 'a1b2c3d4e5f6' }) }, title: `Block: ${text}` })),
    )
}

/** Whether `value` holds the secret anywhere in it. */
const holdsSecret = (value: unknown) => JSON.stringify(value)?.includes(SECRET) === true

describe("what an extension's Context Menu rows are handed", () => {
    it("never holds a Protected Document's text, and the row is not offered", () => {
        fc.assert(
            fc.property(targetsInTheTextOf(PROTECTED, SECRET), (target) => {
                const { context, contributions } = setUp()
                const seen: unknown[] = []
                const note = (given: unknown) => void seen.push(given)
                context.contextMenu.register({
                    id: 'garden.plant',
                    command: 'garden.plant',
                    when: (given) => (note(given), true),
                    label: (given) => (note(given), 'Plant here'),
                    separatorBefore: (given) => (note(given), false),
                })
                const rows = listContextMenuItems(contributions, target as unknown as ContextMenuTarget)
                expect(rows).toEqual([])
                expect(seen.filter(holdsSecret)).toEqual([])
            }),
            fuzz(300),
        )
    })

    it('are the target itself outside a Protected Document, and the row is offered', () => {
        fc.assert(
            fc.property(words.chain((text) => targetsInTheTextOf(OPEN, text)), (target) => {
                const { context, contributions } = setUp()
                const seen: unknown[] = []
                context.contextMenu.register({ id: 'garden.plant', command: 'garden.plant', label: 'Plant here', when: (given) => (seen.push(given), true) })
                const rows = listContextMenuItems(contributions, target as unknown as ContextMenuTarget)
                expect(rows.map((row) => row.id)).toEqual(['garden.plant'])
                expect(seen).toEqual([target])
            }),
            fuzz(300),
        )
    })

    it('are nothing for a value the rule cannot place: no kind it knows, or no document named', () => {
        const unplaced = fc.oneof(
            // No kind of the Client's, and none under an extension's id (those hold a dot).
            fc.record({ kind: fc.stringMatching(/^[h-z]{3,10}$/), concept: fc.constant(OPEN), text: fc.constant(SECRET) }),
            fc.constantFrom('line', 'block', 'table-row', 'table-column', 'wikilink', 'misspelling', 'task', 'backlink').map((kind) => ({ kind, text: SECRET, label: SECRET, word: SECRET })),
            fc.constantFrom(null, undefined, 3, SECRET, [SECRET]),
        )
        fc.assert(
            fc.property(unplaced, (target) => {
                expect(targetFromProtectedDocument(target, (concept) => concept === PROTECTED)).toBe(true)
            }),
            fuzz(300),
        )
    })
})

describe("what an extension's Command Menu rows are told", () => {
    const facts = fc.record({ inTable: fc.boolean(), tableInsertable: fc.boolean(), bodyWritable: fc.boolean() })
    const concepts = fc.array(fc.constantFrom('Garden', 'Kitchen', SECRET), { maxLength: 4 })

    it('names no concept in a Protected Document, and every concept the menu found outside one', () => {
        fc.assert(
            fc.property(facts, concepts, fc.boolean(), (menu, found, isProtected) => {
                const { context, contributions } = setUp()
                const seen: (readonly string[] | undefined)[] = []
                context.commandMenu.register({
                    id: 'garden.open',
                    title: 'Open the garden',
                    command: 'garden.open',
                    when: (given) => (seen.push(given.conceptsAtCaret), true),
                    detail: (given) => (seen.push(given.conceptsAtCaret), `Near ${given.conceptsAtCaret?.length ?? 0}`),
                })
                const menuContext: CommandMenuContext = { ...menu, protectedDocument: isProtected, conceptsAtCaret: found }
                const rows = listCommandMenuItems(contributions, menuContext)
                expect(rows.map((row) => row.id)).toEqual(['garden.open'])
                const detail = commandMenuDetail(rows[0], menuContext)
                expect(detail).toBe(`Near ${isProtected ? 0 : found.length}`)
                expect(seen).toEqual(isProtected ? [[], []] : [found, found])
            }),
            fuzz(300),
        )
    })
})
