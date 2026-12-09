/**
 * The frame a dialog of editors is drawn in (ADR 0170, ADR 0224, ADR 0225): wide, at the top of the
 * window, where its height can change without its heading moving, and the whole screen on a phone.
 * An extension's form with a `blocks` field, its Block Editor (`FormDialog.svelte`) and a dialog
 * frame an extension fills itself (`DialogFrame.svelte`, the Task Editor's) are drawn in it, so the
 * three sit in the same place at the same size.
 */
export const EDITORS_FRAME = { size: 'xl', placement: 'top', fillPhone: true } as const
