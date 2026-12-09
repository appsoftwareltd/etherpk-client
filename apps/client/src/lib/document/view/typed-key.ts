/**
 * Whether a key types a character: one character, with no Ctrl, Cmd or Alt held and no composition
 * under way. What an editor waiting for its text keeps from the browser (`text-arriving.ts`), and
 * what starts an empty part's first Block (`BlocksField.svelte`).
 */
export function typesCharacter(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'isComposing'>): boolean {
    return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing
}
