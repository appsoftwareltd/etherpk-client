/**
 * What the [[Task Editor]] draws with and asks of the open graph, set as a graph opens
 * (`GraphWorkspace.svelte`) and cleared as it closes.
 *
 * The Task Editor is core (ADR 0229): a task is part of the document model, and everything a person
 * can edit about one works in the Tasks View without the Kanban Board. It still draws with the parts
 * an extension's dialogs draw with (the dialog frame, the embedded editors, the graph's assets and
 * the Date Picker), so it looks and behaves the same wherever it opens, and those parts are reached
 * through the interfaces the Extension API names for them.
 *
 * The editor is mounted by a Command, a View and a sidebar button, none of which is handed the
 * graph's services, so they are held here.
 */
import type { ExtensionAssets, ExtensionConcepts, ExtensionContext, ExtensionDialogs, ExtensionEmbeddedEditors, ExtensionLayout } from '@appsoftwareltd/etherpk-extension-api'

import { setConceptRules } from '#lib/document/concept-rules.js'

import { setTaskEditorAssets } from './task-editor-assets'
import { setTaskEditorClient } from './task-editor-client'
import { setTaskEditorDialogs } from './task-editor-dates'

/** The open graph's services the Task Editor uses. */
export interface TaskEditorHost {
    frame: ExtensionDialogs['frame']
    pickDate: ExtensionDialogs['pickDate']
    editors: ExtensionEmbeddedEditors
    assets: ExtensionAssets
    isDraft: ExtensionLayout['isDraft']
    concepts: ExtensionConcepts
    notify: ExtensionContext['notify']
    /** Whether a document is a Protected Document, locked or not. */
    isProtected(concept: string): boolean
}

let host: TaskEditorHost | null = null

/** Set as a graph opens; null as it closes, so an editor never reaches a graph that has gone. */
export function setTaskEditorHost(next: TaskEditorHost | null): void {
    host = next
    setTaskEditorClient(next && { frame: next.frame, editors: next.editors, isDraft: next.isDraft })
    setTaskEditorAssets(next?.assets ?? null)
    setTaskEditorDialogs(next && { pickDate: next.pickDate })
    setConceptRules(next?.concepts ?? null)
}

/** The open graph's services. Throws when no graph is open: nothing could draw the editor. */
export function taskEditorHost(): TaskEditorHost {
    if (!host) throw new Error('The Task Editor was opened with no graph open.')
    return host
}
