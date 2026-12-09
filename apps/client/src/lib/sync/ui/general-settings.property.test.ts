import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { MAX_RECENT_COUNT, MIN_RECENT_COUNT, sanitizeGraphSettings, type GraphSettings } from '#lib/storage/fs/graph-settings.js'

import { generalFields, readGeneralFields, sameGeneral, type GeneralFields, type GeneralSaved } from './general-settings'

/**
 * The General tab applies each setting as it changes, so it is read after every change. Whatever
 * the settings saved and whatever is typed: reading the tab as it was drawn saves nothing new, a
 * field refused keeps its saved value, a key the tab does not edit is never lost, and what is saved
 * reads back as itself.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SETTINGS_FUZZ_SEED
    return { numRuns: Number(process.env.SETTINGS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`)

/** Settings as a graph keeps them: each key absent or a value it accepts, run through the same cleaning a read does. */
const settings: fc.Arbitrary<GraphSettings> = fc
    .record(
        {
            defaultMaxImageDisplaySize: fc.constantFrom('0', '800', '640x480', '300'),
            maxContentWidth: fc.constantFrom(0, 600, 720, 1200),
            defaultCodeLanguage: fc.constantFrom('ts', 'python', 'text'),
            recentDocumentCount: fc.integer({ min: MIN_RECENT_COUNT, max: MAX_RECENT_COUNT }),
            journalTemplate: fc.constantFrom('Daily', 'Weekly Review'),
            toolbarColor: hex,
            favourites: fc.array(fc.constantFrom('Garden', 'Kitchen', 'Shed'), { maxLength: 3 }),
        },
        { requiredKeys: [] },
    )
    .map((raw) => sanitizeGraphSettings(raw))

const saved: fc.Arbitrary<GeneralSaved> = fc.record({ name: fc.constantFrom('Garden', 'Kitchen Notes'), settings })

/** Any text a person might leave in a field, values and not. */
const typed = fc.oneof(fc.constantFrom('', ' ', '0', '800', '640X480', 'huge', '12', '99999', '-3', '720'), fc.string({ maxLength: 8 }))

/** The tab's fields with any of them changed to anything. */
const edited = (base: GeneralFields): fc.Arbitrary<GeneralFields> =>
    fc.record({
        name: fc.option(fc.oneof(typed, fc.constantFrom('Shed', '   ')), { nil: undefined }),
        displaySize: fc.option(typed, { nil: undefined }),
        contentWidth: fc.option(typed, { nil: undefined }),
        codeLanguage: fc.option(typed, { nil: undefined }),
        recentCount: fc.option(fc.oneof(fc.integer({ min: -5, max: 200 }), fc.constant('')), { nil: undefined }),
        toolbarColor: fc.option(fc.oneof(hex, fc.constant(null), fc.constantFrom('#ABC', 'red', '#12345')), { nil: undefined }),
    }).map((changes) => {
        const next = { ...base }
        for (const [key, value] of Object.entries(changes)) if (value !== undefined) (next as Record<string, unknown>)[key] = value
        return next
    })

describe('the General tab of Settings, over any settings and any typing', () => {
    it('reading the tab as drawn saves nothing new', () => {
        fc.assert(
            fc.property(saved, (was) => {
                const read = readGeneralFields(generalFields(was), was)
                expect(read.errors).toEqual({})
                expect(sameGeneral(read.saved, { ...was, settings: sanitizeGraphSettings(read.saved.settings) })).toBe(true)
            }),
            fuzz(300),
        )
    })

    it('a refused field keeps what was saved for it, and the favourites are never lost', () => {
        const keyOf = { displaySize: 'defaultMaxImageDisplaySize', contentWidth: 'maxContentWidth', recentCount: 'recentDocumentCount', toolbarColor: 'toolbarColor' } as const
        fc.assert(
            fc.property(
                saved.chain((was) => edited(generalFields(was)).map((fields) => ({ was, fields }))),
                ({ was, fields }) => {
                    const read = readGeneralFields(fields, was)
                    expect(read.saved.settings.favourites).toEqual(was.settings.favourites)
                    for (const field of Object.keys(read.errors) as (keyof typeof read.errors)[]) {
                        if (field === 'name') expect(read.saved.name).toBe(was.name)
                        else expect(read.saved.settings[keyOf[field]]).toEqual(was.settings[keyOf[field]])
                    }
                },
            ),
            fuzz(500),
        )
    })

    it('what is saved reads back as itself: drawn again, nothing new is saved and nothing is refused', () => {
        fc.assert(
            fc.property(
                saved.chain((was) => edited(generalFields(was)).map((fields) => ({ was, fields }))),
                ({ was, fields }) => {
                    const first = readGeneralFields(fields, was).saved
                    // What a read of the stored settings gives, as the next open of the dialog sees it.
                    const stored = { ...first, settings: sanitizeGraphSettings(first.settings) }
                    const again = readGeneralFields(generalFields(stored), stored)
                    expect(again.errors).toEqual({})
                    expect(sameGeneral(again.saved, stored)).toBe(true)
                },
            ),
            fuzz(500),
        )
    })
})
