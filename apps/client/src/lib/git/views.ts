/** The Git Views' identities, Commands and chords, for both workspaces (ADR 0201). */
import type { ViewRef, ViewRegistry } from '#lib/layout/index.js'

import CommitHistoryView from './ui/CommitHistoryView.svelte'
import GitDiffView from './ui/GitDiffView.svelte'
import GitView from './ui/GitView.svelte'
import { diffTitle, gitWorkspace } from './git-session.svelte'

export const GIT_VIEW: ViewRef = { kind: 'git', target: 'repository' }
export const COMMIT_HISTORY_VIEW: ViewRef = { kind: 'commit-history', target: 'repository' }
export const gitDiffView = (key: string): ViewRef => ({ kind: 'git-diff', target: key })

/** A View of the repository in the main region, which has no address of its own: the address stays where it was. */
export const isRepositoryView = (view: ViewRef): boolean => view.kind === COMMIT_HISTORY_VIEW.kind || view.kind === 'git-diff'

export const SHOW_GIT = 'git.show'
export const SHOW_COMMIT_HISTORY = 'git.history'

export const GIT_KEYBINDINGS = [
    { key: 'Alt+V', command: SHOW_GIT, label: 'Git', group: 'Sidebars' as const },
    { key: 'Alt+H', command: SHOW_COMMIT_HISTORY, label: 'Commit history', group: 'Go to' as const },
]

/** True once the folder is known not to be in a repository. Reactive. */
const noRepository = () => gitWorkspace.current?.state.phase === 'none'

export function registerGitViews(registry: ViewRegistry): void {
    registry.register({
        kind: GIT_VIEW.kind,
        component: GitView,
        naturalRegion: 'left-sidebar',
        title: () => 'Git',
        // Out of sight while another View shows, so its icon says whether there is anything in it.
        label: () => (noRepository() ? 'Git (no repository)' : 'Git'),
        icon: () => (noRepository() ? 'git-off' : 'git'),
    })
    registry.register({ kind: COMMIT_HISTORY_VIEW.kind, component: CommitHistoryView, naturalRegion: 'main', title: () => 'Commit history', icon: 'git-commit' })
    registry.register({ kind: 'git-diff', component: GitDiffView, naturalRegion: 'main', title: (view) => diffTitle(view.target) })
}
