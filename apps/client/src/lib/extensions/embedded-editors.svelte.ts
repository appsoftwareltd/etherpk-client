/**
 * `context.embeddedEditors` (Proposed, ADR 0225): the Client's document editor drawn into an
 * extension's element in its resizable box, by the component every `blocks` field of an
 * extension's form and Block Editor is drawn with (`BlocksField.svelte`), so the Kanban extension's
 * [[Task Editor]] and Flashcards' dialogs embed the editor one way. A draft is held in memory
 * (`held-document.ts`), as a form's is; a task's part is read from the task on its line
 * (`task-part-range.ts`), as the Task Editor has always shown it.
 *
 * The box is styled by the Client's own stylesheet, so it draws in the page: a compiled-in
 * extension's View, or a dialog frame. The rules, apart from Svelte, are in `embedded-editor.ts`.
 */
import { mount, unmount } from 'svelte'

import type { ExtensionEmbeddedEditors } from '@appsoftwareltd/etherpk-extension-api'

import { createHeldDocument } from '#lib/document/held-document.js'
import type { ShownPartNames } from '#lib/document/view/edit-refused.js'
import { TASK_PART_NAMES } from '#lib/document/view/task-part-range.js'

import BlocksField from './BlocksField.svelte'
import { type DrawEmbeddedEditor, type EmbeddedEditorProps, mountedEmbeddedEditor } from './embedded-editor'

/** How a refused edit's notice names the part: a task's by its heading's words, a draft's by its label. */
function partNames(props: EmbeddedEditorProps): ShownPartNames {
    if (props.source.kind === 'task') return TASK_PART_NAMES[props.source.part]
    return { field: props.label.charAt(0).toLowerCase() + props.label.slice(1), line: 'line', above: 'the line above it' }
}

const drawEmbeddedEditor: DrawEmbeddedEditor = (element, props) => {
    const { source } = props
    const draft = source.kind === 'draft' ? createHeldDocument(`embedded-${props.heightKey}`, source.text) : undefined
    const detachDraft = draft?.subscribe((text) => props.ondraftchange(text)) ?? (() => {})
    let hidden = $state(props.hidden)
    const field = mount(BlocksField, {
        target: element,
        props: {
            heightKey: props.heightKey,
            label: props.label,
            minRem: props.minRem,
            get hidden() {
                return hidden
            },
            testId: props.testId,
            source: draft,
            live: source.kind === 'task' ? { document: source.document, line: source.line, part: source.part } : undefined,
            names: partNames(props),
            panelId: props.panelId,
            visibility: props.visibility,
            oninput: props.oninput,
            onopenintab: props.onopendocument,
        },
    })
    return {
        hide(next) {
            hidden = next
        },
        focus: () => field.focusShown(),
        text: () => field.shownText(),
        shownLine: () => field.shownLine(),
        addFile: () => field.addFile(),
        remove() {
            detachDraft()
            void unmount(field)
        },
    }
}

export function extensionEmbeddedEditors(): ExtensionEmbeddedEditors {
    return { mount: (element, options) => mountedEmbeddedEditor(drawEmbeddedEditor, element, options) }
}
