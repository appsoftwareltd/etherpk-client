/**
 * A drawing's lines as Excalidraw draws them, in the browser, where Excalidraw runs.
 *
 * - **Restoring.** Each element is restored on its own first, so one Excalidraw cannot read is left
 *   out of the scene rather than taking the whole drawing with it. It stays in the document as
 *   written, since a save leaves what it never loaded (`planWrite`). The readable ones are then
 *   restored together with Excalidraw's binding repair, as Excalidraw loads a file of its own. Text is
 *   not measured again (`refreshDimensions`), as Excalidraw does not when it loads a file: measured
 *   before its fonts load, text would move in drawings that were right.
 * - **Converting skeletons.** Shapes written without Excalidraw's bookkeeping (`format.ts`) become
 *   full elements through Excalidraw's own `convertToExcalidrawElements`, which needs a page to
 *   measure text in. Ids are made the same on every device that converts the same lines, so two
 *   converting at once write one drawing, not two copies of it. They stack above what the drawing
 *   holds, and a shape that cannot be drawn, such as an image with no size, stays as written.
 */
import { type Drawing, type ElementRecord, isDrawableSkeleton, type SkeletonRecord, skeletonPrefix, stackedAbove, withImageFile, withMadeUpIdsFixed, withSkeletonIds } from './format'
import type { ExcalidrawKit } from './load'

/** The elements Excalidraw can draw, restored, leaving out any it cannot read. */
export function restoreScene(kit: ExcalidrawKit, elements: readonly ElementRecord[]): ElementRecord[] {
    const { restoreElements } = kit.excalidraw
    const alone: ElementRecord[] = []
    const readable = elements.filter((element) => {
        try {
            alone.push(...(restoreElements([element] as never, null) as unknown as ElementRecord[]))
            return true
        } catch (error) {
            console.warn(`[excalidraw] the element ${element.id} could not be read, so it is not drawn. It stays in the document as written.`, error)
            return false
        }
    })
    try {
        return restoreElements(readable as never, null, { repairBindings: true, refreshDimensions: false }) as unknown as ElementRecord[]
    } catch (error) {
        // The repair needs the elements together. Failing that, each as it restored on its own.
        console.warn('[excalidraw] the drawing could not be repaired, so it is drawn as written', error)
        return alone
    }
}

/** The key a skeleton is known by between reading it and writing its conversion back. */
export function skeletonKey(skeleton: SkeletonRecord): string {
    return JSON.stringify(skeleton)
}

/**
 * Skeletons as the full elements they become, stacked above `existing`, and the keys of those that
 * converted. Converted together, so an arrow can bind to a shape on another line. Failing that, each
 * on its own, leaving out any that cannot convert, which stay in the document as written.
 */
export function convertSkeletons(kit: ExcalidrawKit, written: readonly SkeletonRecord[], existing: readonly ElementRecord[] = []): { elements: ElementRecord[]; converted: Set<string> } {
    const { convertToExcalidrawElements } = kit.excalidraw
    const skeletons = written.filter(isDrawableSkeleton)
    const withIds = withSkeletonIds(skeletons).map(withImageFile)
    const convert = (some: readonly SkeletonRecord[]) => convertToExcalidrawElements(some as never, { regenerateIds: false }) as unknown as ElementRecord[]
    let made: ElementRecord[] = []
    const converted = new Set<string>()
    try {
        made = convert(withIds)
        for (const skeleton of skeletons) converted.add(skeletonKey(skeleton))
    } catch {
        withIds.forEach((skeleton, n) => {
            try {
                made.push(...convert([skeleton]))
                converted.add(skeletonKey(skeletons[n]))
            } catch (error) {
                console.warn('[excalidraw] a shape written by hand could not be drawn. It stays in the document as written.', error)
            }
        })
    }
    const given = new Set(withIds.map((skeleton) => skeleton.id as string))
    return { elements: stackedAbove(existing, withMadeUpIdsFixed(made, given, skeletonPrefix(skeletons))), converted }
}

/**
 * Skeletons converted as `convertSkeletons` converts them, with their words measured in the fonts
 * the drawing names.
 *
 * A conversion measures its words in the page's fonts, and nothing has loaded Excalidraw's until a
 * drawing has been drawn, so on a first open words would measure in a fallback font: the text box
 * would be too narrow for them, and the picture would cut them off. Converted where the document
 * can be written, that width would be written back for good. Exporting to a canvas loads the fonts
 * that the elements name, so the elements are converted once to learn those, and then again,
 * measured in them.
 */
export async function convertMeasured(
    kit: ExcalidrawKit,
    written: readonly SkeletonRecord[],
    existing: readonly ElementRecord[] = [],
): Promise<{ elements: ElementRecord[]; converted: Set<string> }> {
    if (written.length === 0) return { elements: [], converted: new Set() }
    await kit.excalidraw.exportToCanvas({ elements: convertSkeletons(kit, written, existing).elements as never, appState: {}, files: null })
    return convertSkeletons(kit, written, existing)
}

/**
 * The elements a picture of a drawing draws: what it holds, and shapes written by hand, converted as
 * the document would convert them, in the fonts they name.
 */
export async function elementsToDraw(kit: ExcalidrawKit, drawing: Pick<Drawing, 'elements' | 'skeletons'>): Promise<ElementRecord[]> {
    return [...drawing.elements, ...(await convertMeasured(kit, drawing.skeletons, drawing.elements)).elements]
}
