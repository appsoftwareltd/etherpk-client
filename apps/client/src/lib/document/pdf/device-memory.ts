/**
 * What this device remembers about reading PDFs: never synced, never in an [[Export]], like
 * [[Layout]] and [[Reading Position]]. A zoom that suits a phone is wrong on a desktop, so it stays
 * here. So does a folder graph's [[Reading Place]]: a write per reading session into `etherpk/`
 * would dirty a folder tracked in git and cause conflicts in one synced by another tool.
 */

import type { PdfOpenedFrom } from './page-requests'

/** Where a person has reached: 1-based page, how far down it (0 to 1), and when. */
export interface ReadingPlace {
    page: number
    offset: number
    at: number
}

export interface PdfPreferences {
    pageByPage: boolean
    darkPages: boolean
    keepScreenOn: boolean
    /** A stylus's pressure changes the Pen's width. A mouse or a finger reports none, so it does nothing there. */
    penPressure: boolean
    /** A finger draws in place of scrolling. Unset until a person changes it, because the default depends on the device. */
    fingerDraws?: boolean
    /** On a touch phone, the top bar and the page buttons go while a person reads. */
    hidesControls: boolean
    /** The hint on how to bring them back has been shown here. */
    controlsHintSeen?: boolean
    /** What the drawing tools last used. Checked when read (annotation-palette.ts). */
    inkColour?: unknown
    highlightColour?: unknown
    customColour?: unknown
    penWidth?: unknown
    highlighterWidth?: unknown
}

export interface RememberedPdf {
    zoom?: number
    /** The zoom was a fit to the width, which fits again at another width. */
    fitWidth?: boolean
    crop?: boolean
    place?: ReadingPlace
    /** When the person last chose **Forget my place**: a place reached by then is not in force (`reading-place.ts`). */
    forgotAt?: number
    /** The reference last clicked to open it, which a saved copy's link can follow. */
    openedFrom?: PdfOpenedFrom
}

export interface PdfDeviceMemory {
    preferences(): PdfPreferences
    setPreferences(change: Partial<PdfPreferences>): void
    pdf(graphId: string, hash: string): RememberedPdf
    updatePdf(graphId: string, hash: string, change: RememberedPdf): void
    /** Forget one PDF, when it is deleted. */
    forgetPdf(graphId: string, hash: string): void
}

const KEY = 'etherpk.pdf.device'
const DEFAULTS: PdfPreferences = { pageByPage: false, darkPages: false, keepScreenOn: true, penPressure: true, hidesControls: true }
/** Enough for a person's reading, without letting the record grow for ever. */
export const MAX_REMEMBERED_PDFS = 200

interface Record {
    preferences: Partial<PdfPreferences>
    /** In the order they were last used, oldest first. */
    pdfs: Array<[key: string, value: RememberedPdf]>
}

type DeviceStorage = Pick<Storage, 'getItem' | 'setItem'>

function readRecord(storage: DeviceStorage): Record {
    try {
        const raw = JSON.parse(storage.getItem(KEY) ?? 'null') as Partial<Record> | null
        return {
            preferences: raw?.preferences && typeof raw.preferences === 'object' ? raw.preferences : {},
            pdfs: Array.isArray(raw?.pdfs) ? raw.pdfs : [],
        }
    } catch {
        return { preferences: {}, pdfs: [] }
    }
}

export function createPdfDeviceMemory(storage: DeviceStorage): PdfDeviceMemory {
    let record = readRecord(storage)
    // Set while the browser refuses to store anything. What this window holds is then the only copy.
    let unsaved = false

    /**
     * Read again before each use, because another window of this browser may have written since, and
     * writing back an old copy would lose the place that window reached, or the forget it made.
     */
    function reread(): void {
        if (!unsaved) record = readRecord(storage)
    }

    function save(): void {
        // Losing this costs a person their zoom, so a browser that refuses to store it is not an
        // error worth interrupting them for. The record still answers for this session.
        try {
            storage.setItem(KEY, JSON.stringify(record))
            unsaved = false
        } catch {
            unsaved = true
        }
    }

    const keyOf = (graphId: string, hash: string) => `${graphId}:${hash}`

    return {
        preferences() {
            reread()
            return { ...DEFAULTS, ...record.preferences }
        },
        setPreferences(change) {
            reread()
            record.preferences = { ...record.preferences, ...change }
            save()
        },
        pdf(graphId, hash) {
            reread()
            const key = keyOf(graphId, hash)
            return record.pdfs.find(([k]) => k === key)?.[1] ?? {}
        },
        updatePdf(graphId, hash, change) {
            reread()
            const key = keyOf(graphId, hash)
            const held = record.pdfs.find(([k]) => k === key)?.[1] ?? {}
            const pdfs = record.pdfs.filter(([k]) => k !== key)
            // Through JSON, so a key set to `undefined` is gone in this window as it is in the storage.
            pdfs.push([key, JSON.parse(JSON.stringify({ ...held, ...change })) as RememberedPdf])
            record.pdfs = pdfs.slice(-MAX_REMEMBERED_PDFS)
            save()
        },
        forgetPdf(graphId, hash) {
            reread()
            const key = keyOf(graphId, hash)
            record.pdfs = record.pdfs.filter(([k]) => k !== key)
            save()
        },
    }
}

let shared: PdfDeviceMemory | undefined

/** The browser's record. A record that cannot reach `localStorage` works for the session alone. */
export function pdfDeviceMemory(): PdfDeviceMemory {
    shared ??= createPdfDeviceMemory(
        typeof localStorage === 'undefined' ? { getItem: () => null, setItem: () => {} } : localStorage,
    )
    return shared
}
