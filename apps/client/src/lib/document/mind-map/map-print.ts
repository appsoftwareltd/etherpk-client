/**
 * Printing a [[Mind Map]]: the map as a picture (`map-picture.ts`), whole on one page, through the
 * app's own print (`print-window.ts`, ADR 0207). The picture is drawn in black on the paper's white,
 * whatever theme the app is in, with each Node the size it has on screen.
 */

import { printContainer, type PrintOutcome } from '../print/print-window'
import type { Size } from './layout'
import { mapPicture, pictureIcons, pictureSvg } from './map-picture'

/** Ink for paper. */
const ON_PAPER = { ink: '#171717', line: 0.6 }

/**
 * Print the map of the page whose text is `text`. `sizes` are its Nodes' sizes as drawn, by line.
 * Null when the page has no Node to print. Where the map's icons cannot be loaded it is printed
 * with its Nodes' words alone, and `noIcons` is called so the person is told.
 */
export async function printMap(text: string, title: string, sizes: ReadonlyMap<number, Size>, noIcons: () => void = () => {}): Promise<PrintOutcome | null> {
    const icons = await pictureIcons([text], undefined, (error) => {
        console.error('[mind map] could not load the icons to print the map', error)
        noIcons()
    })
    const picture = mapPicture(text, sizes, icons)
    if (!picture) return null
    const url = URL.createObjectURL(new Blob([pictureSvg(picture, `Mind map of ${title}`, ON_PAPER)], { type: 'image/svg+xml' }))
    const image = document.createElement('img')
    image.src = url
    image.alt = `Mind map of ${title}`
    const container = document.createElement('div')
    container.className = 'etherpk-map-print'
    container.append(image)
    // The sheet lies the way the map is longer, and the map is as large as fits on it.
    const sheet = picture.width >= picture.height ? 'landscape' : 'portrait'
    const styles = `@page { size: ${sheet}; margin: 12mm } .etherpk-map-print { display: grid; place-items: center; height: 100vh } .etherpk-map-print img { display: block; max-width: 100%; max-height: 100%; }`
    try {
        return await printContainer({ container, styles, title })
    } finally {
        URL.revokeObjectURL(url)
    }
}
