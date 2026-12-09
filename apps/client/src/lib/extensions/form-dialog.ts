/**
 * The rules of the dialog behind `context.dialogs.form` (`FormDialog.svelte`) that need no page:
 * what each field starts with, what a field's button puts in it, which fields are refused, which
 * key submits, what the answer is, and what describes a field to a screen reader. Apart from the
 * component, so the rules can be tested without Svelte.
 */
import type { BlockEditorField, BlockEditorOptions, FormField, FormOptions } from '@appsoftwareltd/etherpk-extension-api'

import { promptAnswer, promptKeyAnswers } from './prompt-dialog'

/** A field's id names its elements and its key in the answer. */
const FIELD_ID = /^[A-Za-z0-9_-]+$/

/** Refuse fields the dialog cannot draw: none, an id that cannot name an element, or two fields with one id. */
function checkFieldIds(fields: readonly { id: string }[] | undefined, what: string): void {
    if (!Array.isArray(fields) || fields.length === 0) throw new Error(`A ${what} needs at least one field.`)
    const seen = new Set<string>()
    for (const { id } of fields) {
        if (typeof id !== 'string' || !FIELD_ID.test(id)) throw new Error(`A ${what} field's id is letters, digits, hyphens and underscores, and "${String(id)}" is not.`)
        if (seen.has(id)) throw new Error(`A ${what} cannot hold two fields with the id "${id}".`)
        seen.add(id)
    }
}

/** Refuse options the dialog cannot draw: no field, an id that cannot name an element, or two fields with one id. */
export function checkFormOptions(options: FormOptions): void {
    checkFieldIds(options.fields, 'form')
}

/** Refuse a Block Editor the dialog cannot draw: no document or line, no field, ids as a form's, a part it does not know, or a link hidden where it cannot be. */
export function checkBlockEditorOptions(options: BlockEditorOptions): void {
    if (typeof options.document !== 'string' || options.document.trim() === '') throw new Error('A Block Editor needs the document the Block is in.')
    if (!Number.isInteger(options.line) || options.line < 0) throw new Error(`A Block Editor needs the Block's line, a whole number from 0, and ${String(options.line)} is not.`)
    checkFieldIds(options.fields, 'Block Editor')
    options.fields.forEach(checkBlockEditorField)
}

/** Refuse a field of a Block Editor with a part it does not know, or a link hidden where it cannot be. */
function checkBlockEditorField(field: BlockEditorField): void {
    if (field.part !== 'own' && field.part !== 'nested') throw new Error(`A Block Editor field's part is "own" or "nested", and "${String(field.part)}" is not.`)
    if (field.hiddenLink === undefined) return
    if (field.part !== 'own') throw new Error(`A Block Editor field hides a link (hiddenLink) only in the Block's own lines, and "${field.id}" shows the nested part.`)
    if (typeof field.hiddenLink !== 'string' || field.hiddenLink.trim() === '') throw new Error(`A Block Editor field's hiddenLink names a concept, and "${String(field.hiddenLink)}" does not.`)
}

/** A `blocks` field: an outline written in the document editor, its text markdown. */
export const isBlocksField = (field: FormField): boolean => field.kind === 'blocks'

/** A `concept` field: a Name Filter that may also take a new name, its text the name chosen. */
export const isConceptField = (field: FormField): boolean => field.kind === 'concept'

/** A line that is a bullet: its marker, then a space or nothing. */
const BULLET = /^\s*[-*+](?:\s|$)/

/**
 * The text a `blocks` field starts with: an empty bullet to type in, or the markdown it was given,
 * each line that is no bullet made one (a blank line between them dropped), so the field opens as
 * an outline.
 */
export function blocksStart(value: string | undefined): string {
    const lines = (value ?? '').replace(/\r\n?/g, '\n').split('\n')
    if (lines.every((line) => line.trim() === '')) return '- '
    if (BULLET.test(lines.find((line) => line.trim() !== '') ?? '')) return lines.join('\n').trimEnd()
    return lines
        .filter((line) => line.trim() !== '')
        .map((line) => `- ${line.trim()}`)
        .join('\n')
}

/** A bullet with nothing after its marker. */
const EMPTY_BULLET = /^\s*[-*+]\s*$/

/**
 * What a `blocks` field answers: its markdown, with the empty bullets at its end and the spaces
 * after its last words left out, or nothing when it holds no words at all.
 */
export function blocksAnswerOf(text: string): string {
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    while (lines.length > 0 && (lines[lines.length - 1].trim() === '' || EMPTY_BULLET.test(lines[lines.length - 1]))) lines.pop()
    if (lines.every((line) => line.trim() === '' || EMPTY_BULLET.test(line))) return ''
    return lines.map((line) => line.trimEnd()).join('\n')
}

/**
 * Where a field's button puts its words in a `blocks` field: at the caret, in place of what is
 * selected, or in place of an empty field's bullet. The caret goes after them.
 */
export function blocksFill(text: string, words: string, selection: { from: number; to: number }): { from: number; to: number; insert: string; caret: number } {
    if (blocksAnswerOf(text) === '') {
        const insert = `- ${words}`
        return { from: 0, to: text.length, insert, caret: insert.length }
    }
    return { from: selection.from, to: selection.to, insert: words, caret: selection.from + words.length }
}

/** What each field holds as the dialog opens: the text it was given, or none; a `blocks` field as an outline. */
export function formValues(fields: readonly FormField[]): Record<string, string> {
    return Object.fromEntries(fields.map((field) => [field.id, isBlocksField(field) ? blocksStart(field.value) : (field.value ?? '')]))
}

/** A field's text as it counts: a `blocks` field's markdown without its empty bullets, any other's trimmed. */
function counted(field: FormField, text: string): string {
    return isBlocksField(field) ? blocksAnswerOf(text) : promptAnswer(text)
}

/**
 * Whether any field holds other words than it started with. A concept chosen is not typed: closing
 * the form loses nothing of it that is worth asking about.
 */
export function formTouched(fields: readonly FormField[], start: Readonly<Record<string, string>>, values: Readonly<Record<string, string>>): boolean {
    return fields.some((field) => !isConceptField(field) && counted(field, values[field.id] ?? '') !== counted(field, start[field.id] ?? ''))
}

/**
 * What closing a form that keeps what was typed (`keepOnClose`) does: `close` when nothing was
 * typed, `submit` when it was closed (Esc, the close button, a press outside) with every required
 * field filled, and otherwise `ask` whether to discard it. Cancel asks once something was typed.
 */
export function closeOutcome(fields: readonly FormField[], start: Readonly<Record<string, string>>, values: Readonly<Record<string, string>>, via: 'close' | 'cancel'): 'close' | 'submit' | 'ask' {
    if (!formTouched(fields, start, values)) return 'close'
    if (via === 'close' && Object.keys(formErrors(fields, values)).length === 0) return 'submit'
    return 'ask'
}

/** The fields' text once a field's button has been pressed: its words in that field, in place of what was there. */
export function formFilled(values: Readonly<Record<string, string>>, field: FormField): Record<string, string> {
    return field.fill ? { ...values, [field.id]: field.fill.value } : { ...values }
}

/** The message for each field that may not be submitted as it is: a required field left empty. */
export function formErrors(fields: readonly FormField[], values: Readonly<Record<string, string>>): Record<string, string> {
    const errors: Record<string, string> = {}
    for (const field of fields) {
        if (field.required !== undefined && counted(field, values[field.id] ?? '') === '') errors[field.id] = field.required
    }
    return errors
}

/** The first field in error, in the order the fields are drawn, which the keyboard goes to. */
export function firstFieldInError(fields: readonly FormField[], errors: Readonly<Record<string, string>>): string | undefined {
    return fields.find((field) => errors[field.id] !== undefined)?.id
}

/** The answer a form gives: each field's text by its id, trimmed at its ends, with every line break inside kept. */
export function formAnswer(fields: readonly FormField[], values: Readonly<Record<string, string>>): Record<string, string> {
    return Object.fromEntries(fields.map((field) => [field.id, counted(field, values[field.id] ?? '')]))
}

/**
 * Whether a key pressed in a field submits the form. In a text area Enter adds a line and Ctrl+Enter
 * or Cmd+Enter, with no other modifier, submits, as in a prompt. On one line this is never true: Enter there is the dialog's
 * form's, which submits on it.
 */
export function formKeySubmits(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'isComposing'>, multiline: boolean): boolean {
    // Ctrl+Enter alone: Ctrl+Shift+Enter is an editor's task key, and Alt with it another chord, each
    // left to the field that has the keyboard (it does nothing in the Question, 2026-12-08).
    return !event.shiftKey && !event.altKey && promptKeyAnswers(event, multiline)
}

/** The ids of what describes a field (`aria-describedby`): its hint, then its error, or undefined with neither. */
export function formDescribedBy(uid: string, fieldId: string, shown: { hint: boolean; error: boolean }): string | undefined {
    const ids = [shown.hint ? `${uid}-${fieldId}-hint` : null, shown.error ? `${uid}-${fieldId}-error` : null].filter((id) => id !== null)
    return ids.length > 0 ? ids.join(' ') : undefined
}

/** What the dialog behind `form` and `editBlock` is asked: a form to answer, or a Block to edit in place (`FormDialog.svelte`). */
export type FormDialogRequest = { kind: 'form'; options: FormOptions } | { kind: 'block'; options: BlockEditorOptions }
