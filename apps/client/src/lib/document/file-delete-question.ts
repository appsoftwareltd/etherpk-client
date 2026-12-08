/**
 * What the one delete dialog says (ADR 0227), wherever a file is deleted: the trash on a reference,
 * a file's tab, the PDF and EBook readers and the [[Library]]. Pure: a plan in, the words and the
 * buttons out, so every surface asks the same question in the same words and the wording tests
 * without a dialog.
 *
 * A file documents link to can be deleted. The question names them and says their links will show
 * the file as missing, so the person knows before confirming what the delete changes beyond the file.
 */
import type { FileHoldings } from './pdf/orphan-notes'
import type { FileDeleteBlock, FileDeletePlan } from './asset-delete'

export interface FileDeleteQuestion {
    title: string
    /** The question's sentences, in order. */
    lines: string[]
    /** Documents that link to the file, each a way to open it, when more are linked than a sentence names. */
    documents: string[]
    /** Protected documents that could not be checked: said apart, since a link in one is not named. */
    warning: string | null
    /** The danger button's words, or null when there is nothing to delete and the dialog only closes. */
    confirm: string | null
    /** Offer to remove the reference in front of the person alone: the trash in a document. */
    unlink: boolean
    /**
     * A tick box that widens the delete, unticked at first, with what ticking it adds. `required`:
     * nothing is deleted without it, so the danger button waits for the tick.
     */
    option?: { label: string; lines: string[]; required: boolean }
}

/** The person's answer to the question: delete, remove the one reference, or nothing. `include`: the tick box was ticked. */
export interface FileDeleteAnswer {
    action: 'delete' | 'unlink' | 'cancel'
    include: boolean
}

/** How many names a sentence lists before it counts the rest. */
const NAMED = 3

/** "Garden", "Garden and Watering", "Garden, Watering and Soil", "Garden, Watering and 3 other documents". */
export function namesSentence(names: readonly string[], noun: { one: string; many: string } = { one: 'document', many: 'documents' }): string {
    if (names.length <= NAMED) {
        if (names.length <= 1) return names.join('')
        return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    }
    const rest = names.length - (NAMED - 1)
    return `${names.slice(0, NAMED - 1).join(', ')} and ${rest} other ${rest === 1 ? noun.one : noun.many}`
}

/** What links to the file, by name: its documents, then its Quick Notes. `except` is the document the trash is in. */
export function linkingNames(plan: Pick<FileDeletePlan, 'documents' | 'quickNotes'>, except?: string): string[] {
    const documents = [...new Set(plan.documents.map((d) => d.concept))].filter((concept) => concept !== except)
    const notes = plan.quickNotes ?? 0
    return [...documents, ...(notes === 0 ? [] : [notes === 1 ? 'a quick note' : `${notes} quick notes`])]
}

/** How many documents and Quick Notes link to the file, `except` the document the trash is in. */
function linkCount(plan: Pick<FileDeletePlan, 'documents' | 'quickNotes'>, except?: string): number {
    return new Set(plan.documents.map((d) => d.concept).filter((concept) => concept !== except)).size + (plan.quickNotes ?? 0)
}

/** The warning for protected documents that went unchecked, or null. A link in one would be left showing the file as missing. */
export function uncheckedWarning(plan: Pick<FileDeletePlan, 'lockedProtected' | 'unreadProtected'>): string | null {
    // No Protected Document is read for a question a person asks, so every one is not checked.
    const unchecked = (plan.lockedProtected ?? 0) + (plan.unreadProtected ?? 0)
    if (unchecked === 0) return null
    if (unchecked === 1) return '1 protected document was not checked. A link to this file there will show the file as missing.'
    return `${unchecked} protected documents were not checked. A link to this file in one of those protected documents will show the file as missing.`
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** What a person loses with the file besides its bytes, as one sentence, or null. */
export function holdingLine(name: string, held: FileHoldings | undefined): string | null {
    // What the readers call them: an EBook's are highlights, a PDF's annotations.
    const notes = /\.epub$/i.test(name) ? 'highlights' : 'annotations'
    if (held?.annotated && held.favourite) return `Your ${notes} on ${name} and the Favourite that opens it are removed with the file.`
    if (held?.annotated) return `Your ${notes} on ${name} are removed with the file.`
    return held?.favourite ? `The Favourite that opens ${name} is removed with the file.` : null
}

export interface FileDeleteQuestionInput {
    /** The file's name, as the person knows it. */
    name: string
    plan: FileDeletePlan
    /** How long a deleted file can be restored, or that the delete cannot be undone, for one file. */
    keptSentence: string
    holdings?: FileHoldings
    /** The trash on a reference in this document: the question offers to remove that reference alone. */
    fromDocument?: string
}

/** The question for deleting one file. */
export function fileDeleteQuestion(input: FileDeleteQuestionInput): FileDeleteQuestion {
    const { name, plan, fromDocument } = input
    const unlink = fromDocument !== undefined
    const base = { title: `Delete ${name}?`, documents: [], warning: null, unlink }
    if (plan.blockedBy) {
        const lines = [blockedLine(name, plan.blockedBy)]
        if (unlink) lines.push('You can remove the reference from this document now.')
        return { ...base, lines, confirm: null }
    }
    const lines = [usageLine(plan, fromDocument), input.keptSentence]
    const held = holdingLine(name, input.holdings)
    if (held) lines.push(held)
    const listed = plan.usageKnown ? linkingDocuments(plan, fromDocument) : []
    return {
        ...base,
        lines,
        documents: listed.length > NAMED ? listed : [],
        warning: uncheckedWarning(plan),
        confirm: unlink ? 'Delete the file' : 'Delete',
    }
}

/** Why the delete cannot happen now. */
function blockedLine(name: string, block: FileDeleteBlock): string {
    if (block === 'offline') return `${name} cannot be deleted while this device is offline. Try again once it is back online.`
    return `${name} cannot be deleted yet. This graph is still being read, so EtherPK cannot yet tell which documents link to the file, and the delete cannot be undone. Try again in a moment.`
}

/** Where else the file is used, as the question's first line. */
function usageLine(plan: FileDeletePlan, fromDocument: string | undefined): string {
    const unlink = fromDocument !== undefined
    if (!plan.usageKnown) return 'Where this file is used is not known yet, because this graph is still being read. A link to it will show the file as missing.'
    const names = linkingNames(plan, fromDocument)
    if (names.length === 0) return unlink ? 'This is the only place the file is used.' : 'No document uses this file.'
    // One link: one document, or one Quick Note. "3 quick notes" is one name and several links.
    const one = names.length === 1 && linkCount(plan, fromDocument) === 1
    return capitalised(`${namesSentence(names)} ${unlink ? 'also ' : ''}${one ? 'links' : 'link'} to this file. ${one ? 'That link' : 'Those links'} will show the file as missing.`)
}

/** The documents that link to the file, each once, leaving out the one the trash is in. */
function linkingDocuments(plan: FileDeletePlan, except: string | undefined): string[] {
    return plan.documents.map((d) => d.concept).filter((concept, at, all) => concept !== except && all.indexOf(concept) === at)
}
