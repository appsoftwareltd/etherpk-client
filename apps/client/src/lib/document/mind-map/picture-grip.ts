/**
 * How far the grip of a picture in a [[Node]] at rest sizes it (`startResize` in `NodeBody.svelte`).
 * The editor's handle has the same limits while the Node is typed in (`image-embed.ts`, with the
 * View's `--gk-image-widest`), so a drag ends at one width in both modes.
 *
 * A width a drag writes is always within these. A width in the line that nobody dragged is the
 * person's own, or another program's: an upload writes the graph's default (`|800`,
 * `DEFAULT_IMAGE_DISPLAY_SIZE`), a hand may type any number. It is left in the page as written and
 * drawn at the map's widest at most (`bodyMediaWidth`).
 */

import { type DisplayWidthLimits, MIN_DISPLAY_WIDTH } from '../view/augmentations/resize-handle'
import { MAX_MEDIA_WIDTH } from './body-width'

/**
 * The limits of a drag for a picture whose file is `naturalWidth` px wide: never past the widest the
 * map draws, nor past the file's own width (a width is the most a picture is drawn at, and never
 * stretches it). A picture not loaded yet has no width to go by, and takes the map's.
 */
export function gripLimits(naturalWidth: number): DisplayWidthLimits {
    return { narrowest: MIN_DISPLAY_WIDTH, widest: Math.min(MAX_MEDIA_WIDTH, naturalWidth > 0 ? naturalWidth : MAX_MEDIA_WIDTH) }
}
