/**
 * What the Graphs page does with a folder a person chose, given which button they pressed.
 *
 * The page has a button for each thing a folder can be opened as: **New / Open Folder Graph** and
 * **Open Plain Folder**. The button says what the person wants, so a folder that fits it opens with
 * nothing asked. A question is left for the cases where carrying on would write into a folder that
 * holds files, or would open the folder as something other than what was asked for. A folder that
 * came with no button pressed (dropped on the page, or handed over by the system) is asked about
 * as before.
 *
 * `examineChosenFolder` (choose-folder.ts) looks inside the folder and writes nothing. This turns
 * what it found, and the button, into the one thing to do next. It is pure, so every pair of
 * folder and button is a row of a table that a test reads.
 */
import type { ImportFormat } from '../import/types'
import type { FoundMirror } from '../storage/synced/mirror-marker'

import type { ChosenFolder } from './choose-folder'
import type { FolderChoice, FolderVerdict } from './classify-folder'
import type { PlainFolderRecord } from './plain-folder-registry'

/** The button pressed: what the person asked to open the folder as. Null when no button was. */
export type FolderIntent = 'graph' | 'plain' | null

type Asked = Extract<FolderVerdict, { kind: 'ask' }>

export type FolderRoute =
    /** It belongs to something else here: say why, and open nothing. */
    | { kind: 'refuse'; message: string }
    /** A Local Mirror's folder this device does not know: warn, and offer the import. */
    | { kind: 'mirror-warning'; mirror: FoundMirror & { relation: 'same' }; format: ImportFormat }
    /** Open the Plain Folder this device already lists. */
    | { kind: 'open-plain'; folder: PlainFolderRecord }
    /** Add the folder to this device's Plain Folders and open it. Nothing is written into it. */
    | { kind: 'add-plain' }
    /** Open it as a Folder Graph: the graph it holds, or a new one in an empty folder. */
    | { kind: 'open-graph' }
    /** No button said what was wanted: ask, with the folder's own suggestion selected. */
    | { kind: 'ask'; verdict: Asked }
    /**
     * A graph was asked for in a folder that holds files: say what EtherPK will add and ask first.
     * `choices` are what the question offers, the first one selected. `listed` is the Plain Folder
     * this device has the folder as, which creating a graph in it takes off that list.
     */
    | { kind: 'confirm-graph'; choices: FolderChoice[]; listed: PlainFolderRecord | null }
    /** A Plain Folder was asked for and the folder holds a graph: say so, and offer the graph. */
    | { kind: 'holds-graph' }

/** A graph in the folder, or an import of it: the import first where the folder is another tool's. */
function graphChoices(verdict: Asked): FolderChoice[] {
    const offered = verdict.choices.filter((choice) => choice !== 'plain')
    return verdict.preferred === 'import' ? ['import', ...offered.filter((choice) => choice !== 'import')] : offered
}

/** Where a graph asked for in this folder goes. */
function graphRoute(chosen: Exclude<ChosenFolder, { kind: 'refused' | 'mirror-copy' }>): FolderRoute {
    if (chosen.kind === 'folder-graph') return { kind: 'open-graph' }
    // A Plain Folder this device lists holds the person's files: creating a graph writes among them.
    if (chosen.kind === 'plain-folder') return { kind: 'confirm-graph', choices: ['graph', 'import'], listed: chosen.folder }
    // An empty folder has nothing to write among, so the graph is created at once.
    if (chosen.verdict.empty) return { kind: 'open-graph' }
    return { kind: 'confirm-graph', choices: graphChoices(chosen.verdict), listed: null }
}

/** Where a Plain Folder asked for in this folder goes. */
function plainRoute(chosen: Exclude<ChosenFolder, { kind: 'refused' | 'mirror-copy' }>): FolderRoute {
    if (chosen.kind === 'plain-folder') return { kind: 'open-plain', folder: chosen.folder }
    // A graph's folder is edited as its graph: its files are never opened a second way beside it.
    if (chosen.kind === 'folder-graph') return { kind: 'holds-graph' }
    return { kind: 'add-plain' }
}

/** What to do with `chosen`, for the button that was pressed. */
export function routeChosenFolder(chosen: ChosenFolder, intent: FolderIntent): FolderRoute {
    // Whatever was asked for, a folder that belongs to something else is not opened as it stands.
    if (chosen.kind === 'refused') return { kind: 'refuse', message: chosen.message }
    if (chosen.kind === 'mirror-copy') return { kind: 'mirror-warning', mirror: chosen.mirror, format: chosen.format }
    if (intent === 'graph') return graphRoute(chosen)
    if (intent === 'plain') return plainRoute(chosen)
    if (chosen.kind === 'plain-folder') return { kind: 'open-plain', folder: chosen.folder }
    if (chosen.kind === 'folder-graph') return { kind: 'open-graph' }
    return { kind: 'ask', verdict: chosen.verdict }
}
