import { describe, expect, it } from 'vitest'

import type { ElementRecord, SkeletonRecord } from './format'
import type { ExcalidrawKit } from './load'
import { convertMeasured, elementsToDraw } from './scene'

/**
 * A stand-in for Excalidraw that measures text as the browser does: in a fallback font until the
 * fonts the elements name have loaded, which drawing them to a canvas does. Each conversion
 * stamps the width it measured, so a test can see which font a stored element was measured in.
 */
function fakeKit(): ExcalidrawKit & { fontsLoaded: () => boolean } {
    let loaded = false
    const measure = (text: string) => (loaded ? 437 : 362) * (text.length / 'Garden plan by the fence'.length)
    const excalidraw = {
        convertToExcalidrawElements: (skeletons: SkeletonRecord[]) =>
            skeletons.map((skeleton) => ({ ...skeleton, version: 1, versionNonce: 1, width: skeleton.type === 'text' ? measure(String(skeleton.text)) : skeleton.width })),
        exportToCanvas: async () => {
            await Promise.resolve()
            loaded = true
            return {}
        },
    }
    return { excalidraw, react: {}, createRoot: () => ({}), fontsLoaded: () => loaded } as unknown as ExcalidrawKit & { fontsLoaded: () => boolean }
}

const words: SkeletonRecord = { type: 'text', x: 0, y: 0, text: 'Garden plan by the fence', fontSize: 36, fontFamily: 5 }
const box: SkeletonRecord = { type: 'rectangle', x: 0, y: 70, width: 200, height: 80 }
const widthOf = (elements: readonly ElementRecord[]) => Math.round(Number(elements.find((element) => element.type === 'text')?.width))

describe('convertMeasured', () => {
    it("measures a drawing's words in the fonts it names, never the fallback the page has before they load", async () => {
        const kit = fakeKit()
        const { elements, converted } = await convertMeasured(kit, [words, box])
        expect(kit.fontsLoaded()).toBe(true)
        expect(widthOf(elements)).toBe(437)
        expect(converted.size).toBe(2)
    })

    it('stacks the conversion above what the drawing holds, as convertSkeletons does', async () => {
        const held = { id: 'r1', type: 'rectangle', version: 3, versionNonce: 4, x: 0, y: 0, width: 10, height: 10, index: 'a5' } as ElementRecord
        const { elements } = await convertMeasured(fakeKit(), [words], [held])
        expect(elements.map((element) => element.index! > held.index!)).toEqual([true])
    })

    it('has nothing to load when nothing was written by hand', async () => {
        const kit = fakeKit()
        expect(await convertMeasured(kit, [])).toEqual({ elements: [], converted: new Set() })
        expect(kit.fontsLoaded()).toBe(false)
    })
})

describe('elementsToDraw', () => {
    it('draws the words at the width they have in their own font', async () => {
        expect(widthOf(await elementsToDraw(fakeKit(), { elements: [], skeletons: [words] }))).toBe(437)
    })
})
