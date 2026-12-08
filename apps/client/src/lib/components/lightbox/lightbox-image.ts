/**
 * An image as the [[Lightbox]] shows it, kept apart from the component that draws it (`lightbox.ts`),
 * so what builds one (the asset Commands, `context.assets.viewImages`) needs no Svelte to load.
 */
import type { AssetStore } from '#lib/storage/fs/asset-store.js'

/** A button the Lightbox draws beside Previous and Next, for the file it shows. */
export interface LightboxAction {
    label: string
    /** Runs on a press. The Lightbox closes first unless `stays` is set. */
    run(): void
    /** Leave the Lightbox open: the action shows nothing of its own (a download). */
    stays?: boolean
    testId?: string
}

/**
 * One thing the Lightbox can show. It began as an image and still is one unless a field below says
 * otherwise: a recording plays in the player a document draws, a file with a picture that stands
 * for it (a PDF's first page, an EBook's cover) shows that picture under a caption, and a file
 * nothing can show says so and offers its actions.
 */
export interface LightboxImage {
    /** The heading over the image, and its alt text. */
    name: string
    /**
     * Read the address the image shows at. Asked when the image is first shown, so a run of
     * pictures reads only those a person steps to. Null, or a rejection, shows the image as one
     * that could not be loaded. For a recording it is the address the player plays, asked when
     * play is first pressed.
     */
    load(): Promise<string | null>
    /** A recording: drawn as the audio and video player, with nothing read until play is pressed. */
    media?: { kind: 'video' | 'audio'; type: string }
    /** What the picture is, when it is not the file itself: "The first page". Said beside the position. */
    caption?: string
    /** Nothing can show this file. The Lightbox says so, and `load` is never asked. */
    unsupported?: boolean
    /** Buttons for this file, in the order given. */
    actions?: readonly LightboxAction[]
}

/** What the Lightbox calls the things it steps through: "Next image", or "Next file" for a list of any kind. */
export type LightboxNoun = 'image' | 'file'

/** The words under a name when `item` could not be shown. */
export function lightboxFailure(item: Pick<LightboxImage, 'caption' | 'media'>, noun: LightboxNoun): { title: string; detail: string } {
    const detail = 'The graph may not hold it, or it has not reached this device yet.'
    if (noun === 'image') return { title: 'This image could not be loaded.', detail }
    return { title: 'This file could not be shown.', detail: item.caption ? 'It may be damaged, or need a password. Open the file in a tab to try there.' : detail }
}

/** One of the graph's assets as the Lightbox shows it, read through `store` as the editor reads the images it draws. */
export function assetLightboxImage(store: () => AssetStore | null, ref: string, name: string): LightboxImage {
    return { name, load: async () => (await store()?.resolve(ref))?.url ?? null }
}
