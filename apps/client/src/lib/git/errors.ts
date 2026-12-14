/** The words for what the Git Bridge refused or Git could not do: what happened, why, and what to do next. */
import type { GitErrorCode, GitBridgeError, GitOp, GitOperation } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { BridgeGone, GitBridgeFailure } from './bridge/connection'
import { ReaderError, type ReaderRefusal } from './source'

/** Shown where the folder is connected as well as for an operation, so it is worded once. */
export const FOLDER_NOT_SERVED = 'The Git Bridge is running, but not for this folder. Start the Git Bridge again with this folder added.'
/** Shown by the Git view and the Commit history as well as for an operation. */
export const NOT_A_REPOSITORY = 'This folder is not a Git repository. Run git init in the folder to create a repository.'
/** The browser found no repository, and the folder can be inside one. */
export const CONNECT_TO_SEE = 'If the folder is inside a repository, connect the Git Bridge to see what changed.'
/** Where the Git Bridge had the folder's repository, and the browser cannot read it. */
export const OUT_OF_REACH = 'The browser cannot read a repository from this folder. Connect the Git Bridge to see what changed.'
export const HISTORY_OUT_OF_REACH = "EtherPK cannot read this repository's history from the folder. Connect the Git Bridge in the Git view to see the history."
export const CHANGES_OUT_OF_REACH = 'EtherPK cannot read this repository from the folder. Connect the Git Bridge in the Git view to see what changed.'
/** Asked for with no Git Bridge: it stopped under a dialog. */
export const BRIDGE_NOT_CONNECTED = 'EtherPK is no longer connected to the Git Bridge. Connect the Git Bridge, then try again.'
/** Shown before a commit is tried as well as when Git refuses one. */
export const NOTHING_STAGED = 'Nothing is staged. Stage the changes you want in this commit.'

/** The steps out of a stopped operation, under what stopped it. */
export const CONFLICT_STEPS = 'Fix and stage the files marked with !, then press Continue.'

/** How to have what a limited folder leaves out, at the end of a sentence (ADR 0241). */
const WITH_WHOLE = 'start the Git Bridge with --whole-repository for this folder'
/** In place of the branch button, Pull and Sync in a limited folder. */
export const LIMITED_BRANCHES = `To switch branch or pull, ${WITH_WHOLE}.`
/** Under a stopped operation in a limited folder, in place of the steps out of it. */
export const limitedOperation = (name: string) => `You can fix and stage files in this folder. Finish the ${name} from a terminal, or ${WITH_WHOLE}.`

/** What EtherPK starts none of: Git's own commands finish it, and EtherPK has no button for them. */
const inTerminal = (what: string, command: string) => `Finish ${what} in a terminal with git ${command} --continue, or stop with git ${command} --abort.`

/** The browser's own reading. */
export const READ_ONLY = 'Read only. EtherPK is reading this repository from the folder, so the changes shown can differ from what Git reports.'
/** After it, where the device can run the Git Bridge. */
export const CONNECT_TO_WRITE = 'Connect the Git Bridge to commit, switch branch, pull and push.'
/** The Git Bridge ran, stopped, and the browser reads the repository without it. */
export const STOPPED_READ_ONLY = 'The Git Bridge stopped, and this repository is read only. Start the Git Bridge again to commit, switch branch, pull and push.'
/** The same where the browser cannot read it. */
export const STOPPED_OUT_OF_REACH = 'The Git Bridge stopped, and the browser cannot read a repository from this folder. Start the Git Bridge again to see what changed.'
/** Where the device cannot run the Git Bridge. */
export const DESKTOP_ONLY = 'The Git Bridge runs on a desktop. On this device the repository is read only.'

const OPERATION_NAMES: Record<GitOperation['kind'], string> = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert', am: 'Applying patches' }
export const operationName = (kind: GitOperation['kind']) => OPERATION_NAMES[kind].toLowerCase()

/** Whether EtherPK has the buttons that finish it: for what a pull can start, and not in a limited folder. */
export const canFinish = (operation: GitOperation, limited: boolean) => (operation.kind === 'merge' || operation.kind === 'rebase') && !limited

/** What Git stopped part way, and the way out of it. */
export function operationWords(operation: GitOperation, limited: boolean): string {
    const step = operation.step !== null && operation.total !== null ? `, ${operation.step} of ${operation.total}` : ''
    if (operation.kind === 'am') return `${OPERATION_NAMES.am} stopped${step}. ${inTerminal('applying the patches', 'am')}`
    if (operation.kind === 'cherry-pick' || operation.kind === 'revert') return `${OPERATION_NAMES[operation.kind]} in progress. ${inTerminal(`the ${operation.kind}`, operation.kind)}`
    return `${OPERATION_NAMES[operation.kind]} in progress${step}. ${limited ? limitedOperation(operationName(operation.kind)) : CONFLICT_STEPS}`
}

/** Why the browser's reader shows nothing. */
export const READER_WORDS: Record<ReaderRefusal, string> = {
    none: OUT_OF_REACH,
    worktree: 'This folder is a Git worktree. The repository is kept outside the folder, where the browser cannot read files. Connect the Git Bridge to see what changed.',
    unsupported: 'This repository is kept in a form EtherPK does not read. Connect the Git Bridge to see what changed.',
    'too-large': 'This repository is too large for EtherPK to read from the folder. Connect the Git Bridge to see what changed.',
    unreadable: 'EtherPK could not read this repository. Connect the Git Bridge to see what changed.',
}

/** What the person asked for, as the start of a sentence. */
const DOING: Partial<Record<GitOp, string>> = {
    stage: 'The changes were not staged',
    unstage: 'The changes were not unstaged',
    discard: 'The changes were not discarded',
    commit: 'The commit was not created',
    amend: 'The commit was not changed',
    switch: 'The branch was not switched',
    'create-branch': 'The branch was not created',
    fetch: 'Nothing was fetched',
    pull: 'Nothing was pulled',
    push: 'Nothing was pushed',
    continue: 'The operation was not continued',
    abort: 'The operation was not aborted',
    log: 'The history could not be read',
    'commit-details': 'The commit could not be read',
    blob: 'The changes could not be read',
    branches: 'The branches could not be read',
}

/** For the rest of a long list, when the Git Bridge did a part of it. */
const REST: Partial<Record<GitOp, { done: string; doing: string }>> = {
    stage: { done: 'staged', doing: 'The others were not staged' },
    unstage: { done: 'unstaged', doing: 'The others were not unstaged' },
    discard: { done: 'discarded', doing: 'The others were not discarded' },
}

const hookNames = (names: readonly string[]) => (names.length === 1 ? `a ${names[0]} hook` : `hooks (${names.join(', ')})`)

/** Git's own words, kept short: the first lines that are not advice. */
export function gitWords(detail: string): string {
    const lines = detail
        .split('\n')
        .map((line) => line.replace(/^(fatal|error|remote): /, '').trim())
        .filter((line) => line !== '' && !line.startsWith('hint:'))
    return lines.slice(0, 3).join(' ').slice(0, 400)
}

/** What was refused, with the start of a sentence that says what did not happen. */
interface Refused {
    op: GitOp
    error: GitBridgeError
    doing: string
}

const overwritten = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.length || 'some'} files`)

function conflictWords({ op }: Refused): string {
    if (op === 'continue') return `Files are still in conflict. ${CONFLICT_STEPS}`
    return `Git stopped because the same lines changed on both sides. ${CONFLICT_STEPS}`
}

function stagedOutside({ op, error }: Refused): string {
    const one = error.count === 1
    const done = op === 'amend' ? 'the commit was not changed' : 'the commit was not created'
    return `${one ? '1 file' : `${error.count} files`} outside this folder ${one ? 'is' : 'are'} staged, so ${done}. Unstage ${one ? 'the file' : 'those files'} or ${op === 'amend' ? 'amend the commit' : 'commit'} from a terminal.`
}

function pushElsewhere({ error }: Refused): string {
    const [branch, followed] = error.names
    if (!branch || !followed) return 'This branch follows a branch of another name, so nothing was pushed. Choose the branch to push to in a terminal with git push.'
    return `The branch ${branch} follows ${followed}, so nothing was pushed. To push to a branch named ${branch}, run git push -u origin ${branch} in a terminal. To choose another branch to follow, use git branch --set-upstream-to.`
}

function ownWords({ error, doing }: Refused): string {
    const words = gitWords(error.detail)
    return words === '' ? `${doing}. Try again from a terminal to see why.` : `${doing}. Git said: ${words}`
}

const WORDS: Record<GitErrorCode, (refused: Refused) => string> = {
    'hooks-off': ({ error, doing }) => `This repository has ${hookNames(error.names)}, and hooks are off for this folder. ${doing}. Start the Git Bridge with hooks allowed for this folder, or use a terminal.`,
    'not-approved': () => "This repository's Git settings or hooks changed since you allowed the folder. To allow the change, type approve and the number of the change in the terminal where the Git Bridge is running.",
    withdrawn: () => "This repository's Git settings or hooks changed while EtherPK was using Git, so the Git Bridge stopped working in this folder. Check the folder's Git settings and hooks, then start the Git Bridge again.",
    'nothing-staged': () => NOTHING_STAGED,
    limited: ({ doing }) => `${doing}. EtherPK is limited to this folder. To use the whole repository, ${WITH_WHOLE}.`,
    'staged-outside': stagedOutside,
    'amend-outside': () => 'The last commit changed files outside this folder, so the commit was not changed. Amend the commit from a terminal.',
    'operation-limited': ({ doing }) => `${doing}, because a merge or a rebase is not finished. Finish the merge or the rebase from a terminal, or ${WITH_WHOLE}.`,
    'sign-in-needed': ({ doing }) => `Git could not sign in to the remote. ${doing}. Use a terminal once to sign in, then try again.`,
    'push-refused': () => 'The push was refused because the remote has commits you do not have. Pull first, then push.',
    'transport-refused': ({ doing }) => `${doing}, because the remote's address is one the Git Bridge does not use. The Git Bridge uses https and ssh addresses.`,
    'push-elsewhere': pushElsewhere,
    'push-off': () => 'Git is set to push no branch by itself (push.default is nothing), so nothing was pushed. Change push.default in Git, or push from a terminal.',
    'no-upstream': () => 'This branch does not follow a branch of a remote. Push this branch first.',
    'no-remote': () => 'This repository has no remote. Add a remote from a terminal with git remote add.',
    'would-overwrite': ({ error, doing }) => `${doing}, because your changes to ${overwritten(error.names)} would be overwritten. Commit or discard those changes first.`,
    'branch-exists': () => 'A branch of that name already exists. Choose another name, or switch to that branch.',
    conflicts: conflictWords,
    'in-progress': ({ doing }) => `${doing}, because a merge or a rebase is not finished. Finish the merge or the rebase first.`,
    'started-elsewhere': () => 'EtherPK continues only a merge, or a rebase that EtherPK started and nothing else changed. Finish the operation in a terminal.',
    diverged: () => 'Your branch and the remote both have new commits, and Git is not set to merge or rebase. Set pull.rebase in Git, or pull from a terminal.',
    'identity-needed': () => 'Git does not know who you are. Set user.name and user.email in Git, then try again.',
    lock: () => 'Another program is using this repository. Try again when that program has finished.',
    busy: () => 'The Git Bridge is busy. Try again in a moment.',
    timeout: ({ doing }) => `${doing}, because Git took too long. Try again from a terminal.`,
    'git-missing': () => 'The Git Bridge could not find Git on this device. Install Git, then start the Git Bridge again.',
    'unknown-folder': () => FOLDER_NOT_SERVED,
    'no-repository': () => NOT_A_REPOSITORY,
    'other-repository': () => "This folder's .git names files kept in another place, so the Git Bridge does not use this repository. Use a terminal for this folder.",
    'nested-repository': ({ error, doing }) => `${doing}, because ${error.names[0] ?? 'a folder here'} is a repository of its own, with settings EtherPK does not check. Use a terminal.`,
    'folder-missing': () => 'The Git Bridge could not open this folder. Check that the folder is still there, then start the Git Bridge again.',
    'bad-request': ownWords,
    failed: ownWords,
}

export function describeGitError(op: GitOp, error: GitBridgeError, doing = DOING[op] ?? 'The repository could not be read'): string {
    return WORDS[error.code]({ op, error, doing })
}

/** Before why the rest was not done, how much of a long list was. */
export function partDone(op: GitOp, done: number, total: number): { done: string; doing: string | undefined } {
    const rest = REST[op]
    return rest === undefined ? { done: '', doing: undefined } : { done: `${done.toLocaleString('en')} of ${total.toLocaleString('en')} paths were ${rest.done}. `, doing: rest.doing }
}

/** Nothing was sent: the line closed while unsaved edits were being saved. */
export const notSent = (op: GitOp) => `${DOING[op]}, because EtherPK is no longer connected to the Git Bridge. Connect the Git Bridge, then try again.`
export const notSaved = (op: GitOp) => `${DOING[op]}, because your edits could not be saved. Check that EtherPK can write to the folder, then try again.`

export const ANOTHER_RUNS = 'Another Git operation is running. Try again when that operation has finished.'
/** The Git Bridge went between a request and its answer. */
export const BRIDGE_STOPPED = 'The Git Bridge stopped before it answered. Start the Git Bridge again, then check what was done.'
/** The same, when it is the person who pressed Disconnect. */
export const DISCONNECTED_DURING = 'EtherPK disconnected before the Git Bridge answered. The Git Bridge can still finish the operation, so check the changes and the commit history before you try again.'

/** What a read or an operation failed with, in words. What the words leave out goes to the console. */
export function describeFailure(op: GitOp, error: unknown, doing?: string): string {
    if (error instanceof GitBridgeFailure) return describeGitError(op, error.error, doing)
    if (error instanceof BridgeGone) return error.disconnected ? DISCONNECTED_DURING : BRIDGE_STOPPED
    if (error instanceof ReaderError) return READER_WORDS[error.reason]
    console.error(`[git] ${op} failed`, error)
    return `${doing ?? DOING[op] ?? 'The repository could not be read'}. Reload EtherPK, then check what was done.`
}
