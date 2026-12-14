/**
 * A read-only diff, drawn with `@codemirror/merge`: two editors side by side, or one with what was
 * removed shown over what took its place. Its colours are the Client's own state washes, in place of
 * the library's (ADR 0203).
 */
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { MergeView, unifiedMergeView } from '@codemirror/merge'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'

import { CODE_TOKEN_STYLES } from '#lib/document/view/augmentations/code-token-styles.js'

const theme = EditorView.theme({
    '&': { backgroundColor: 'transparent', color: 'var(--gk-text-default)', fontSize: '0.875rem' },
    '&.cm-focused': { outline: 'none' },
    '.cm-content': { fontFamily: 'var(--gk-mono, ui-monospace, SFMono-Regular, Menlo, monospace)', fontVariantLigatures: 'none' },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--gk-text-muted)', borderRight: '1px solid var(--gk-border-soft)' },
    '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': { backgroundColor: 'var(--gk-danger-surface)' },
    '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine, .cm-insertedLine': { backgroundColor: 'var(--gk-success-surface)' },
    '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': { background: 'var(--gk-danger-surface)' },
    '&.cm-merge-b .cm-changedText, .cm-inlineChangedLine .cm-changedText': { background: 'var(--gk-success-surface)' },
    '.cm-changeGutter': { width: '3px', paddingLeft: '1px' },
    '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': { background: 'var(--gk-text-danger)' },
    '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--gk-text-success)' },
    '.cm-collapsedLines': { background: 'var(--gk-surface-2)', color: 'var(--gk-text-muted)' },
})

export interface DiffOptions {
    before: string
    after: string
    /** The file's name: its language is found by it. */
    name: string
    unified: boolean
}

export function drawDiff(parent: HTMLElement, options: DiffOptions): { destroy(): void } {
    const language = new Compartment()
    const common = (label: string): Extension[] => [
        lineNumbers(),
        EditorView.lineWrapping,
        EditorState.readOnly.of(true),
        // Reached with the keyboard and read by a screen reader, and never typed in.
        EditorView.editable.of(false),
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label }),
        syntaxHighlighting(HighlightStyle.define(CODE_TOKEN_STYLES)),
        language.of([]),
        theme,
    ]
    const collapseUnchanged = { margin: 3, minSize: 6 }
    let views: EditorView[]
    let destroy: () => void
    if (options.unified) {
        const view = new EditorView({
            parent,
            doc: options.after,
            extensions: [...common('Changes'), unifiedMergeView({ original: options.before, mergeControls: false, collapseUnchanged })],
        })
        views = [view]
        destroy = () => view.destroy()
    } else {
        const merge = new MergeView({
            parent,
            a: { doc: options.before, extensions: common('Before') },
            b: { doc: options.after, extensions: common('After') },
            collapseUnchanged,
        })
        views = [merge.a, merge.b]
        destroy = () => merge.destroy()
    }
    let gone = false
    void LanguageDescription.matchFilename(languages, options.name)
        ?.load()
        .then(
            (support) => {
                if (!gone) for (const view of views) view.dispatch({ effects: language.reconfigure(support) })
            },
            // A file with no grammar is uncoloured.
            () => {},
        )
    return {
        destroy() {
            gone = true
            destroy()
        },
    }
}
