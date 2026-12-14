import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { addressesIn, adviseOnApp, followAppHeights } from './app-advice'
import { APP_HEIGHT_CHANGES_MAX, APP_HEIGHT_EVERY_MS, APP_HEIGHT_MAX, APP_HEIGHT_MIN, APP_HEIGHT_WINDOW_MS } from './app-block'

const runs = Number(process.env.APP_FUZZ_RUNS ?? 300)
const options = { numRuns: runs, seed: 20261213 }

/** An address an app carries in itself, or one the frame would have to fetch. */
const ownAddress = fc.oneof(fc.constant('data:image/png;base64,AAAA'), fc.constant('blob:null/1234'), fc.constant('#top'))
const outsideAddress = fc.oneof(
    fc.webUrl({ withFragments: false, withQueryParameters: false }).filter((url) => !/["'\s<>()]/.test(url)),
    fc.stringMatching(/^[a-z]{1,8}\.(png|css|js|woff2)$/),
)
const element = (address: string) =>
    fc.constantFrom(`<img src="${address}">`, `<script src='${address}'></script>`, `<link rel="stylesheet" href="${address}">`, `<style>p { background: url(${address}) }</style>`, `<video poster="${address}"></video>`)

describe('advice on any App Block (property)', () => {
    it('is given for any text and never throws', () => {
        fc.assert(
            fc.property(fc.string({ unit: 'binary', maxLength: 400 }), (body) => {
                for (const advice of adviseOnApp(body)) expect(advice.message.length).toBeGreaterThan(0)
            }),
            options,
        )
    })

    it('names an address if and only if the frame would have to fetch it', () => {
        const picks = fc.array(fc.tuple(fc.boolean(), ownAddress, outsideAddress), { maxLength: 6 })
        const written = picks.chain((chosen) => fc.tuple(fc.constant(chosen), fc.tuple(...chosen.map(([outside, own, far]) => element(outside ? far : own)))))
        fc.assert(
            fc.property(written, ([chosen, elements]) => {
                const expected = [...new Set(chosen.filter(([outside]) => outside).map(([, , far]) => far))]
                expect(addressesIn(elements.join('\n')).map((found) => found.address)).toEqual(expected)
            }),
            options,
        )
    })
})

describe('how a frame follows its app’s heights (property)', () => {
    const reports = fc.array(fc.record({ at: fc.integer({ min: 0, max: 15_000 }), height: fc.integer({ min: -100, max: 5000 }) }), { maxLength: 60, size: 'max' })

    it('changes at most so often, never more than the limit in a while, always to a new height a frame may be', () => {
        fc.assert(
            fc.property(reports, (given) => {
                const { changes, heldAt } = followAppHeights(given)
                changes.forEach((change, n) => {
                    expect(change.height).toBeGreaterThanOrEqual(APP_HEIGHT_MIN)
                    expect(change.height).toBeLessThanOrEqual(APP_HEIGHT_MAX)
                    if (n === 0) return
                    expect(change.at - changes[n - 1].at).toBeGreaterThanOrEqual(APP_HEIGHT_EVERY_MS)
                    expect(change.height).not.toBe(changes[n - 1].height)
                    const inWindow = changes.filter((other) => other.at <= change.at && change.at - other.at < APP_HEIGHT_WINDOW_MS)
                    expect(inWindow.length).toBeLessThanOrEqual(APP_HEIGHT_CHANGES_MAX)
                })
                if (heldAt !== null) expect(changes.every((change) => change.at <= heldAt)).toBe(true)
            }),
            options,
        )
    })
})
