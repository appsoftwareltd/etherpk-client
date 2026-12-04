/**
 * The two decisions an App Block's widget makes that need no page to make them (ADR 0219, ADR 0220):
 * whether an app starts, and which lines of the block change when an import is pointed at a kept
 * copy. Kept apart from the widget so each can be tested as a table.
 */
import { type AppImport, type AppSource, importsNotKept, withImportAddress } from '../../app/app-block'
import { type FenceBodyEdit, replaceFenceLine } from '../../fence-body'

/** What stands where an App Block is drawn. */
export type AppStart =
    /** The block cannot run as written: `problem` says why, in words for the person. */
    | { kind: 'problem'; problem: string }
    /** An import names an address and the graph has no copy of it. */
    | { kind: 'keep'; imports: Extract<AppImport, { kind: 'remote' }>[] }
    /** The app waits for Run: it may have stopped the page, another member may have written it, or the Client cannot tell. */
    | { kind: 'ask'; reason: 'stalled' | 'shared' | 'unknown' }
    | { kind: 'start' }

/** What can be told from the block's text alone, before anything is asked of the graph: a problem, an import to keep, or nothing yet. */
export function appStartFromSource(source: AppSource): Extract<AppStart, { kind: 'problem' | 'keep' }> | null {
    if (source.importMapProblem !== null) return { kind: 'problem', problem: source.importMapProblem }
    const unsupported = source.imports.find((entry) => entry.kind === 'unsupported')
    if (unsupported) {
        return { kind: 'problem', problem: `This app imports "${unsupported.specifier}" from ${unsupported.address}, which is not a file kept in the graph. Use an https address, then keep a copy.` }
    }
    const notKept = importsNotKept(source)
    return notKept.length > 0 ? { kind: 'keep', imports: notKept } : null
}

/** What a device knows of an app whose text can run. */
export interface AppStanding {
    /** The fingerprint of the block's text, or null where the browser cannot make one. */
    fingerprint: string | null
    /** Whether the graph has other members: null when the Client cannot tell just now. */
    shared: boolean | null
    /** Whether the app was starting when a page last stopped. */
    stalled: boolean
    /** Whether Run was pressed for this text on this device. */
    approved: boolean
}

/**
 * Whether an app that can run starts by itself. An app that may have stopped a page waits whoever
 * wrote it. In a graph with other members, or where that cannot be told, an app waits until Run has
 * been pressed for its exact text.
 */
export function appStartFromStanding(standing: AppStanding): Extract<AppStart, { kind: 'ask' | 'start' }> {
    if (standing.fingerprint === null) return { kind: 'ask', reason: 'unknown' }
    if (standing.stalled) return { kind: 'ask', reason: 'stalled' }
    if (standing.shared !== false && !standing.approved) return { kind: 'ask', reason: standing.shared === null ? 'unknown' : 'shared' }
    return { kind: 'start' }
}

/**
 * The edits that point each import at its kept copy, one for each line of the block that changes,
 * or null when an import is no longer in the block as it was read. `body` is the block's lines as
 * the widget is told them, so an edit says what its line held and is refused if the line has changed.
 */
export function importAddressEdits(body: readonly string[], kept: readonly { entry: AppImport; reference: string }[]): FenceBodyEdit[] | null {
    let text = body.join('\n')
    for (const { entry, reference } of kept) {
        const next = withImportAddress(text, entry, reference)
        if (next === null) return null
        text = next
    }
    const after = text.split('\n')
    const edits: FenceBodyEdit[] = []
    after.forEach((line, n) => {
        if (line !== body[n]) edits.push(replaceFenceLine(n, body[n], line))
    })
    return edits
}
