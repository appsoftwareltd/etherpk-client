/**
 * Properties of a catalogue that leaves extensions out (`buildCatalogue`'s `leaveOut`), as an app
 * from a store does (`store-rules.ts`), over any set of packages and any set of ids to leave out:
 *
 * - **A left-out extension is nowhere.** No entry and no broken package carries a left-out id, so
 *   nothing of it starts, is listed in Settings, or is reported as a fault.
 * - **The others are as they would be without it.** The catalogue is the one built from the same
 *   packages with the left-out ones removed first: leaving one out moves no other extension in or
 *   out, and never frees an id or an address for a package that would otherwise have been refused.
 * - **Its id stays taken.** A release from the Extension Directory with a left-out id is refused,
 *   so no other extension can stand in for the one the app leaves out.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `CATALOGUE_FUZZ_SEED=<n>` (any integer) and optionally `CATALOGUE_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { admitInstalled, buildCatalogue, type CatalogueInput, reservedIds } from './catalogue'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.CATALOGUE_FUZZ_SEED
    return { numRuns: Number(process.env.CATALOGUE_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261203 : Number(seed) }
}

const CLIENT_VERSION = '1.0.0'
/** A few ids, so that packages clash and a left-out id is often one that is there. */
const id: fc.Arbitrary<string> = fc.constantFrom('kanban', 'orchard', 'garden', 'pear', 'shed')
const segment = fc.option(fc.constantFrom('k', 'm', 'g', 'd'), { nil: undefined })

function packageJson(id: string, segment: string | undefined, extra: Record<string, unknown> = {}) {
    const views = segment === undefined ? undefined : [{ kind: `${id}.view`, title: 'T', region: 'main', address: { segment } }]
    return { name: `@example/etherpk-extension-${id}`, version: CLIENT_VERSION, etherpk: { id, displayName: id, publisher: 'example', main: './src/extension.ts', ...(views ? { views } : {}), ...extra } }
}

const compiledIn = fc.record({ id, segment, starts: fc.boolean() }).map(({ id, segment, starts }) => ({
    id,
    entry: { folder: id, packageJson: packageJson(id, segment), module: starts ? { activate: () => {} } : {} },
}))
const loaded = fc.record({ id, segment, minimum: fc.constantFrom('0.9.0', '1.0.0', '2.0.0', undefined) }).map(({ id, segment, minimum }) => ({
    id,
    entry: { packageJson: packageJson(id, segment, { main: './dist/main.js', ...(minimum ? { minClientVersion: minimum } : {}) }), base: `/extensions/${id}/` },
}))

const packages = fc.record({
    compiledIn: fc.array(compiledIn, { maxLength: 5 }),
    loaded: fc.array(loaded, { maxLength: 5 }),
    leaveOut: fc.uniqueArray(id, { maxLength: 3 }),
})

function input(compiled: { id: string; entry: CatalogueInput['compiledIn'][number] }[], load: { id: string; entry: CatalogueInput['loaded'][number] }[], leaveOut?: string[]): CatalogueInput {
    return { clientVersion: CLIENT_VERSION, compiledIn: compiled.map((item) => item.entry), loaded: load.map((item) => item.entry), ...(leaveOut ? { leaveOut } : {}) }
}

describe('a catalogue that leaves extensions out', () => {
    it('holds a left-out extension nowhere, working or broken', () => {
        fc.assert(
            fc.property(packages, ({ compiledIn, loaded, leaveOut }) => {
                const catalogue = buildCatalogue(input(compiledIn, loaded, leaveOut))
                for (const entry of catalogue.extensions) expect(leaveOut).not.toContain(entry.id)
                for (const broken of catalogue.broken) for (const out of leaveOut) expect(broken.where).not.toContain(out)
            }),
            fuzz(300),
        )
    })

    it('is the catalogue of the same packages with the left-out ones removed first', () => {
        fc.assert(
            fc.property(packages, ({ compiledIn, loaded, leaveOut }) => {
                const kept = <T extends { id: string }>(items: T[]) => items.filter((item) => !leaveOut.includes(item.id))
                const withLeaveOut = buildCatalogue(input(compiledIn, loaded, leaveOut))
                const without = buildCatalogue(input(kept(compiledIn), kept(loaded)))
                expect(withLeaveOut.extensions.map((entry) => [entry.id, entry.source])).toEqual(without.extensions.map((entry) => [entry.id, entry.source]))
                expect(withLeaveOut.broken).toEqual(without.broken)
            }),
            fuzz(300),
        )
    })

    it('keeps each left-out id reserved, and refuses a release from the Extension Directory that uses one', () => {
        fc.assert(
            fc.property(packages, id, ({ compiledIn, loaded, leaveOut }, installedId) => {
                const catalogue = buildCatalogue(input(compiledIn, loaded, leaveOut))
                for (const out of leaveOut) expect(reservedIds(catalogue)).toContain(out)
                const release = { id: installedId, version: CLIENT_VERSION, integrity: 'sha512-x', packageJson: packageJson(installedId, undefined, { main: './dist/main.js', minClientVersion: '1.0.0' }), base: `/extensions/${installedId}/x/` }
                const admitted = admitInstalled(catalogue, release, CLIENT_VERSION)
                if (leaveOut.includes(installedId)) expect(admitted.ok).toBe(false)
                if (admitted.ok) expect(reservedIds(catalogue)).not.toContain(installedId)
            }),
            fuzz(300),
        )
    })
})
