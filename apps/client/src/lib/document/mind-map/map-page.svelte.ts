/**
 * The page a [[Mind Map]] draws, as its View holds it: the store's document, the page's text as the
 * map last read it, and what is read from the text (the Nodes, the [[Mind Map Block]], the places,
 * the [[Pen Line]]s, the [[Connector]]s, the colours).
 *
 * Every change the map makes is written here, as one CodeMirror transaction through the embedded
 * editor on the page, the same editor a Node is typed in: the map, the Node's words and the page's
 * tab share one undo history, and another device's edit is read as it lands.
 */

import { ChangeSet, Text, Transaction } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import { getActiveDocumentStore } from '../active-store'
import type { EditorDocument, TextChange } from '../types'
import type DocumentView from '../view/DocumentView.svelte'
import { canRedo, canUndo, undoDepthOf } from '../view/editor-history'
import { leftStanding, type PageChange, replacement } from './held-lines'
import { mapBlockBroken, readMapBlock } from './map-block'
import { readInks } from './map-inks'
import { readLinks } from './map-links'
import { isMindMapText } from './map-picture'
import { extraMarkChanges, mapParts } from './map-records'
import { namedBullets, nodeFills, nodeIcons, nodePlaces, nodeStack } from './named-nodes'
import { changeSince } from './node-range'
import { nodeTree } from './node-tree'
import { strandedIdChanges } from './stranded-ids'

/** What the page needs of the View that draws it: the lines the View holds, kept on their Nodes through every change. */
export interface MapPageHost {
    /**
     * The page is about to be read as `next`, after `change` (null when its text is as it was): the
     * selected Node, the Node being typed in and every other line the View holds are followed through
     * the change to where they are in it (`held-lines.ts`).
     */
    follow(next: string, change: PageChange | null): void
    /** A change of the map's was written, and read. */
    written(): void
}

export class MapPage {
    private readonly doc: EditorDocument
    private readonly release: () => void
    /** The page's text, as the map last read it: from the editor once it is up, else from the store. */
    text = $state('')
    undoable = $state(false)
    redoable = $state(false)
    /** The embedded editor every change goes through, and the one a Node is typed in. */
    editor = $state<DocumentView>()
    /** The editor's text as the map last read it: the changes the editor has heard since are what the held lines are followed through. */
    private readDoc: Text | null = null
    /** A change of the map's own being written straight to the page, where no editor is up to tell of it. */
    private own: PageChange | null = null
    private ownWritten = false
    /** Whether a mark left by a merge is about to be taken away, and whether the View is closed. */
    private mending = false
    private closed = false
    /** The page's text before the map's last change. */
    beforeLastWrite: string | null = null
    /** How many steps the page's history held before the map's last change, or null where the change did not go through the editor. */
    depthBeforeLastWrite: number | null = null

    /**
     * Whether the page is a [[Protected Document]], asked each time its text changes: protection
     * comes and goes. A protected page is never drawn as a map (ADR 0238): its text is sealed.
     */
    readonly sealed = $derived.by(() => {
        void this.text
        return this.editor?.isProtected() ?? false
    })
    /** The page's lines. None of a protected page's, locked or open: nothing of it is drawn, and no key acts on a Node behind the notice. */
    readonly lines = $derived(this.sealed ? [] : this.text.split('\n'))
    /**
     * Whether the page's Mind Map Block has lost its closing line (`mapBlockBroken`). Its records then
     * read as bullets, so the map draws nothing and writes nothing until a person mends the block.
     */
    readonly broken = $derived(mapBlockBroken(this.lines))
    readonly tree = $derived(nodeTree(this.broken ? [] : this.lines))
    readonly block = $derived(readMapBlock(this.lines))
    readonly named = $derived(namedBullets(this.lines))
    /** Hand-set positions, by the line of the Node each names. */
    readonly placed = $derived(nodePlaces(this.block, this.named, this.lines))
    /** The Pen Lines to draw, and the ids of those whose Node is no longer on the page. */
    readonly ink = $derived(readInks(this.block, this.named))
    /** The Nodes a `stack` record puts in front of the rest or behind it, by line. */
    readonly stack = $derived(nodeStack(this.block, this.named, this.lines))
    /** The Connectors to draw, and the ids of those with a Node that is no longer on the page. */
    readonly link = $derived(readLinks(this.block, this.named))
    /** The colour of each Node that has one of its own, by line. */
    readonly fills = $derived(nodeFills(this.block, this.named, this.lines))
    /** The name of the icon of each Node that carries one, by line: as its record names it, whether or not this build can draw it. */
    readonly icons = $derived(nodeIcons(this.block, this.named, this.lines))
    /** Whether the page is a Mind Map by its mark, or holds a map's block or ids. */
    readonly marked = $derived(isMindMapText(this.text) || this.block !== null || this.named.size > 0)
    /** What the map holds beyond its outline. */
    readonly parts = $derived(mapParts(this.lines))
    /** How many lines of the map's block cannot be read. */
    readonly damaged = $derived(this.block?.damaged.length ?? 0)

    constructor(
        target: string,
        private readonly host: MapPageHost,
    ) {
        const store = getActiveDocumentStore()
        const retain = (store as { retainDocument?: (target: string) => () => void }).retainDocument?.(target)
        this.doc = store.open(target)
        this.text = this.doc.getText()
        const unsubscribe = this.doc.subscribe(() => this.read())
        this.release = () => {
            unsubscribe()
            retain?.()
        }
    }

    /** The View is closed: the page is let go of. */
    destroy(): void {
        this.closed = true
        this.release()
    }

    /** Whether the map draws nothing of the page and writes nothing to it: a protected page, or one whose block has lost its closing line. */
    get locked(): boolean {
        return this.sealed || this.broken
    }

    /** The embedded editor's own view, once it holds the page's text. */
    readonly editorView = (): EditorView | null => {
        const cm = this.editor?.editorView() ?? null
        return cm && !this.editor?.waitingForText() ? cm : null
    }

    /**
     * Read the page again: after a change of the map's, a key in a Node, an undo, or another device's
     * edit. The Nodes the View holds are known by their lines, so each is followed through the change
     * to the line it is on after (`held-lines.ts`), and the Node being typed in to the line its
     * editor is anchored on.
     */
    readonly read = (): void => {
        const cm = this.editorView()
        // A change being written to the page itself lands in parts: the page is read once it is whole.
        if (this.own && !this.ownWritten) return
        const next = cm ? cm.state.doc.toString() : this.doc.getText()
        const change = this.changeTo(cm, next)
        this.host.follow(next, change)
        this.readDoc = cm ? cm.state.doc : null
        this.text = next
        if (change) this.takeOutLeftStanding(change)
        this.mendMarks()
        this.undoable = cm ? canUndo(cm.state) : false
        this.redoable = cm ? canRedo(cm.state) : false
    }

    /**
     * Write the changes `make` works out from the page's lines as they are now, as one undo step. Through
     * the editor when it is up, so the step is in the page's history; until then, straight to the page.
     *
     * A written id that a merge left off the end of its line (`stranded-ids.ts`) is put right first, as
     * a change of its own, so `make` reads a page whose records name their Nodes: every change of the
     * map comes through here, so the first one a device makes after it holds such a line mends it. It
     * moves no line, so the lines `make` was asked about are still theirs.
     */
    readonly write = (make: (lines: string[]) => TextChange[]): void => {
        // A block with no closing line is not written to: a record would start a second block after it.
        // Nor is a protected page: the map draws none of it, so nothing a person does here is meant for it.
        if (this.sealed || mapBlockBroken(this.linesNow())) return
        this.apply(this.linesNow(), strandedIdChanges)
        this.apply(this.linesNow(), make)
    }

    /**
     * What changed since the page was last read, to follow the held lines through. The editor tells
     * it change by change. Where no editor did (it is not up yet, or it has heard more than it keeps),
     * the map's own change is the one it wrote, and any other is read off the two texts as one
     * replacement.
     */
    private changeTo(cm: EditorView | null, next: string): PageChange | null {
        const heard = cm && this.readDoc ? changeSince(cm.state, this.readDoc) : undefined
        if (heard !== undefined) return heard
        if (this.own) return this.own
        return next === this.text ? null : replacement(this.text, next)
    }

    /**
     * A mark a merge left on the page beside the first (`extraMarkChanges`) is taken away once the map
     * has read it: two devices that each wrote the page's first record while apart each marked it, and
     * the page reads as no Mind Map, or holds a mark as text, until one goes. Soon after the read, not
     * in it and not in a change of the map's own: the mark's lines stand above every Node, and what is
     * writing or being pressed holds Nodes by their lines. Every line the map holds is followed through
     * it like any change. Two devices that do so at once take the same lines.
     */
    private mendMarks(): void {
        if (this.mending || this.closed || extraMarkChanges(this.text.split('\n')).length === 0) return
        this.mending = true
        setTimeout(() => {
            this.mending = false
            if (this.closed || this.sealed || mapBlockBroken(this.linesNow())) return
            this.apply(this.linesNow(), extraMarkChanges, false)
        })
    }

    /**
     * Text another device's deletion left standing on a line it took (`leftStanding`) is taken out, so
     * the line that follows is a Node again. After the change that told of it: an editor takes no new
     * change while it is hearing one. Not a step of the page's history: there is nothing of the
     * person's to bring back by undoing it.
     */
    private takeOutLeftStanding(change: PageChange): void {
        const standing = leftStanding(change)
        if (standing.length === 0) return
        queueMicrotask(() => {
            const cm = this.editorView()
            // Only into the page as that change left it: a change since has moved the text.
            if (cm ? cm.state.doc !== change.after : this.doc.getText() !== change.after.toString()) return
            this.apply(this.linesNow(), () => standing.map(({ from, to }) => ({ from, to, insert: '' })), false)
        })
    }

    /** The page's lines as the editor has them, or as the page does until the editor is up. */
    private linesNow(): string[] {
        const cm = this.editorView()
        return (cm ? cm.state.doc.toString() : this.doc.getText()).split('\n')
    }

    /** The changes `make` works out from `now` written as one step. The View's held lines are followed through them as the page is read. */
    private apply(now: string[], make: (lines: string[]) => TextChange[], history = true): void {
        const cm = this.editorView()
        const changes = make(now)
        if (changes.length === 0) return
        this.beforeLastWrite = now.join('\n')
        this.depthBeforeLastWrite = cm ? undoDepthOf(cm.state) : null
        try {
            if (cm) cm.dispatch({ changes, userEvent: 'mindmap.edit', annotations: history ? [] : Transaction.addToHistory.of(false) })
            else {
                const before = Text.of(now)
                const set = ChangeSet.of(changes, before.length)
                this.own = { before, changes: set, after: set.apply(before) }
                this.applyToPage(changes)
                this.ownWritten = true
            }
            this.read()
        } finally {
            this.own = null
            this.ownWritten = false
        }
        this.host.written()
    }

    /** Changes in offsets of the text as it was, applied from the last, two at one offset in their own order. */
    private applyToPage(changes: TextChange[]): void {
        const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
        for (const { change } of ordered) this.doc.applyChange(change, 'editor')
    }
}
