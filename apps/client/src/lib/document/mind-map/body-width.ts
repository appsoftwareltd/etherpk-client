/**
 * How wide a [[Node]]'s body is drawn on a [[Mind Map]] for the pictures and players it holds. The
 * Node at rest (`NodeBody.svelte`) and the editor over it while it is typed in (`.mm-editor`, in the
 * View) take the width from here, so a picture is one size in both. Pure, over the body's lines.
 */

import { fencedBlocks } from '../fenced-code'
import { parseImageLine } from '../image-line'
import { type MediaLine, parseMediaLine } from '../media-line'
import { parseImageDisplaySizeHint } from '../view/augmentations/image-display-size'

/** The widest a picture or a player is drawn on a map, in map units. */
export const MAX_MEDIA_WIDTH = 600
/** A picture whose line gives no width is drawn this wide at most. */
export const UNSIZED_PICTURE_WIDTH = 320
/** A video with no width of its own, and an audio player, are drawn this wide. */
export const PLAYER_WIDTH = 320

/**
 * The body in runs, each ending with a recording's line, which has its player under it, or holding
 * the lines that are left. A line of a code block is code, whatever it reads as.
 */
export function bodyRuns(lines: readonly string[]): { text: string; media: MediaLine | null }[] {
    const blocks = fencedBlocks(lines)
    const code = (index: number) => blocks.some((block) => index >= block.start && index <= block.end)
    const out: { text: string; media: MediaLine | null }[] = []
    let run: string[] = []
    lines.forEach((line, index) => {
        const media = code(index) ? null : parseMediaLine(line)
        run.push(line)
        if (!media) return
        out.push({ text: run.join('\n'), media })
        run = []
    })
    if (run.length > 0) out.push({ text: run.join('\n'), media: null })
    return out
}

/**
 * The body's own width: the widest of its pictures and its players, or null for a body of words
 * alone, which takes the Node's. A picture is sized against the box it is in, and a Node is as wide
 * as what it holds, so without a width of its own the body would be as wide as the picture's file
 * is, whatever its line says.
 */
export function bodyMediaWidth(lines: readonly string[]): number | null {
    const pictures = lines.flatMap((line) => {
        const picture = parseImageLine(line)
        return picture ? [parseImageDisplaySizeHint(picture.alt).maxWidth ?? UNSIZED_PICTURE_WIDTH] : []
    })
    const players = bodyRuns(lines).flatMap((run) => (run.media ? [parseImageDisplaySizeHint(run.media.alt).maxWidth ?? PLAYER_WIDTH] : []))
    const widths = [...pictures, ...players]
    return widths.length > 0 ? Math.min(MAX_MEDIA_WIDTH, Math.max(...widths)) : null
}
