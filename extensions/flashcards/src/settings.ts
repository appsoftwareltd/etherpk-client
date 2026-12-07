/**
 * The four settings Flashcards shows (Settings and Extensions → Flashcards), read with their
 * defaults and limits. A setting is text in the manifest, so a value that is not a number in range
 * falls back to the default, and the side bar says which one and why rather than guessing.
 */
import type { ExtensionSettings } from '@appsoftwareltd/etherpk-extension-api'

export interface FlashcardSettings {
    /** 0.7 to 0.99. */
    desiredRetention: number
    newPerDay: number
    reviewsPerDay: number
    buryRelated: boolean
}

export const DEFAULT_SETTINGS: FlashcardSettings = { desiredRetention: 0.9, newPerDay: 20, reviewsPerDay: 200, buryRelated: true }

/** A setting whose text could not be used, in words for the side bar. */
export interface SettingProblem {
    id: string
    message: string
}

/** A whole number from `text` within [min, max], or null when it is not one. */
function wholeNumber(text: string, min: number, max: number): number | null {
    if (!/^\s*\d+\s*%?\s*$/.test(text)) return null
    const value = Number.parseInt(text, 10)
    return value >= min && value <= max ? value : null
}

/** The settings as the person set them, each one they left empty at its default. */
export function readSettings(settings: Pick<ExtensionSettings, 'get'>): { values: FlashcardSettings; problems: SettingProblem[] } {
    const values = { ...DEFAULT_SETTINGS }
    const problems: SettingProblem[] = []
    const retention = settings.get('desired-retention')?.trim()
    if (retention) {
        const percent = wholeNumber(retention, 70, 99)
        if (percent === null) problems.push({ id: 'desired-retention', message: `Desired retention is "${retention}", which is not a whole number from 70 to 99, so 90 is used.` })
        else values.desiredRetention = percent / 100
    }
    const newPerDay = settings.get('new-per-day')?.trim()
    if (newPerDay) {
        const value = wholeNumber(newPerDay, 0, 9999)
        if (value === null) problems.push({ id: 'new-per-day', message: `New Flashcards a day is "${newPerDay}", which is not a whole number from 0 to 9999, so 20 is used.` })
        else values.newPerDay = value
    }
    const reviewsPerDay = settings.get('reviews-per-day')?.trim()
    if (reviewsPerDay) {
        const value = wholeNumber(reviewsPerDay, 0, 99999)
        if (value === null) problems.push({ id: 'reviews-per-day', message: `Reviews a day is "${reviewsPerDay}", which is not a whole number from 0 to 99999, so 200 is used.` })
        else values.reviewsPerDay = value
    }
    values.buryRelated = settings.get('bury-related') !== 'false'
    return { values, problems }
}
