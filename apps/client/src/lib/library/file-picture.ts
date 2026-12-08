/**
 * The picture that stands for a file: the file itself for an image, the first page of a PDF, the
 * cover of an EBook, a frame from the start of a video. The [[Library]] draws one in its grid, as
 * a thumbnail, and the [[Lightbox]] shows a larger one for a PDF or an EBook.
 *
 * Audio and files of any other kind have none. Neither has a file that cannot be read: a damaged
 * file, a PDF that asks for a password, an EBook with no cover. Each of those answers null, and the
 * caller draws the kind's icon.
 *
 * The rules with no DOM in them ({@link fitWithin}, {@link ebookCoverName}) are tested in Node.
 * The drawing needs a browser, and the Library's browser tests cover it.
 */
import type { FileKind } from '#lib/storage/graph-files.js'

/** The longest edge of a thumbnail, in pixels. */
export const THUMBNAIL_EDGE = 320
/** The longest edge of the picture the Lightbox shows for a PDF or an EBook. */
export const PREVIEW_EDGE = 1600
/** How long a video may take to give up a frame before it is left without a picture. */
const VIDEO_FRAME_TIMEOUT_MS = 8000

/** The kinds a picture can be drawn for. */
export function hasFilePicture(kind: FileKind): boolean {
    return kind === 'image' || kind === 'pdf' || kind === 'ebook' || kind === 'video'
}

/** The size that fits `width` by `height` within `edge` on its longest side. A smaller picture keeps its size. */
export function fitWithin(width: number, height: number, edge: number): { width: number; height: number } {
    const longest = Math.max(width, height)
    if (!(longest > 0) || !(edge > 0)) return { width: 0, height: 0 }
    const scale = Math.min(1, edge / longest)
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** The files of an EBook that the cover is found through. */
export interface CoverSource {
    loadText(name: string): string | null
    has(name: string): boolean
}

/** The value of `name` in a tag's text, or null. */
function attribute(tag: string, name: string): string | null {
    const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
    return found ? (found[1] ?? found[2] ?? null) : null
}

const decodeEntities = (text: string) => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")

/** `href` as a path in the zip, read from the folder `base` is in. Null when it leaves the zip. */
function resolveInZip(base: string, href: string): string | null {
    let path: string
    try {
        path = decodeURIComponent(decodeEntities(href).split('#')[0])
    } catch {
        return null
    }
    const parts = base.split('/').slice(0, -1)
    for (const part of path.split('/')) {
        if (part === '' || part === '.') continue
        if (part === '..') {
            if (parts.length === 0) return null
            parts.pop()
        } else parts.push(part)
    }
    return parts.join('/')
}

/**
 * The name, in an EBook's zip, of its cover picture, or null when it names none. Read from the
 * package document: the manifest item marked `cover-image` (EPUB 3), or the one a `cover` meta
 * names (EPUB 2). Only a picture counts, since some books name a page there.
 */
export function ebookCoverName(zip: CoverSource): string | null {
    const book = packageOf(zip)
    const item = book && coverItem(book.opf)
    if (!book || !item?.href || !item.type.toLowerCase().startsWith('image/')) return null
    const name = resolveInZip(book.name, item.href)
    return name !== null && zip.has(name) ? name : null
}

/** An EBook's package document and its name in the zip, found through the container file. */
function packageOf(zip: CoverSource): { name: string; opf: string } | null {
    const container = zip.loadText('META-INF/container.xml')
    const rootfile = container ? /<rootfile\b[^>]*>/i.exec(container) : null
    const name = rootfile ? attribute(rootfile[0], 'full-path') : null
    const opf = name ? zip.loadText(name) : null
    return name && opf ? { name, opf } : null
}

/** The manifest item a package document gives as its cover: the one marked `cover-image`, else the one its `cover` meta names. */
function coverItem(opf: string): { href: string | null; type: string } | undefined {
    const items = [...opf.matchAll(/<item\b[^>]*>/gi)].map(([tag]) => ({
        id: attribute(tag, 'id'),
        href: attribute(tag, 'href'),
        type: attribute(tag, 'media-type') ?? '',
        properties: (attribute(tag, 'properties') ?? '').split(/\s+/),
    }))
    const marked = items.find((entry) => entry.properties.includes('cover-image'))
    if (marked) return marked
    const named = [...opf.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag).find((tag) => attribute(tag, 'name')?.toLowerCase() === 'cover')
    const coverId = named ? attribute(named, 'content') : null
    return coverId === null ? undefined : items.find((entry) => entry.id === coverId)
}

/** A canvas of `source` scaled to fit `edge`. */
function scaled(source: CanvasImageSource, width: number, height: number, edge: number): HTMLCanvasElement | null {
    const size = fitWithin(width, height, edge)
    if (size.width === 0) return null
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, size.width, size.height)
    return canvas
}

async function imagePicture(url: string, edge: number): Promise<HTMLCanvasElement | null> {
    const img = new Image()
    img.src = url
    await img.decode()
    return scaled(img, img.naturalWidth, img.naturalHeight, edge)
}

async function pdfPicture(bytes: Uint8Array, edge: number): Promise<HTMLCanvasElement | null> {
    const { openPdf } = await import('#lib/document/view/viewers/pdf/pdf-library.js')
    // A PDF that asks for a password has no picture: nobody is here to type one.
    let task: Awaited<ReturnType<typeof openPdf>> | undefined
    try {
        task = await openPdf(bytes, () => void task?.destroy())
        const pdf = await task.promise
        const page = await pdf.getPage(1)
        const natural = page.getViewport({ scale: 1 })
        const size = fitWithin(natural.width, natural.height, edge)
        if (size.width === 0) return null
        // Never past the page's own size times two: a small page drawn sharp, not blown up.
        const viewport = page.getViewport({ scale: Math.min(2, Math.max(size.width / natural.width, edge / Math.max(natural.width, natural.height))) })
        const canvas = document.createElement('canvas')
        canvas.width = Math.floor(viewport.width)
        canvas.height = Math.floor(viewport.height)
        await page.render({ canvas, viewport }).promise
        page.cleanup()
        return canvas
    } finally {
        void task?.destroy()
    }
}

async function ebookPicture(bytes: Uint8Array, edge: number): Promise<HTMLCanvasElement | null> {
    const { openEbookZip } = await import('#lib/document/ebook/ebook-zip.js')
    const zip = openEbookZip(bytes)
    const name = ebookCoverName(zip)
    const blob = name ? zip.loadBlob(name) : null
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    try {
        return await imagePicture(url, edge)
    } finally {
        URL.revokeObjectURL(url)
    }
}

/** A frame from the start of the video at `url`: a second in, or a tenth of the way through a shorter one. */
function videoPicture(url: string, edge: number): Promise<HTMLCanvasElement | null> {
    return new Promise((resolve) => {
        const video = document.createElement('video')
        video.muted = true
        video.preload = 'auto'
        video.playsInline = true
        let done = false
        const finish = (canvas: HTMLCanvasElement | null) => {
            if (done) return
            done = true
            clearTimeout(timer)
            video.removeAttribute('src')
            video.load()
            resolve(canvas)
        }
        const timer = setTimeout(() => finish(null), VIDEO_FRAME_TIMEOUT_MS)
        video.onerror = () => finish(null)
        video.onloadeddata = () => {
            const at = Number.isFinite(video.duration) ? Math.min(1, video.duration / 10) : 0
            if (at > 0) video.currentTime = at
            else finish(scaled(video, video.videoWidth, video.videoHeight, edge))
        }
        video.onseeked = () => finish(scaled(video, video.videoWidth, video.videoHeight, edge))
        video.src = url
    })
}

/**
 * Draw the picture for a file of `kind` from the address its bytes are at (an object URL), no
 * larger than `edge` on its longest side. Null when the kind has none or the file gives none.
 */
export async function drawFilePicture(kind: FileKind, url: string, edge: number): Promise<HTMLCanvasElement | null> {
    try {
        if (kind === 'image') return await imagePicture(url, edge)
        if (kind === 'video') return await videoPicture(url, edge)
        if (kind !== 'pdf' && kind !== 'ebook') return null
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
        return kind === 'pdf' ? await pdfPicture(bytes, edge) : await ebookPicture(bytes, edge)
    } catch (error) {
        console.warn(`[library] no picture could be drawn for a ${kind} file`, error)
        return null
    }
}

/** {@link drawFilePicture} as a WebP file, or a PNG where the browser writes no WebP. */
export async function filePictureBlob(kind: FileKind, url: string, edge: number): Promise<Blob | null> {
    const canvas = await drawFilePicture(kind, url, edge)
    if (!canvas) return null
    const encode = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
    const webp = await encode('image/webp', 0.8)
    const blob = webp?.type === 'image/webp' ? webp : await encode('image/png')
    canvas.width = canvas.height = 0
    return blob
}
