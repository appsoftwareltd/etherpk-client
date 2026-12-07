/**
 * The rules of the dialog behind `context.dialogs.prompt` (`PromptDialog.svelte`) that need no
 * page: which key answers, what the answer is, and what describes the field to a screen reader.
 * Apart from the component, so the rules can be tested without Svelte.
 */

/**
 * Whether a key pressed in the field answers the question. In a text area (`multiline`) Enter adds
 * a line, as it does in any text area, and Ctrl+Enter or Cmd+Enter answers. On one line this is
 * never true: Enter there is the dialog's form's, which answers on it. The Enter that ends a
 * composition (an input method choosing a word) answers nothing.
 */
export function promptKeyAnswers(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'isComposing'>, multiline: boolean): boolean {
    return multiline && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing
}

/** The answer a prompt gives for the field's text: trimmed at its ends, with every line break inside kept. */
export function promptAnswer(text: string): string {
    return text.trim()
}

/** The ids of what describes the field (`aria-describedby`): the hint, then the error, or undefined with neither. */
export function promptDescribedBy(uid: string, shown: { hint: boolean; error: boolean }): string | undefined {
    const ids = [shown.hint ? `${uid}-hint` : null, shown.error ? `${uid}-error` : null].filter((id) => id !== null)
    return ids.length > 0 ? ids.join(' ') : undefined
}
