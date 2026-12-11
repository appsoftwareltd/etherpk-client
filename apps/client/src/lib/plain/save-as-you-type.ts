/**
 * **Save as you type**, a person's setting for every [[Plain Folder]] and [[Single File]] (ADR 0235):
 * off by default, so a file changes on disk only when the person saves it. On, each edit is saved a
 * moment after it is made, as a graph saves, and no copies of unsaved edits are kept.
 */
import type { PersonSettings } from '../person-settings/person-settings'

/** The key the setting is kept under: absent while off. */
export const SAVE_AS_YOU_TYPE_SETTING = 'files.save-as-you-type'

export function saveAsYouType(settings: Pick<PersonSettings, 'get'>): boolean {
    return settings.get(SAVE_AS_YOU_TYPE_SETTING) === 'on'
}

export function setSaveAsYouType(settings: Pick<PersonSettings, 'set'>, on: boolean): void {
    settings.set(SAVE_AS_YOU_TYPE_SETTING, on ? 'on' : null)
}
