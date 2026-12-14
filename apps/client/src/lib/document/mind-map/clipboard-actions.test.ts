import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TextChange } from '../types'
import { ClipboardActions, type ClipboardCanvas, type ClipboardHost, type ClipboardNodes, type ClipboardPage, type ClipboardPen } from './clipboard-actions'
import { MAP_CLIPBOARD_TYPE, rememberCarried } from './map-carried'
import type { Landing } from './map-uploads.svelte'
import { type MapNode, nodeTree } from './node-tree'

// The menu's Paste reads the clipboard through the editor's own reader, which a test stands in for.
const readClipboard = vi.hoisted(() => vi.fn())
vi.mock('../commands/paste-commands', () => ({ readClipboard }))

const PAGE = ['- Garden', '  - Beans', '    - Runner', '  - Peas', '- Shed']

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

/** A map of PAGE as the actions see it: a write changes the page, and everything else asked of the View is recorded. */
function mapOf() {
    const state = {
        lines: [...PAGE],
        selected: null as number | null,
        editing: false,
        locked: false,
        /** Whether the next copy, cut or paste is another's: one in another pane, or with the keyboard off the map. */
        elsewhere: false,
        picks: [] as (number | null)[],
        deleted: [] as number[][],
        tools: [] as string[],
        said: [] as string[],
        uploads: [] as { landing: Landing; files: File[] }[],
        revealed: [] as number[],
        unfolded: [] as number[],
        /** The lines of the Nodes folded. */
        folded: new Set<number>(),
    }
    const pen = {
        tool: 'select' as ClipboardPen['tool'],
        nodes: new Set<number>() as ReadonlySet<number>,
        picked: new Set<string>() as ReadonlySet<string>,
        get movedNodes() {
            return [...this.nodes]
        },
        holdAll(nodes: Iterable<number>, inks: Iterable<string>) {
            this.nodes = new Set(nodes)
            this.picked = new Set(inks)
        },
        letGo() {
            this.holdAll([], [])
        },
        duplicatePicked: vi.fn(),
    }
    const page: ClipboardPage = {
        get locked() {
            return state.locked
        },
        get lines() {
            return state.lines
        },
        get tree() {
            return nodeTree(state.lines)
        },
        write: (make) => void (state.lines = apply(state.lines, make([...state.lines]))),
    }
    const canvas: ClipboardCanvas = {
        get boxes() {
            return new Map(state.lines.map((_, line) => [line, { x: 0, y: line * 50, w: 100, h: 40 }]))
        },
        reveal: (line) => void state.revealed.push(line),
        freeSpot: () => ({ x: 300, y: 200 }),
    }
    const folds = { folded: state.folded, toggle: (node: MapNode) => void state.unfolded.push(node.line) }
    const nodes: ClipboardNodes = {
        get editing() {
            return state.editing ? 0 : null
        },
        get selected() {
            return state.selected
        },
        get picked() {
            return state.selected
        },
        set picked(line) {
            state.selected = line
            state.picks.push(line)
        },
        deleteSaying: (nodes) => void state.deleted.push([...nodes]),
    }
    const host: ClipboardHost = {
        setTool: (tool) => {
            pen.tool = tool
            state.tools.push(tool)
        },
        say: (words) => void state.said.push(words),
        clipboardTarget: (event) => (state.elsewhere ? null : (event.target as Element | null)),
    }
    const uploads = { uploadTo: (landing: Landing, files: File[]) => void state.uploads.push({ landing, files }) }
    return { state, pen, actions: new ClipboardActions(host, page, canvas, folds, nodes, pen, uploads) }
}

/** A copy, a cut or a paste as the browser hands it to the map: on the canvas, or `on` a field of the map's. */
function clipboardEvent(carried: { text?: string; files?: File[]; carried?: string } = {}, on: 'map' | 'field' = 'map') {
    const held = new Map<string, string>(carried.text === undefined ? [] : [['text/plain', carried.text]])
    if (carried.carried !== undefined) held.set(MAP_CLIPBOARD_TYPE, carried.carried)
    const event = {
        target: { closest: () => (on === 'field' ? {} : null) },
        clipboardData: {
            files: carried.files ?? [],
            get types() {
                return [...held.keys()]
            },
            getData: (type: string) => held.get(type) ?? '',
            setData: (type: string, value: string) => void held.set(type, value),
        },
        prevented: false,
        preventDefault() {
            event.prevented = true
        },
    }
    return { event: event as unknown as ClipboardEvent, text: () => held.get('text/plain'), carried: () => held.get(MAP_CLIPBOARD_TYPE), types: () => [...held.keys()], prevented: () => event.prevented }
}

const PICTURE = new File([new Uint8Array([1, 2, 3])], 'rows.png', { type: 'image/png' })

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    readClipboard.mockReset()
    rememberCarried('', 'keys')
})

/** PAGE as a Mind Map with Beans in a colour and joined to Runner by a Connector. */
const COLOURED = ['---', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '    - Runner ^r3333', '  - Peas', '- Shed', '', '```mindmap.map', '- {fill: b2n6d, v: 1, colour: "#7dd3fc"}', '- {link: e1ccc, v: 1, from: b2n6d, to: r3333, label: feeds}', '```']
const fills = (lines: readonly string[]) => lines.filter((line) => line.startsWith('- {fill:'))
const links = (lines: readonly string[]) => lines.filter((line) => line.startsWith('- {link:'))

describe('what a copy on a map carries to a paste on a map', () => {
    it('is put on the clipboard beside the plain outline by a copy event, and written under the pasted Nodes by a paste event', () => {
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        const copy = clipboardEvent()
        actions.onCopy(copy.event)
        expect(copy.text()).toBe('- Beans\n  - Runner')
        expect(copy.types()).toEqual(['text/plain', MAP_CLIPBOARD_TYPE])
        expect(copy.carried()).not.toContain('b2n6d')

        // Another map's page, in another tab: nothing is remembered there, and the clipboard brings both.
        rememberCarried('', 'keys')
        const other = mapOf()
        other.state.selected = 4
        other.actions.onPaste(clipboardEvent({ text: copy.text(), carried: copy.carried() }).event)
        const pasted = other.state.lines.find((line) => /^ {2}- Beans \^/.test(line))!
        const id = / \^([a-z0-9]{5})$/.exec(pasted)![1]
        expect(fills(other.state.lines)).toEqual([`- {fill: ${id}, v: 1, colour: "#7dd3fc"}`])
        expect(links(other.state.lines)).toHaveLength(1)
        expect(links(other.state.lines)[0]).toContain(`from: ${id}`)
        expect(other.state.lines.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
    })

    it('puts no second kind of data on the clipboard for Nodes with nothing to carry', () => {
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 7
        const copy = clipboardEvent()
        actions.onCopy(copy.event)
        expect(copy.types()).toEqual(['text/plain'])
    })

    it('reaches a paste from a menu’s Copy, which puts text alone on the clipboard, and only with the text that was copied', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        vi.stubGlobal('navigator', { clipboard: { writeText } })
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        await actions.copyFromMenu(false)
        expect(writeText).toHaveBeenCalledWith('- Beans\n  - Runner')

        // The menu's Paste reads text alone too.
        state.selected = 7
        readClipboard.mockResolvedValue({ files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? '- Beans\n  - Runner' : '') })
        await actions.pasteFromMenu()
        expect(fills(state.lines)).toHaveLength(2)
        expect(links(state.lines)).toHaveLength(2)

        // Other words on the clipboard since: nothing of the copy is written onto them.
        readClipboard.mockResolvedValue({ files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? '- Beans\n  - Climbing' : '') })
        await actions.pasteFromMenu()
        expect(state.lines).toContain('  - Beans')
        expect(fills(state.lines)).toHaveLength(2)
        expect(links(state.lines)).toHaveLength(2)
    })

    it('made with the keys is not written onto the same words copied elsewhere since: a paste with the keys takes what the clipboard itself brings', () => {
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        actions.onCopy(clipboardEvent().event)
        // The same words, copied in another program: the clipboard has text alone.
        state.selected = 7
        actions.onPaste(clipboardEvent({ text: '- Beans\n  - Runner' }).event)
        expect(state.lines).toContain('  - Beans')
        expect(fills(state.lines)).toHaveLength(1)
        expect(links(state.lines)).toHaveLength(1)
    })

    it('made with the keys reaches a menu’s Paste, which cannot read what the clipboard holds beside the text', async () => {
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        actions.onCopy(clipboardEvent().event)
        state.selected = 7
        readClipboard.mockResolvedValue({ files: [], types: ['text/plain'], getData: (type: string) => (type === 'text/plain' ? '- Beans\n  - Runner' : '') })
        await actions.pasteFromMenu()
        expect(fills(state.lines)).toHaveLength(2)
        expect(links(state.lines)).toHaveLength(2)
    })

    it('made from a menu reaches a paste with the keys, since the menu put text alone on the clipboard', async () => {
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        await actions.copyFromMenu(false)
        state.selected = 7
        actions.onPaste(clipboardEvent({ text: '- Beans\n  - Runner' }).event)
        expect(fills(state.lines)).toHaveLength(2)
        expect(links(state.lines)).toHaveLength(2)
    })

    it('is forgotten by the next copy on a map, which carries nothing', () => {
        const { state, actions } = mapOf()
        state.lines = [...COLOURED]
        state.selected = 4
        actions.onCopy(clipboardEvent().event)
        state.selected = 7
        actions.onCopy(clipboardEvent().event)
        // The first copy's text comes back on a clipboard with no second kind of data: it is plain words now.
        state.selected = 6
        actions.onPaste(clipboardEvent({ text: '- Beans\n  - Runner' }).event)
        expect(fills(state.lines)).toHaveLength(1)
    })
})

describe('Copy on a map', () => {
    it('puts the selected Node on the clipboard with everything under it, as outline text', () => {
        const { state, actions } = mapOf()
        state.selected = 1
        const copy = clipboardEvent()
        actions.onCopy(copy.event)
        expect(copy.text()).toBe('- Beans\n  - Runner')
        expect(copy.prevented()).toBe(true)
        expect(state.deleted).toEqual([])
    })

    it('is left alone when the copy, the cut or the paste is not this map’s: another pane’s, or with the keyboard off the map', () => {
        const { state, actions } = mapOf()
        state.selected = 1
        state.elsewhere = true
        const copy = clipboardEvent()
        actions.onCopy(copy.event, true)
        const paste = clipboardEvent({ text: '- Carrots' })
        actions.onPaste(paste.event)
        expect(copy.prevented()).toBe(false)
        expect(copy.text()).toBeUndefined()
        expect(paste.prevented()).toBe(false)
        expect(state.deleted).toEqual([])
        expect(state.lines).toEqual(PAGE)
    })

    it('copies the Nodes the lasso holds, in place of the selected one', () => {
        const { state, pen, actions } = mapOf()
        state.selected = 4
        pen.holdAll([1, 3], [])
        const copy = clipboardEvent()
        actions.onCopy(copy.event)
        expect(copy.text()).toBe('- Beans\n  - Runner\n- Peas')
    })

    it('is left to the browser with nothing held, in a field, in the Node being typed in, and on a page the map does not draw', () => {
        const nothing = mapOf()
        const first = clipboardEvent()
        nothing.actions.onCopy(first.event)
        expect(first.prevented()).toBe(false)

        for (const how of ['field', 'editing', 'locked'] as const) {
            const { state, actions } = mapOf()
            state.selected = 1
            state.editing = how === 'editing'
            state.locked = how === 'locked'
            const copy = clipboardEvent({}, how === 'field' ? 'field' : 'map')
            actions.onCopy(copy.event)
            expect(copy.prevented(), how).toBe(false)
            expect(copy.text(), how).toBeUndefined()
        }
    })
})

describe('Cut on a map', () => {
    it('copies the selected Node, deletes it, and selects its parent', () => {
        const { state, actions } = mapOf()
        state.selected = 1
        const cut = clipboardEvent()
        actions.onCopy(cut.event, true)
        expect(cut.text()).toBe('- Beans\n  - Runner')
        expect(state.deleted).toEqual([[1]])
        expect(state.picks).toEqual([0])
    })

    it('deletes the Nodes the lasso holds, and leaves the Pen Lines held with them held', () => {
        const { state, pen, actions } = mapOf()
        pen.holdAll([1, 3], ['line1'])
        actions.onCopy(clipboardEvent().event, true)
        expect(state.deleted).toEqual([[1, 3]])
        expect([...pen.nodes]).toEqual([])
        expect([...pen.picked]).toEqual(['line1'])
        expect(state.picks).toEqual([null])
    })

    it('from a menu says so when the browser refuses the clipboard, and deletes nothing', async () => {
        vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const { state, actions } = mapOf()
        state.selected = 1
        await actions.copyFromMenu(true)
        expect(state.said).toHaveLength(1)
        expect(state.said[0]).toContain('Ctrl+C')
        expect(state.deleted).toEqual([])
    })

    it('from a menu writes the outline text to the clipboard, then deletes', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        vi.stubGlobal('navigator', { clipboard: { writeText } })
        const { state, actions } = mapOf()
        state.selected = 3
        await actions.copyFromMenu(true)
        expect(writeText).toHaveBeenCalledWith('- Peas')
        expect(state.deleted).toEqual([[3]])
    })
})

describe('Paste on a map', () => {
    it('puts pasted text under the selected Node, opens its fold, brings the first new Node into view and keeps the selection', async () => {
        const { state, actions } = mapOf()
        state.selected = 1
        state.folded.add(1)
        const paste = clipboardEvent({ text: '- Carrots\n  - Early' })
        actions.onPaste(paste.event)
        expect(paste.prevented()).toBe(true)
        expect(state.lines).toEqual(['- Garden', '  - Beans', '    - Runner', '    - Carrots', '      - Early', '  - Peas', '- Shed'])
        expect(state.unfolded).toEqual([1])
        expect(state.picks).toEqual([])
        await Promise.resolve()
        await Promise.resolve()
        expect(state.revealed).toEqual([3])
    })

    it('leaves the folds as they are under a Node that is not folded', () => {
        const { state, actions } = mapOf()
        state.selected = 1
        actions.onPaste(clipboardEvent({ text: '- Carrots' }).event)
        expect(state.lines).toContain('    - Carrots')
        expect(state.unfolded).toEqual([])
    })

    it('makes Nodes on the canvas, put by hand, when no Node is selected', () => {
        const { state, actions } = mapOf()
        actions.onPaste(clipboardEvent({ text: 'Carrots' }).event)
        const made = state.lines.findIndex((line) => line.startsWith('- Carrots'))
        expect(made).toBeGreaterThan(4)
        expect(state.lines.some((line) => line.includes('place:') && line.includes('px: 300') && line.includes('py: 200'))).toBe(true)
        expect(state.unfolded).toEqual([])
    })

    it('stores pasted files under the selected Node, or in a new Node in the middle of the view', () => {
        const under = mapOf()
        under.state.selected = 3
        under.actions.onPaste(clipboardEvent({ files: [PICTURE] }).event)
        expect(under.state.uploads).toEqual([{ landing: { line: 3 }, files: [PICTURE] }])

        const canvas = mapOf()
        canvas.actions.onPaste(clipboardEvent({ files: [PICTURE] }).event)
        expect(canvas.state.uploads).toEqual([{ landing: { line: null, at: { x: 300, y: 200 } }, files: [PICTURE] }])
        expect(canvas.state.lines).toEqual(PAGE)
    })

    it('is left to the browser when the clipboard holds nothing to make a Node of', () => {
        const { state, actions } = mapOf()
        const paste = clipboardEvent({ text: '  \n' })
        actions.onPaste(paste.event)
        expect(paste.prevented()).toBe(false)
        expect(state.lines).toEqual(PAGE)
    })

    it('from the canvas menu lands at the point given, whatever is selected', async () => {
        const { state, actions } = mapOf()
        state.selected = 1
        readClipboard.mockResolvedValue({ files: [], types: ['text/plain'], getData: () => 'Carrots' })
        await actions.pasteFromMenu({ x: 40, y: 60 })
        expect(state.lines.some((line) => line.includes('place:') && line.includes('px: 40') && line.includes('py: 60'))).toBe(true)
        // Nothing went under the selected Node: its branch reads as it did.
        const beans = state.lines.indexOf('  - Beans')
        expect(state.lines.slice(beans, beans + 3)).toEqual(['  - Beans', '    - Runner', '  - Peas'])
    })

    it('from a menu does nothing when the clipboard could not be read', async () => {
        const { state, actions } = mapOf()
        readClipboard.mockResolvedValue(null)
        await actions.pasteFromMenu()
        expect(state.lines).toEqual(PAGE)
        expect(state.uploads).toEqual([])
    })
})

describe('Duplicate on a map', () => {
    it('copies the selected Node beside it, and selects the copy', () => {
        const { state, pen, actions } = mapOf()
        state.selected = 3
        pen.holdAll([], ['line1'])
        actions.duplicateHeld()
        expect(state.lines.filter((line) => /^\s*- Peas/.test(line))).toHaveLength(2)
        expect(state.picks).toHaveLength(1)
        expect(state.picks[0]).not.toBe(3)
        expect(state.lines[state.picks[0]!]).toMatch(/^\s*- Peas/)
        expect([...pen.picked]).toEqual([])
    })

    it('copies every Node the lasso holds, and holds the copies with the lasso', () => {
        const { state, pen, actions } = mapOf()
        pen.holdAll([1, 3], [])
        actions.duplicateHeld()
        expect(state.tools).toEqual(['lasso'])
        expect(state.picks).toEqual([null])
        expect([...pen.nodes].map((line) => state.lines[line].trim().replace(/ \^.*$/, ''))).toEqual(['- Beans', '- Peas'])
        expect([...pen.nodes]).not.toContain(1)
    })

    it('duplicates the Pen Lines held when no Node is, and writes nothing on a page the map does not draw', () => {
        const lines = mapOf()
        lines.pen.holdAll([], ['line1'])
        lines.actions.duplicateHeld()
        expect(lines.pen.duplicatePicked).toHaveBeenCalledOnce()
        expect(lines.state.lines).toEqual(PAGE)

        const locked = mapOf()
        locked.state.selected = 1
        locked.state.locked = true
        locked.actions.duplicateHeld()
        expect(locked.state.lines).toEqual(PAGE)
        expect(locked.state.picks).toEqual([])
    })
})
