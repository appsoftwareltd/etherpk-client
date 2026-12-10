/**
 * The [[Quick Note Dialog]]'s Command (ADR 0230): opens the dialog with the caret in its box.
 * Registered by the workspace, which hosts the dialog; Alt+N, the Activity Bar's Quick note button
 * and the `?launch=quick-note` address all run it.
 */
export const QUICK_NOTES_OPEN = 'quickNotes.open'
