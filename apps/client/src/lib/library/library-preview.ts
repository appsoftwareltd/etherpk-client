/**
 * The [[Library]]'s preview: the files its list shows, as the [[Lightbox]] shows them, so Previous
 * and Next step through the list in its order.
 *
 * - An image is shown as itself.
 * - A recording plays in the player a document draws. Nothing is read until play is pressed.
 * - A PDF shows its first page and an EBook its cover (`file-picture.ts`), with a button that
 *   opens the file in a tab, where it is read.
 * - A file of any other kind says it cannot be shown, and offers its download.
 *
 * Each picture drawn here is an object URL of this preview's own, given up by `dispose` when the
 * Lightbox closes.
 */
import type { LightboxAction, LightboxImage } from '#lib/components/lightbox/lightbox-image.js'
import { mimeTypeForExt, splitNameExt } from '#lib/storage/fs/asset-store.js'
import type { FileKind, GraphFile } from '#lib/storage/graph-files.js'

import { fileLabel, kindOfFile } from './library-file-list.js'

export interface PreviewDeps {
    /** The address a file's bytes are at, or null when the graph cannot give them. */
    resolve(file: GraphFile): Promise<string | null>
    /** The picture that stands for a PDF or an EBook, drawn from the address of its bytes. */
    picture(kind: FileKind, url: string): Promise<Blob | null>
    /** Whether a viewer can open the file in a tab. */
    canOpen(file: GraphFile): boolean
    open(file: GraphFile): void
    download(file: GraphFile): void
}

export interface LibraryPreview {
    items: LightboxImage[]
    /** Give up every picture drawn. Call when the Lightbox closes. */
    dispose(): void
}

/** What the picture of a kind is called, when it is not the file itself. */
const CAPTIONS: Partial<Record<FileKind, string>> = { pdf: 'The first page', ebook: 'The cover' }

export function libraryPreview(files: readonly GraphFile[], deps: PreviewDeps): LibraryPreview {
    const drawn: string[] = []
    const items = files.map((file): LightboxImage => {
        const kind = kindOfFile(file)
        const name = fileLabel(file)
        const actions: LightboxAction[] = []
        if (deps.canOpen(file)) actions.push({ label: 'Open in a new tab', run: () => deps.open(file), testId: 'lightbox-open' })
        actions.push({ label: 'Download', run: () => deps.download(file), stays: true, testId: 'lightbox-download' })
        const base = { name, actions }
        if (kind === 'image') return { ...base, load: () => deps.resolve(file) }
        if (kind === 'video' || kind === 'audio') {
            return { ...base, load: () => deps.resolve(file), media: { kind, type: mimeTypeForExt(splitNameExt(name).ext) } }
        }
        if (kind === 'pdf' || kind === 'ebook') {
            let picture: Promise<string | null> | undefined
            // Drawn once: stepping away and back shows the picture already made.
            const load = () =>
                (picture ??= (async () => {
                    const url = await deps.resolve(file)
                    const blob = url ? await deps.picture(kind, url) : null
                    if (!blob) return null
                    const made = URL.createObjectURL(blob)
                    drawn.push(made)
                    return made
                })())
            return { ...base, load, caption: CAPTIONS[kind] }
        }
        return { ...base, load: () => Promise.resolve(null), unsupported: true }
    })
    return {
        items,
        dispose: () => {
            for (const url of drawn.splice(0)) URL.revokeObjectURL(url)
        },
    }
}
