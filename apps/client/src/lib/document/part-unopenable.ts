/**
 * What a dialog or a tab says when the document a part of it lives in cannot be opened: the [[Task
 * Editor]] on a task, an [[Embedded Editor]] on its lines, a [[Block View]] on its Block. One wording,
 * so the same state reads the same everywhere (Style Guide, Copy: "One state has one wording").
 *
 * Where an editor shows the document as a [[Draft]] (`open-drafts.ts`), it says so, and that typing in
 * it creates the document: a Draft's first edit creates it (ADR 0050), and then the part opens.
 * Otherwise the document may have been renamed or deleted since it was read, or be a Draft the
 * Client cannot see, and the owner's wording names all three (2026-12-09).
 *
 * `part` is what cannot be opened, as the sentence names it: "the task", "the block", or "it" where
 * the document is what the person sees.
 */
export function partUnopenable(document: string, part: string, draft: boolean): string {
    if (draft) return `"${document}" is a draft that has not been created yet, so ${part} cannot be opened here. Type in "${document}" to create the document, then try again.`
    return `"${document}" was renamed, deleted or only exists as a draft, so ${part} cannot be opened here.`
}
