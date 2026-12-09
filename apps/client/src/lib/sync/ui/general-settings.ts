/**
 * The General tab of Settings as fields and back: what each field shows for the settings saved, and
 * what the fields as typed mean as settings to save. Each setting applies as it changes (no Save
 * button), so this is read after every change: a field that holds no value is refused at that field
 * and keeps what was saved, and every other field still applies.
 *
 * Pure, so the rules are unit- and property-tested (`general-settings.test.ts`,
 * `general-settings.property.test.ts`). `GraphSettingsDialog.svelte` draws the fields.
 */
import { normalizeDisplaySize } from '#lib/document/view/augmentations/image-display-size.js'
import {
    CONTENT_WIDTH_HIGHEST,
    CONTENT_WIDTH_LOWEST,
    CONTENT_WIDTH_OFF,
    DEFAULT_CONTENT_WIDTH,
    DEFAULT_IMAGE_DISPLAY_SIZE,
    DEFAULT_RECENT_COUNT,
    IMAGE_DISPLAY_SIZE_OFF,
    MAX_RECENT_COUNT,
    MIN_RECENT_COUNT,
    normalizeHexColor,
    parseContentWidthField,
    type GraphSettings,
} from '#lib/storage/fs/graph-settings.js'

/** The fields of the General tab as the person sees them. */
export interface GeneralFields {
    name: string
    displaySize: string
    contentWidth: string
    codeLanguage: string
    /** A number input's value: a number, or '' (or NaN) when it holds none. */
    recentCount: number | string
    /** A Template's name, or '' for none. */
    journalTemplate: string
    /** A colour, or null for the theme's own. */
    toolbarColor: string | null
    /** The folder's path on this device, where the graph has one. */
    folderPath?: string
}

/** What the General tab saves: the graph's name, its shared settings, and the per-device folder path. */
export interface GeneralSaved {
    name: string
    settings: GraphSettings
    folderPath?: string
}

/** The fields that can hold something that is not a value. */
export type GeneralField = 'name' | 'displaySize' | 'contentWidth' | 'recentCount' | 'toolbarColor'

export interface GeneralRead {
    /** What to save: every field that holds a value, and what was saved for each that does not. */
    saved: GeneralSaved
    /** The message for each field that holds no value. */
    errors: Partial<Record<GeneralField, string>>
}

/** What each field shows for `saved`: the effective value, so an untouched graph shows its defaults. */
export function generalFields(saved: GeneralSaved): GeneralFields {
    const { settings } = saved
    return {
        name: saved.name,
        displaySize: settings.defaultMaxImageDisplaySize ?? DEFAULT_IMAGE_DISPLAY_SIZE,
        contentWidth: String(settings.maxContentWidth ?? DEFAULT_CONTENT_WIDTH),
        codeLanguage: settings.defaultCodeLanguage ?? '',
        recentCount: settings.recentDocumentCount ?? DEFAULT_RECENT_COUNT,
        journalTemplate: settings.journalTemplate ?? '',
        toolbarColor: settings.toolbarColor ?? null,
        ...(saved.folderPath !== undefined ? { folderPath: saved.folderPath } : {}),
    }
}

/** A field read as a setting: the value to save (undefined removes the key), or why it holds none. */
type Reading = { value: GraphSettings[SettingKey] | undefined } | { error: string }

/** The settings keys the General tab edits, one field each. */
type SettingKey = 'defaultMaxImageDisplaySize' | 'maxContentWidth' | 'defaultCodeLanguage' | 'recentDocumentCount' | 'journalTemplate' | 'toolbarColor'

/** The image size field: blank is the default, `0` no hint at all, else a size. */
function readDisplaySize(fields: GeneralFields): Reading {
    const trimmed = fields.displaySize.trim()
    if (trimmed === '') return { value: undefined }
    if (trimmed === IMAGE_DISPLAY_SIZE_OFF) return { value: IMAGE_DISPLAY_SIZE_OFF }
    const normalized = normalizeDisplaySize(trimmed)
    return normalized ? { value: normalized } : { error: 'Image size: enter a width like 800, width×height like 800x600, or 0 for natural size.' }
}

/** The Document width field: blank is the default, `0` fills the pane, else a width within bounds. */
function readContentWidth(fields: GeneralFields): Reading {
    const width = parseContentWidthField(fields.contentWidth)
    return width === null
        ? { error: `Document width: enter a width between ${CONTENT_WIDTH_LOWEST} and ${CONTENT_WIDTH_HIGHEST}, or ${CONTENT_WIDTH_OFF} to fill the pane.` }
        : { value: width }
}

function readRecentCount(fields: GeneralFields): Reading {
    const count = typeof fields.recentCount === 'number' ? fields.recentCount : Number.NaN
    return Number.isInteger(count) && count >= MIN_RECENT_COUNT && count <= MAX_RECENT_COUNT
        ? { value: count }
        : { error: `Recent documents: enter a whole number between ${MIN_RECENT_COUNT} and ${MAX_RECENT_COUNT}.` }
}

function readToolbarColor(fields: GeneralFields): Reading {
    if (fields.toolbarColor === null) return { value: undefined }
    const hex = normalizeHexColor(fields.toolbarColor)
    return hex ? { value: hex } : { error: 'Toolbar colour: pick a colour, or use the theme colour.' }
}

/** A blank text field removes its setting; anything else is saved as typed, trimmed. */
const readText = (text: string): Reading => ({ value: text.trim() === '' ? undefined : text.trim() })

/** Each field the General tab draws, the setting it edits and how it is read. */
const SETTING_FIELDS: readonly { field: Exclude<keyof GeneralFields, 'name' | 'folderPath'>; key: SettingKey; read: (fields: GeneralFields) => Reading }[] = [
    { field: 'displaySize', key: 'defaultMaxImageDisplaySize', read: readDisplaySize },
    { field: 'contentWidth', key: 'maxContentWidth', read: readContentWidth },
    { field: 'codeLanguage', key: 'defaultCodeLanguage', read: (fields) => readText(fields.codeLanguage) },
    { field: 'recentCount', key: 'recentDocumentCount', read: readRecentCount },
    { field: 'journalTemplate', key: 'journalTemplate', read: (fields) => readText(fields.journalTemplate) },
    { field: 'toolbarColor', key: 'toolbarColor', read: readToolbarColor },
]

/**
 * The fields read as settings over `saved`. Starts from the saved settings, not from nothing: the
 * tab does not edit every key the settings hold (the favourites are changed from the Sidebar), and
 * building them afresh would drop those. A field still showing what it showed for the saved
 * settings was not changed, and keeps the saved key as it is: a graph that never set a size keeps
 * none, rather than gaining the default written out because another field changed.
 */
export function readGeneralFields(fields: GeneralFields, saved: GeneralSaved): GeneralRead {
    const settings: Record<string, unknown> = { ...saved.settings }
    const errors: GeneralRead['errors'] = {}
    const shown = generalFields(saved)
    for (const { field, key, read } of SETTING_FIELDS) {
        if (fields[field] === shown[field]) continue
        const reading = read(fields)
        if ('error' in reading) errors[field as GeneralField] = reading.error
        else if (reading.value === undefined) delete settings[key]
        else settings[key] = reading.value
    }
    const name = fields.name.trim()
    if (name === '') errors.name = 'Give the graph a name.'
    return {
        saved: {
            name: errors.name ? saved.name : name,
            settings: settings as GraphSettings,
            ...(fields.folderPath !== undefined ? { folderPath: fields.folderPath.trim() } : {}),
        },
        errors,
    }
}

/** A value with its object keys in order, so two settings that hold the same compare the same. */
function canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonical)
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]))
    }
    return value
}

/** Whether saving `next` would change nothing over `saved`. */
export function sameGeneral(next: GeneralSaved, saved: GeneralSaved): boolean {
    return JSON.stringify(canonical(next)) === JSON.stringify(canonical(saved))
}
