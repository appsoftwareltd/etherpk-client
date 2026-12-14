/**
 * The open folder's Git session for the Views: the core's state made reactive, with the marks the
 * File Explorer draws. One folder is open at a time, and its workspace publishes its session here,
 * as it publishes the folder itself (plain-session.svelte.ts).
 */
import { createReaderClient, type ReaderClient } from './reader/reader-client'
import { type GitSession, type GitSessionHost, type GitSessionState, NOTHING_READ, createGitSession } from './git-session-core'
import { connectBridge } from './bridge/connection'
import { probeHandle, readThroughHandle } from './bridge/folder-probe'
import { createBridgeMemory } from './bridge/bridge-memory'
import type { DiffTarget } from './diff-target'
import { type GitMarks, NO_MARKS, marksOf } from './model'

export { type DiffTarget, diffKey, diffTitle, readDiffKey } from './diff-target'

/** What a workspace gives the Git Views beside the session. */
export interface GitWorkspace {
    /** What the folder is kept under on this device. */
    id: string
    /** The folder's name, as the tree and the toolbar show it. */
    name: string
    session: GitSession
    /** Reactive. */
    readonly state: GitSessionState
    /** Reactive. */
    readonly marks: GitMarks
    /** How a changed file of the folder is listed, by its path there: its name, and where it is (labelIn). */
    labelOf(path: string): { title: string; detail: string }
    /** Open the file itself, where the folder holds it and EtherPK can show it. False when it cannot. */
    openFile(path: string): boolean
    openHistory(): void
    /** Show what changed in a file: between the index and the folder, the last commit and the index, or a commit and the one before. */
    openDiff(target: DiffTarget): void
    /** The file's text in the folder now, unsaved edits included, or null where there is none to show. */
    readWorking(path: string): Promise<string | null>
    /** Whether a file's text must not be shown: a [[Protected Document]] now, or in either of the texts read. */
    isProtected(path: string, texts: readonly (string | null)[]): Promise<boolean>
}

let published = $state.raw<GitWorkspace | null>(null)

export const gitWorkspace = {
    get current(): GitWorkspace | null {
        return published
    },
    set(next: GitWorkspace | null): void {
        published = next
    },
}

export interface OpenGitOptions extends Omit<GitWorkspace, 'id' | 'session' | 'state' | 'marks'> {
    handle: FileSystemDirectoryHandle
    host: Omit<GitSessionHost, 'probe' | 'readMark'>
}

/** Open the Git session of a folder and publish it. Returns what closes it. */
export function openGitWorkspace(options: OpenGitOptions): () => void {
    const { handle, host, ...views } = options
    const reader: ReaderClient = createReaderClient(handle)
    let state = $state.raw<GitSessionState>(NOTHING_READ)
    const marks = $derived(state.status === null ? NO_MARKS : marksOf(state.status))
    const session = createGitSession({
        host: { ...host, probe: () => probeHandle(handle), readMark: (path) => readThroughHandle(handle, path) },
        reader,
        memory: createBridgeMemory(typeof localStorage === 'undefined' ? undefined : localStorage),
        connect: connectBridge,
        onChange: (next) => (state = next),
    })
    const workspace: GitWorkspace = {
        ...views,
        id: host.id,
        session,
        get state() {
            return state
        },
        get marks() {
            return marks
        },
    }
    gitWorkspace.set(workspace)
    session.start()

    // A repository changes behind the page's back, so it is read again when the person comes back to it.
    const onFocus = () => {
        void session.refresh()
        void session.reconnect()
    }
    window.addEventListener('focus', onFocus)
    return () => {
        window.removeEventListener('focus', onFocus)
        session.dispose()
        reader.dispose()
        if (gitWorkspace.current === workspace) gitWorkspace.set(null)
    }
}
