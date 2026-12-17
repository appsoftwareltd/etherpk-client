/**
 * What a person is told when another device's write replaced text in a [[Protected Document]]
 * (ADR 0246). A protected body is one envelope, written whole, so two devices' edits cannot be
 * merged as an ordinary document's are: the text typed last is kept (ADR 0028) and the other is
 * replaced. Pure, so the wording is tested here.
 */

/**
 * Text typed on this device, and not yet saved, was replaced. `kept`: the replaced text was sealed
 * and queued as a version of the document.
 */
export function replacedEditsMessage(concept: string, backend: 'server' | 'filesystem', kept: boolean): string {
    const where = backend === 'server' ? 'on another device' : 'outside EtherPK'
    const replaced = `${concept} was changed ${where}, and that change replaced the text typed on this device`
    if (kept) return `${replaced}. The replaced text is kept in the Version history of ${concept}.`
    return `${replaced} since ${concept} was last saved.`
}

/**
 * Two devices each saved the document before hearing of the other's change, and this device has
 * read both. `kept`: the text that was not typed last is queued as a version of the document.
 */
export function crossedChangesMessage(concept: string, kept: boolean): string {
    const crossed = `${concept} was changed on two devices, and neither device had the other device's change. The text typed last is shown.`
    return kept ? `${crossed} The other text is kept in the Version history of ${concept}.` : crossed
}

/** What to say of `replaced`: unsaved text of this device's comes first, since that is what the person was doing. */
export function replacedTextMessage(concept: string, backend: 'server' | 'filesystem', replaced: { unsaved: string | null }, kept: boolean): string {
    return replaced.unsaved !== null ? replacedEditsMessage(concept, backend, kept) : crossedChangesMessage(concept, kept)
}

/** The notice's button, where the replaced text was kept: the Command's own name. */
export const REPLACED_EDITS_ACTION = 'Version history'
