/**
 * The [[Node]] selected on a [[Mind Map]] and the Node being typed in: the selection, known by its
 * line and followed through every change of the page; the editor put on a Node and taken off it,
 * at the zoom the map has; a new Node made to be typed in, and taken away again when it is left
 * empty; a Node deleted, with the notice that offers Undo; and
 * the selected Node's own changes (its colour, its place, a picture's width).
 *
 * The Node being typed in is the page's one embedded editor, anchored on the Node's line
 * (`node-range.ts`), so every key in it is a step of the page's own history.
 */

import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { tick } from 'svelte'

import { bulletContent, contentStart, taskDone } from '../outliner'
import { frontmatterLineOffset } from '../reveal'
import { redoCommand, undoCommand, undoDepthOf } from '../view/editor-history'
import { anchorLine } from '../view/line-anchor'
import { nodeLineGone } from './node-range'
import { PICKER_HEIGHT } from './icons/node-icons'
import { NEW_NODE } from './layout'
import type { MapCanvas } from './map-canvas.svelte'
import { bodyMediaWidth } from './body-width'
import { bodyMedia, bodyText, deleteNode, deleteNodes, firstNode, newNodeUnder, pictureWidth, toggleTask } from './map-edits'
import type { MapFolds } from './map-folds.svelte'
import type { MapPage } from './map-page.svelte'
import { addPlacedNode, fillNodes, iconNodes, resetPlace } from './map-records'
import type { MapNode } from './node-tree'
import type { MapTool } from './pen-tools.svelte'
import { WRITTEN_ID, withoutWrittenId } from './written-id'

/**
 * The most steps of the page's history that a Node left empty is taken back through: its making, a
 * colour or two given to it, words typed and taken out again.
 */
const MAKING_STEPS = 8

/** What the selection and the editing need of the View they are in. */
export interface NodeEditingHost {
    /** The keyboard goes to the map. */
    focusMap(): void
    /** Whether the map can keep a colour for the Node on `line`. With `say`, the map says why not. */
    nameable(line: number, say?: boolean): boolean
    setTool(tool: MapTool): void
    /** The map says what happened, at the canvas's foot. */
    say(words: string): void
}

/** What the selection and the editing use of the page: its text and Nodes, its one editor, and its writes. */
export type NodeEditingPage = Pick<MapPage, 'text' | 'lines' | 'tree' | 'icons' | 'locked' | 'beforeLastWrite' | 'depthBeforeLastWrite' | 'editor' | 'editorView' | 'read' | 'write'>
/** What they use of the canvas: where the Nodes are, the camera, and the size the editor reports. */
export type NodeEditingCanvas = Pick<MapCanvas, 'boxes' | 'height' | 'compact' | 'editorSize' | 'revealTyped' | 'newNodeSpot' | 'clearBelow' | 'fromScreen' | 'toScreen'>

/** What the map says when an action needs a Node that will stay, and the Node typed in was just made and holds nothing yet. It is said only while that is so. */
export const NEW_NODE_NEEDS_SOMETHING = 'Give the new node words, a picture or an icon first.'

export class NodeEditing {
    private pickedLine = $state<number | null>(null)
    /** The line of the Node last picked. Another Node picked closes the colours and the icons: they were opened for the Node before. */
    get picked(): number | null {
        return this.pickedLine
    }
    set picked(line: number | null) {
        if (line !== this.pickedLine) {
            this.colouringOn = null
            this.pickingIconOn = null
        }
        this.pickedLine = line
    }
    /**
     * The selected Node's line: the one picked while it is still a Node, so an undo or another device's
     * edit that takes the line away selects nothing, rather than whatever is on that line now or no line.
     */
    readonly selected = $derived.by(() => (this.picked !== null && this.page.tree.byLine.has(this.picked) ? this.picked : null))
    readonly selectedNode = $derived.by(() => (this.selected !== null ? (this.page.tree.byLine.get(this.selected) ?? null) : null))
    /** The line of the Node being typed in, with the editor drawn over it. */
    editing = $state<number | null>(null)
    /**
     * The line of a Node the map has just made to be typed in. Left with no words, no file, no icon
     * and no Node under it, it is taken away again: a person who pressed Enter or a plus and then
     * Escape asked for no Node. A colour alone does not keep it: a coloured box of nothing is no Node.
     */
    private fresh: number | null = null
    /**
     * What taking the Node on `fresh` back by undoing needs: the page's text before the change that
     * made it, and how many steps the page's history held then. Every step above that depth is the
     * new Node's own (its making, a colour or an icon given to it, words typed in it), so undoing down
     * to it takes nothing else with it. Null once the map has written anything that is not that
     * Node's own (a task ticked on another Node, a file landing, a Connector made): undoing would take
     * that too, so the Node is then deleted as a step.
     */
    private freshMaking: { text: string; depth: number } | null = null
    /** Whether the change being written is the Node on `fresh`'s own: its colour or its icon. */
    private writingFresh = false
    /** The line of the Node that the Node on `fresh` was made from, which takes the selection back when the new one goes. */
    private freshFrom: number | null = null
    /** How many Nodes the last deletion took, while it is still the last change: the map says so, with Undo beside it. */
    deleted = $state<number | null>(null)
    /** Whether the change being written is that deletion. */
    private deleting = false
    /** The line of the Node whose bar shows the colours to choose from, or null. A Node selected after it shows its actions. */
    colouringOn = $state<number | null>(null)
    /** The line of the Node the icons are open for, to choose one from, or null. A Node selected after it closes them. */
    pickingIconOn = $state<number | null>(null)

    /** Whether the Node being typed in has no words yet over a picture or a file: its first row is then empty, and says what it is for. */
    readonly wordless = $derived.by(() => {
        const node = this.editing === null ? undefined : this.page.tree.byLine.get(this.editing)
        return node !== undefined && this.titleOf(node) === '' && taskDone(this.page.lines[node.line]) === undefined && node.body.some((line) => this.page.lines[line].trim() !== '')
    })
    /** Whether the Node being typed in ends in a picture or a player: its editor then keeps the room under it that the Node has. */
    readonly endsInMedia = $derived.by(() => {
        const node = this.editing === null ? undefined : this.page.tree.byLine.get(this.editing)
        return node !== undefined && bodyMedia(this.page.lines, node.body).last
    })

    /** Whether the Node being typed in has lines under its words: an icon Node stands them a gap below its caption. */
    readonly hasBody = $derived.by(() => {
        const node = this.editing === null ? undefined : this.page.tree.byLine.get(this.editing)
        return node !== undefined && node.body.length > 0
    })

    /**
     * The width the body of the Node being typed in is drawn at for its pictures and players, or null
     * for a body of words alone: the lines under the editor's first wrap in it, as the Node's body does at rest.
     */
    readonly bodyWidth = $derived.by(() => {
        const node = this.editing === null ? undefined : this.page.tree.byLine.get(this.editing)
        return node === undefined || node.body.length === 0 ? null : bodyMediaWidth(bodyText(this.page.lines, node.body).split('\n'))
    })

    constructor(
        private readonly host: NodeEditingHost,
        private readonly page: NodeEditingPage,
        private readonly canvas: NodeEditingCanvas,
        private readonly folds: Pick<MapFolds, 'folded' | 'toggle'>,
    ) {}

    // ── The lines held, through a change of the page ────────────────────────────────────────

    /** The Node on `line` is the one just made, by the change just written, from the Node on `from` when it was made from one. */
    readonly madeNode = (line: number, from: number | null = null): void => {
        this.fresh = line
        this.freshFrom = from
        const [text, depth] = [this.page.beforeLastWrite, this.page.depthBeforeLastWrite]
        this.freshMaking = text === null || depth === null ? null : { text, depth }
    }

    /** `write` run as a change of the Node on `line`'s own: one of the Node just made keeps its making to take back. */
    private writeOn(line: number, write: () => void): void {
        this.writingFresh = line === this.fresh
        try {
            write()
        } finally {
            this.writingFresh = false
        }
    }

    /**
     * The selected Node, a Node just made and the Node whose colours or icons are open, taken through
     * a change of the page: each to the line `after` gives for its line. A line that is gone is let
     * go: its number is another Node's now.
     */
    followThrough(after: (line: number | null) => number | null): void {
        // The colours and the icons stay open for their Node while lines are written above it: the same Node on another
        // line is no other Node picked.
        const [picking, colouring] = [after(this.pickingIconOn), after(this.colouringOn)]
        this.pickedLine = after(this.pickedLine)
        this.fresh = after(this.fresh)
        this.freshFrom = after(this.freshFrom)
        this.pickingIconOn = this.pickedLine === null ? null : picking
        this.colouringOn = this.pickedLine === null ? null : colouring
    }

    /**
     * The Node being typed in, followed to the line its editor is anchored on in `next`, the page's
     * text as it is now. A Node whose line a change from elsewhere took out of the page is left
     * instead ({@link leaveGoneNode}): the anchor stands on the line after it by then.
     */
    followEditor(next: string): void {
        if (this.editing === null) return
        const cm = this.page.editorView()
        if (cm && nodeLineGone(cm.state)) return this.leaveGoneNode(cm)
        const anchored = this.page.editor?.shownLine() ?? null
        if (anchored) this.editing = anchored.line + frontmatterLineOffset(next)
    }

    /**
     * The Node being typed in was deleted on another device, or in the page's own tab. The editor
     * lets go and the keyboard goes back to the map, with nothing selected: the line the Node was on
     * is another Node's now, and a key typed next must not land there. Nothing is written, and the map
     * says what happened, since the words typed went with the Node.
     */
    private leaveGoneNode(cm: EditorView): void {
        this.editing = null
        this.picked = null
        this.fresh = null
        this.canvas.editorSize = null
        this.keepOwnCaret()
        // After the change that told of it: an editor takes no new change while it is hearing one.
        queueMicrotask(() => {
            if (this.editing === null && this.page.editorView() === cm) cm.dispatch({ effects: anchorLine.of(null) })
        })
        this.host.focusMap()
        this.host.say('The node you were typing in was deleted on another device or in another tab. Undo there brings it back.')
    }

    /**
     * A change of the map's was written. A deletion the notice offers to undo is the last change only
     * until the next one. And a Node just made keeps its making to take back only while every change
     * since is its own: this one, where it is not, would be undone with it.
     */
    written(): void {
        if (!this.deleting) this.deleted = null
        if (!this.writingFresh) this.freshMaking = null
    }

    readonly undo = (redo = false): void => {
        const cm = this.page.editorView()
        if (!cm) return
        // An undo can reach any line of the page, which the editor allows only while no Node is edited.
        // A Node just made and still empty is not deleted first: the undo itself takes back its making.
        this.fresh = null
        this.deleted = null
        this.endEditing(false)
        ;(redo ? redoCommand : undoCommand)(cm)
        this.page.read()
    }

    // ── Editing ─────────────────────────────────────────────────────────────────────────────

    readonly titleOf = (node: MapNode): string => {
        return bulletContent(withoutWrittenId(this.page.lines[node.line])).trim()
    }

    /**
     * Put the editor on the Node on `line` and the keyboard in it. The caret goes to the end of its
     * words, to the point `at` on screen when a press started the edit, or `replace` is typed over
     * the words.
     *
     * The zoom is the person's and typing never changes it: a map that zoomed itself for typing moved
     * under the person, who has the zoom buttons for a closer look. The map moves only to bring the
     * Node into view, when some of it is outside the View (`MapCanvas.revealTyped`).
     *
     * The press is kept as a point of the map. The map may move under it before the caret is put
     * (the Node is brought into view), and the caret goes where the press was on the Node, not where
     * it was on the screen.
     */
    readonly startEditing = async (line: number, replace?: string, at?: { x: number; y: number }): Promise<void> => {
        const canvas = this.canvas
        if (!this.page.tree.byLine.has(line) || !this.page.editor) return
        const pressed = at ? canvas.fromScreen(at) : null
        // What is typed from here is the last change: the notice of a deletion would undo the typing, not the deletion.
        this.deleted = null
        this.picked = line
        canvas.editorSize = null
        this.editing = line
        canvas.revealTyped(line)
        this.page.editor.showLine(line - frontmatterLineOffset(this.page.text))
        await tick()
        this.page.editor.editShownLine()
        const cm = this.page.editorView()
        if (!cm) return
        if (replace !== undefined) this.typeOver(cm, line, replace)
        else if (pressed) this.caretAt(cm, pressed)
    }

    /** `replace` typed over the words of the Node on `line`, leaving a written id where it is. */
    private typeOver(cm: EditorView, line: number, replace: string): void {
        const at = cm.state.doc.line(line + 1)
        const id = WRITTEN_ID.exec(at.text)
        const from = at.from + contentStart(at.text)
        // Up to the id, or nothing where the Node has no words and its id follows its bullet's own space.
        const to = id ? Math.max(from, at.from + id.index) : at.to
        cm.dispatch({ selection: EditorSelection.range(from, to) })
        cm.dispatch(cm.state.update(cm.state.replaceSelection(replace), { userEvent: 'input.type' }))
        this.page.read()
    }

    /**
     * The press that started an edit still waits to place the caret. A press or a key in the editor
     * before then is the person's own next move, and takes the caret's place from it: without this, a
     * second press that landed before the first was placed had its caret moved back by the first.
     */
    private caretWaiting: { cancelled: boolean } | null = null
    readonly keepOwnCaret = (): void => {
        if (this.caretWaiting) this.caretWaiting.cancelled = true
        this.caretWaiting = null
    }

    /**
     * A press in the room round the words of the Node being typed in: its box's own padding, where
     * the editor draws nothing. The keyboard stays in the words, with the caret at the letter nearest
     * the press, as a press beside a line of the page puts it. Left to the browser, the press took the
     * keyboard to the map, and the next letters typed went nowhere.
     */
    readonly pressInRoom = (at: { x: number; y: number }): void => {
        const cm = this.page.editorView()
        if (!cm || this.editing === null) return
        this.keepOwnCaret()
        cm.focus()
        cm.dispatch({ selection: EditorSelection.cursor(cm.posAtCoords(at, false)) })
    }

    /** The caret under the map point `on`, once the editor has drawn the Node's line: wherever on screen that point is by then. */
    private caretAt(cm: EditorView, on: readonly [number, number]): void {
        const waiting = { cancelled: false }
        this.caretWaiting = waiting
        requestAnimationFrame(() => {
            if (this.caretWaiting === waiting) this.caretWaiting = null
            if (waiting.cancelled || this.editing === null || this.page.editorView() !== cm) return
            cm.dispatch({ selection: EditorSelection.cursor(cm.posAtCoords(this.canvas.toScreen(on[0], on[1]), false)) })
        })
    }

    /**
     * Leave the Node: the editor lets go of it and holds the whole page again. A Node just made and
     * left empty is taken away.
     */
    readonly endEditing = (focusMap = true): void => {
        if (this.editing === null) return
        const left = this.editing
        this.editing = null
        this.canvas.editorSize = null
        this.page.editorView()?.dispatch({ effects: anchorLine.of(null) })
        if (focusMap) this.host.focusMap()
        if (left === this.fresh) this.dropIfEmpty(left)
        this.fresh = null
        this.freshMaking = null
    }

    /** Whether the Node on `line` holds nothing: no words, no picture or file, no icon, and no Node under it. */
    private holdsNothing(line: number): boolean {
        const node = this.page.tree.byLine.get(line)
        return node !== undefined && this.titleOf(node) === '' && node.children.length === 0 && !this.page.icons.has(line) && node.body.every((each) => this.page.lines[each].trim() === '')
    }

    /** The Node on `line` taken away when it holds nothing, and its parent selected in its place. Whether it went. */
    private dropIfEmpty(line: number): boolean {
        if (!this.holdsNothing(line)) return false
        const parent = this.page.tree.byLine.get(line)?.parent?.line ?? null
        // A Node picked meanwhile stays picked, followed through the deletion. The Node that goes hands the
        // selection back to the Node it was made from, or to its parent.
        const own = this.picked === line
        if (!this.takeBackMaking()) this.page.write((now) => deleteNode(now, line))
        if (own) this.picked = this.freshFrom ?? parent
        return true
    }

    /**
     * The making of the Node just made taken back by undoing, when that gives the page as it was
     * before: the Node then leaves nothing in the history, and the next Ctrl+Z undoes what came before
     * it. What was done to the Node since is undone with it, a step at a time: a colour it was given,
     * words typed and taken out again.
     *
     * Only the Node's own steps are undone: never one below the depth the history had when the Node
     * was made, and none at all once the map has written something else since (`freshMaking`). Where
     * its own steps are undone and the page is still not as it was (another device wrote meanwhile),
     * they are put back, and the Node is deleted as a step.
     */
    private takeBackMaking(): boolean {
        const cm = this.page.editorView()
        const making = this.freshMaking
        if (!cm || !making) return false
        let undone = 0
        while (undone < MAKING_STEPS && cm.state.doc.toString() !== making.text && undoDepthOf(cm.state) > making.depth) {
            undoCommand(cm)
            undone++
        }
        const back = cm.state.doc.toString() === making.text
        if (!back) for (; undone > 0; undone--) redoCommand(cm)
        this.page.read()
        return back
    }

    // ── A Node made, and a Node deleted ─────────────────────────────────────────────────────

    /**
     * Tab in a Node: a new Node under it to type in. Enter: a new Node beside it, which is a Node
     * under its parent, the last of them. The map has no "after": where a Node stands among its
     * parent's Nodes is the page's order, which a person changes in the page's own tab. A Node at the
     * top of the outline has no parent, so Enter there makes a Node under it, as Enter on the centre
     * does in other mind map tools. A Node joined to nothing is made on the canvas (New node).
     *
     * A Node just made and still empty takes no second empty Node: Enter leaves it, and it goes, and
     * Tab or Add under keeps it and its caret, since a Node made under it would leave it standing
     * empty for good.
     */
    readonly next = (under: boolean, of: number | null = this.editing ?? this.selected): void => {
        if (of === null) return
        const at = of
        if (this.freshAndEmpty(at)) return under ? this.keepTyping() : this.endEditing()
        const parent = under ? at : (this.page.tree.byLine.get(at)?.parent?.line ?? at)
        let made = at
        this.page.write((now) => {
            const step = newNodeUnder(now, parent)
            made = step.line
            return step.changes
        })
        this.openFoldOver(made)
        this.madeNode(made, at)
        void this.startEditing(made)
    }

    /** Whether the Node on `line` is the one just made, still being typed in and still holding nothing. */
    private freshAndEmpty(line: number): boolean {
        return this.editing === line && this.fresh === line && this.holdsNothing(line)
    }

    /**
     * The keyboard back in the Node being typed in, with the caret where the editor has it, after a
     * press outside it that changed nothing or after something else had the keyboard (the icons'
     * filter, the upload dialog).
     *
     * The caret is put in the page as well as the keyboard. A browser that hands the keyboard to an
     * editor after a field had it puts the caret at the start of the editor's words, and the editor
     * reads its caret from the page: the next letter typed went in before the words.
     */
    private keepTyping(): void {
        const cm = this.page.editorView()
        if (!cm) return
        const { anchor, head } = cm.state.selection.main
        cm.focus()
        const [from, to] = [cm.domAtPos(anchor), cm.domAtPos(head)]
        cm.dom.ownerDocument.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset)
    }

    /**
     * The keyboard back where it was before a colour, an icon or a file was chosen from the Node's
     * bar: in the Node being typed in, with its caret where it stood, or else on the map.
     */
    readonly backToNode = (): void => {
        if (this.editing !== null) this.keepTyping()
        else this.host.focusMap()
    }

    /**
     * Whether the Node being typed in is one just made that still holds nothing. An action that needs
     * a Node that will stay (a Connector from it, its menu) has none yet: {@link askForSomething}.
     */
    readonly emptyNew = (): boolean => this.editing !== null && this.freshAndEmpty(this.editing)

    /** The map says what a Node just made needs before the action pressed can act on it, and the caret stays in it. */
    readonly askForSomething = (): void => {
        this.host.say(NEW_NODE_NEEDS_SOMETHING)
        this.keepTyping()
    }

    /** A Node made under a folded one would not be drawn: the fold opens for it. */
    private openFoldOver(line: number): void {
        const parent = this.page.tree.byLine.get(line)?.parent
        if (parent && this.folds.folded.has(parent.line)) this.folds.toggle(parent)
    }

    /** The first Node of a page with none, to type in. */
    readonly addFirst = (): void => {
        let made = 0
        this.page.write((now) => {
            const step = firstNode(now)
            made = step.line
            return step.changes
        })
        this.madeNode(made)
        void this.startEditing(made)
    }

    /**
     * A new Node on the canvas, to type in: a new top-level block at the end of the outline, put by
     * hand at `point` (where the pointer is, in map units), or in the middle of the View, where the
     * person is looking (`MapCanvas.newNodeSpot`). It is in front of everything on the map, so it is
     * seen whatever stands where it is made, and the zoom stays as it is.
     *
     * Asked for again while the Node it made is still empty and being typed in, with no place named,
     * it keeps that Node and its caret and writes nothing: a second empty Node would be made a step
     * down from the first each time. Any other Node being typed in is left first, so a Node left
     * empty goes before the new one is placed.
     */
    readonly newNode = (point?: { x: number; y: number }): void => {
        if (this.page.locked) return
        if (this.editing !== null) {
            if (!point && this.freshAndEmpty(this.editing)) return this.keepTyping()
            this.endEditing(false)
        }
        const at = point ? { x: point.x - 16, y: point.y - NEW_NODE.h / 2 } : this.canvas.newNodeSpot()
        this.host.setTool('select')
        let made: number | null = null
        this.page.write((now) => {
            const step = addPlacedNode(now, at, { front: true })
            made = step.line
            return step.changes
        })
        if (made === null) return
        this.madeNode(made)
        void this.startEditing(made)
    }

    readonly remove = (): void => {
        if (this.selected === null) return
        if (this.editing !== null) {
            // Delete on the bar of a Node being typed in. One just made and still empty goes as it does
            // when it is left: its making is taken back, with nothing to undo.
            const goes = this.freshAndEmpty(this.selected)
            this.endEditing()
            if (goes) return
        }
        // Read after the edit is left: an empty new Node that went with it took a line out of the page,
        // and the selected Node is on another line now, or is gone.
        const line = this.selected
        if (line === null) return
        const neighbour = this.page.tree.byLine.get(line)?.parent?.line ?? null
        this.deleteSaying([line])
        this.picked = neighbour
    }

    /** How many Nodes go when the Nodes on `nodes` are deleted: each with every Node under it, a Node under another of them once. */
    private countWith(nodes: readonly number[]): number {
        const going = new Set<number>()
        const take = (node: MapNode | undefined): void => {
            if (!node || going.has(node.line)) return
            going.add(node.line)
            node.children.forEach(take)
        }
        for (const line of nodes) take(this.page.tree.byLine.get(line))
        return going.size
    }

    /**
     * The Nodes on `nodes` deleted with everything under them, and with them the Pen Lines `inks`. When
     * more than one Node goes, the map says how many and offers Undo: nothing asked first, since Undo
     * puts every one of them back.
     */
    readonly deleteSaying = (nodes: readonly number[], inks: readonly string[] = []): void => {
        const count = this.countWith(nodes)
        this.deleting = true
        try {
            this.page.write((now) => deleteNodes(now, nodes, inks))
        } finally {
            this.deleting = false
        }
        this.deleted = count > 1 ? count : null
    }

    // ── The selected Node's own changes ─────────────────────────────────────────────────────

    /**
     * The task on the Node on `line` ticked, or unticked. The tick box took the keyboard: it goes back
     * to the map, on the Node that was ticked. While another Node is typed in, the selection and the
     * keyboard stay with that Node: its bar acts on the Node it stands on, and the caret is not lost.
     */
    tickTask(line: number): void {
        this.page.write((now) => toggleTask(now, line))
        if (this.editing !== null && this.editing !== line) return this.keepTyping()
        this.picked = line
        this.host.focusMap()
    }

    /** A picture of the Node on `node`, the `index`th line of its body, given a width. */
    resizePicture(node: MapNode, index: number, width: number): void {
        const line = node.body[index]
        if (line !== undefined) this.page.write((now) => pictureWidth(now, line, width))
    }

    /** The selected Node filled with `colour`, or given back the look its place in the tree has. The colours close. */
    readonly colourSelected = (colour: string | null): void => {
        const line = this.selected
        this.colouringOn = null
        // The colour pressed is gone with the colours: the keyboard goes back to the Node's words, or to the map.
        this.backToNode()
        if (line === null || (colour !== null && !this.host.nameable(line, true))) return
        this.writeOn(line, () => this.page.write((now) => fillNodes(now, [line], colour).changes))
    }

    /**
     * The icons opened to choose from, for the Node on `line`. They stand under the Node, so the map
     * moves up to give them room there where it can: the Node then shows the icon as it is chosen.
     */
    readonly pickIcon = (line: number): void => {
        this.pickingIconOn = line
        this.colouringOn = null
        // The picker's height (`IconPicker.svelte`), the gap over it and the margin under it.
        const room = Math.min(this.canvas.compact ? PICKER_HEIGHT.compact : PICKER_HEIGHT.wide, this.canvas.height - 16) + 22
        this.canvas.clearBelow(line, room)
    }

    /** The selected Node given the icon `name`, or made an ordinary Node again with null. The icons close. */
    readonly iconSelected = (name: string | null): void => {
        const line = this.selected
        this.pickingIconOn = null
        // The icon pressed is gone with the icons: the keyboard goes back to the Node's words, or to the map.
        this.backToNode()
        if (line === null || (name !== null && !this.host.nameable(line, true))) return
        this.writeOn(line, () => this.page.write((now) => iconNodes(now, [line], name).changes))
    }

    /** The selected Node back where the layout puts it. */
    readonly resetPosition = (): void => {
        const line = this.selected
        if (line !== null) this.page.write((now) => resetPlace(now, line))
        // The button pressed goes with the place: the keyboard goes back to the Node's words, or to the map.
        this.backToNode()
    }
}
