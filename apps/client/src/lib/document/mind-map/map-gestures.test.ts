import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import type { Gesture } from './map-gesture'
import { type GesturesHost, MapGestures } from './map-gestures'
import type { MapPage } from './map-page.svelte'

/** A Node being dragged, by its line, and how far it has come in map units. */
interface Carry {
    line: number
    dx: number
    dy: number
}

const PAGE = ['- Garden', '  - Beans', '  - Peas', '- Shed']

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

/** What a press is on: a Node, a Connector, the handle of one of a Connector's ends, a handle of the lines held, the Branch Line to a Node, a control of the map's own, or empty canvas. */
interface On {
    node?: number
    /** The line of the Node at the child end of the Branch Line pressed. */
    branch?: number
    link?: string
    end?: 'start' | 'end'
    handle?: string
    own?: boolean
}

/** A pointer event at `x`, `y` of the View, on what `on` says. The camera stands at the map's origin at 100%, so the point is the map's too. */
function pointerAt(x: number, y: number, on: On = {}, with_: Partial<Pick<PointerEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'pointerType'>> = {}) {
    const target = {
        closest(selector: string) {
            if (selector === '[data-node]') return on.node === undefined ? null : { dataset: { node: String(on.node) } }
            if (selector === '[data-link]') return on.link === undefined ? null : { dataset: { link: on.link } }
            if (selector === '[data-link-end]') return on.end === undefined ? null : { dataset: { link: on.link, linkEnd: on.end } }
            if (selector === '[data-handle]') return on.handle === undefined ? null : { dataset: { handle: on.handle } }
            if (selector === '[data-branch-line]') return on.branch === undefined ? null : { dataset: { branchLine: String(on.branch) } }
            if (selector.includes('.mm-editor')) return on.own ? {} : null
            // The Nodes, Connectors, handles, Branch Lines and the empty state together: what a double press or a hover is not on.
            return on.node !== undefined || on.link !== undefined || on.handle !== undefined || on.branch !== undefined ? {} : null
        },
    }
    return { clientX: x, clientY: y, shiftKey: false, ctrlKey: false, metaKey: false, pointerType: 'mouse', ...with_, target } as unknown as PointerEvent
}

/** A map of PAGE, each Node 100 by 40 and 50 apart down the canvas, with what the gestures ask of the View recorded. */
function mapOf() {
    const state = {
        lines: [...PAGE],
        selected: null as number | null,
        editing: null as number | null,
        carried: null as Carry | null,
        nameable: true,
        calls: [] as string[],
        /** What leaving the Node being typed in does to the page, where a test gives it: an empty new Node is taken off, and the lines under it move. */
        leaving: null as (() => void) | null,
    }
    /** The lines the gestures hold, as the View follows them through a change of the page. */
    const live = new Set<{ line: number | null }>()
    const follow = (after: (line: number) => number | null) => {
        for (const held of live) if (held.line !== null) held.line = after(held.line)
    }
    const say = (call: string) => void state.calls.push(call)
    const boxes = () => new Map(PAGE.map((_, line) => [line, { x: 0, y: line * 50, w: 100, h: 40 }]))
    const pen = {
        tool: 'select' as 'select' | 'lasso' | 'pen' | 'connect',
        nodes: new Set<number>() as ReadonlySet<number>,
        picked: new Set<string>() as ReadonlySet<string>,
        letGo() {
            say('pen.letGo')
            this.nodes = new Set()
            this.picked = new Set()
        },
        holdAll(nodes: Iterable<number>, inks: Iterable<string>) {
            this.nodes = new Set(nodes)
            this.picked = new Set(inks)
        },
        /** The one Pen Line of this map lies along y = 500. */
        lineAt: (at: readonly [number, number]) => (at[1] === 500 ? ({ id: 'line1' } as ReturnType<MapGestures['pen']['lineAt']>) : null),
        works: () => true,
        press: () => ({ move: () => say('pen.move'), up: () => say('pen.up') }) as Gesture,
        pointerPress: () => null as Gesture | null,
    }
    const connector = {
        picked: null as string | null,
        from: null as number | null,
        labelDraft: null as string | null,
        connectPress: (line: number) => ({ move: () => {}, up: () => say(`connectPress ${line}`) }) as Gesture,
        linkPress: (id: string) => ({ move: () => {}, up: () => say(`linkPress ${id}`) }) as Gesture,
        endPress: (id: string, end: 'start' | 'end') => ({ move: () => {}, up: () => say(`endPress ${id} ${end}`) }) as Gesture,
        /** A Node is within reach of a press up to 10 outside its edge. */
        nodeFor: (event: MouseEvent) => [...boxes()].find(([, box]) => event.clientX >= box.x - 10 && event.clientX <= box.x + box.w + 10 && event.clientY >= box.y - 10 && event.clientY <= box.y + box.h + 10)?.[0] ?? null,
        hover: (_event: PointerEvent, tool: string) => say(`hover ${tool}`),
        leave: () => say('leave'),
    }
    const page = {
        ink: { inks: [{ id: 'line1' }], lost: [] } as unknown as MapPage['ink'],
        link: { links: [{ id: 'link1', label: 'feeds' }], lost: [] } as unknown as MapPage['link'],
        write: (make: (lines: string[]) => TextChange[]) => {
            state.lines = apply(state.lines, make([...state.lines]))
            say('write')
        },
    }
    const canvas = {
        local: (event: MouseEvent) => ({ x: event.clientX, y: event.clientY }),
        onCanvas: (at: { x: number; y: number }) => ({ x: Math.max(0, Math.min(800, at.x)), y: Math.max(0, Math.min(600, at.y)) }),
        toMap: (at: { x: number; y: number }): [number, number] => [at.x, at.y],
        nodeAt: (x: number, y: number) => [...boxes()].find(([, box]) => x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h)?.[0] ?? null,
        get boxes() {
            return boxes()
        },
        get drag() {
            return state.carried
        },
        set drag(drag: Carry | null) {
            state.carried = drag
        },
    }
    const nodes = {
        get selected() {
            return state.selected
        },
        get editing() {
            return state.editing
        },
        get picked() {
            return state.selected
        },
        set picked(line: number | null) {
            state.selected = line
            say(`pick ${line}`)
        },
        startEditing: async (line: number, _replace?: string, at?: { x: number; y: number }) => say(`startEditing ${line} at ${at?.x},${at?.y}`),
        endEditing: (focusMap?: boolean) => {
            say(`endEditing ${focusMap}`)
            state.leaving?.()
        },
        newNode: (point?: { x: number; y: number }) => say(`newNode ${point?.x},${point?.y}`),
    }
    const host: GesturesHost = {
        hold: (line) => {
            const held = { line: line as number | null }
            live.add(held)
            return held
        },
        release: (held) => void live.delete(held),
        focusMap: () => say('focusMap'),
        setTool: (tool) => {
            pen.tool = tool as typeof pen.tool
            say(`setTool ${tool}`)
        },
        nameable: () => state.nameable,
        pan: (dx, dy) => say(`pan ${dx},${dy}`),
    }
    return { state, pen, connector, follow, held: live, gestures: new MapGestures(host, page, canvas, nodes, pen, connector) }
}

describe('a press on a Node, with the pointer in hand', () => {
    it('selects it: picked before the Node being typed in is left, with the keyboard on the map', () => {
        const { state, connector, gestures } = mapOf()
        connector.picked = 'link1'
        const down = pointerAt(10, 60, { node: 1 })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'pick 1', 'endEditing false', 'focusMap'])
        expect(connector.picked).toBeNull()
    })

    it('on the selected Node starts typing in it where it was pressed', () => {
        const { state, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(30, 70, { node: 1 })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'startEditing 1 at 30,70'])
    })

    it('dragged, carries the Node with the pointer, and leaves it where it is let go as a place set by hand', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(10, 60, { node: 1 })
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 210, y: 160 }, down)
        expect(state.carried).toEqual({ line: 1, dx: 200, dy: 100 })
        gesture.up(true, down)
        // The Node stood at 0, 50: it is put at 200, 150, and stays the selected one on the line it is on now.
        expect(state.lines.some((line) => line.includes('place:') && line.includes('px: 200') && line.includes('py: 150'))).toBe(true)
        expect(state.calls.at(-2)).toBe('write')
        expect(state.lines[state.selected!]).toMatch(/^ {2}- Beans/)
    })

    it('carried past the canvas’s edge, stays at the edge', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(10, 60, { node: 1 })
        gestures.start(down, down.target as Element).move({ x: 5000, y: -40 }, down)
        expect(state.carried).toEqual({ line: 1, dx: 790, dy: -60 })
    })

    it('given up while it is carried, goes back where it was, and nothing is written', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(10, 60, { node: 1 })
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 210, y: 160 }, down)
        gesture.cancel?.()
        expect(state.carried).toBeNull()
        expect(state.lines).toEqual(PAGE)
    })

    it('is not given a place when its bullet can carry no id', () => {
        const { state, gestures } = mapOf()
        state.nameable = false
        const down = pointerAt(10, 60, { node: 1 })
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 210, y: 160 }, down)
        gesture.up(true, down)
        expect(state.lines).toEqual(PAGE)
        expect(state.calls).not.toContain('write')
    })

    it('on a link or a button in the Node is that control’s own click, and a drag from it still carries the Node', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(10, 60, { node: 1, own: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo'])
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 60, y: 60 }, down)
        expect(state.carried).toEqual({ line: 1, dx: 50, dy: 0 })
    })

    it('by a finger pans the map unless the Node is the selected one, and a tap selects it', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(10, 60, { node: 1 }, { pointerType: 'touch' })
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 30, y: 90 }, down)
        expect(state.calls).toEqual(['pen.letGo', 'pan 20,30'])
        expect(state.carried).toBeNull()
        gesture.up(false, down)
        expect(state.selected).toBe(1)

        const again = gestures.start(down, down.target as Element)
        again.move({ x: 30, y: 90 }, down)
        expect(state.carried).toEqual({ line: 1, dx: 20, dy: 30 })
    })
})

describe('a press on the canvas', () => {
    it('alone leaves the Node being typed in and selects nothing: no Node, no Connector, no Pen Line', () => {
        const { state, connector, gestures } = mapOf()
        state.selected = 1
        Object.assign(connector, { picked: 'link1', from: 2 })
        const down = pointerAt(400, 300)
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'endEditing false', 'pick null', 'focusMap'])
        expect(connector).toMatchObject({ picked: null, from: null })
    })

    it('dragged, pans the map by each move and selects nothing new', () => {
        const { state, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(400, 300)
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 410, y: 320 }, down)
        gesture.move({ x: 415, y: 320 }, down)
        gesture.up(true, down)
        expect(state.calls).toEqual(['pan 10,20', 'pan 5,0'])
        expect(state.selected).toBe(1)
    })

    it('twice on empty canvas makes a Node there, and on a Connector opens its label to type', () => {
        const { state, connector, gestures } = mapOf()
        gestures.onDoubleClick(pointerAt(400, 300))
        expect(state.calls).toEqual(['newNode 400,300'])

        gestures.onDoubleClick(pointerAt(50, 20, { link: 'link1' }))
        expect(state.calls).toEqual(['newNode 400,300', 'endEditing false', 'pick null'])
        expect(connector).toMatchObject({ picked: 'link1', labelDraft: 'feeds' })
    })

    it('twice on a Node, or with a tool in hand, makes no Node', () => {
        const { state, pen, gestures } = mapOf()
        gestures.onDoubleClick(pointerAt(10, 60, { node: 1 }))
        pen.tool = 'pen'
        gestures.onDoubleClick(pointerAt(400, 300))
        expect(state.calls).toEqual([])
    })
})

describe('a press on a Branch Line, with the pointer in hand', () => {
    it('selects the Node at its child end, and on the selected Node’s line does not type in it', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(150, 120, { branch: 2 })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'pick 2', 'endEditing false', 'focusMap'])
        expect(state.selected).toBe(2)
        state.calls.length = 0
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'pick 2', 'endEditing false', 'focusMap'])
    })

    it('dragged, pans the map and selects nothing', () => {
        const { state, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(150, 120, { branch: 2 })
        const gesture = gestures.start(down, down.target as Element)
        gesture.move({ x: 160, y: 125 }, down)
        gesture.up(true, down)
        expect(state.calls).toEqual(['pan 10,5'])
        expect(state.selected).toBe(1)
    })

    it('with Shift holds its Node with the selected one, and again lets it go', () => {
        const { state, pen, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(150, 120, { branch: 2 }, { shiftKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect([...pen.nodes].sort()).toEqual([1, 2])
        expect(pen.tool).toBe('lasso')
        // With the lasso the map took up for the two, Shift and the line again lets its Node go.
        gestures.start(down, down.target as Element).up(false, down)
        expect([...pen.nodes]).toEqual([])
        expect(state.selected).toBe(1)
    })

    it('twice makes no Node on the canvas, and twice on the handle of a Connector’s end types no label', () => {
        const { state, connector, gestures } = mapOf()
        gestures.onDoubleClick(pointerAt(150, 120, { branch: 2 }))
        gestures.onDoubleClick(pointerAt(100, 70, { link: 'link1', end: 'end' }))
        expect(state.calls).toEqual([])
        expect(connector).toMatchObject({ picked: null, labelDraft: null })
    })

    it('is not the line’s with a tool in hand: the pen draws, the lasso loops, and the Connector tool pans as on empty canvas', () => {
        const { state, pen, gestures } = mapOf()
        const down = pointerAt(150, 120, { branch: 2 })
        for (const tool of ['pen', 'lasso'] as const) {
            pen.tool = tool
            gestures.start(down, down.target as Element).up(false, down)
        }
        expect(state.calls).toEqual(['pen.up', 'pen.up'])
        pen.tool = 'connect'
        gestures.start(down, down.target as Element).move({ x: 151, y: 122 }, down)
        expect(state.calls.at(-1)).toBe('pan 1,2')
        expect(state.selected).toBeNull()
    })
})

describe('a press with Shift, Ctrl or Cmd', () => {
    it('on a second Node holds it with the selected one, with the lasso', () => {
        const { state, pen, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(10, 110, { node: 2 }, { shiftKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['endEditing false', 'pick null', 'setTool lasso', 'focusMap'])
        expect([...pen.nodes].sort()).toEqual([1, 2])
    })

    it('while a new Node with no words is typed in, holds the Node pressed and not the one that moves onto its line', () => {
        const { state, pen, gestures, follow, held } = mapOf()
        // Line 1 is the new Node: leaving it takes it off the page, the Node it was made from is selected, and every line under it moves up.
        state.selected = 1
        state.editing = 1
        state.leaving = () => {
            state.selected = 0
            follow((line) => (line === 1 ? null : line > 1 ? line - 1 : line))
        }
        const down = pointerAt(10, 160, { node: 3 }, { shiftKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect([...pen.nodes].sort()).toEqual([0, 2])
        expect(held.size).toBe(0)
    })

    it('on the new Node with no words that is typed in holds nothing more: the Node is gone', () => {
        const { state, pen, gestures, follow } = mapOf()
        state.selected = 1
        state.editing = 1
        state.leaving = () => {
            state.selected = 0
            follow((line) => (line === 1 ? null : line > 1 ? line - 1 : line))
        }
        const down = pointerAt(10, 60, { node: 1 }, { shiftKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect([...pen.nodes]).toEqual([])
        expect(state.selected).toBe(0)
    })

    it('on one of two held Nodes leaves the other selected alone, with the pointer', () => {
        const { state, pen, gestures } = mapOf()
        pen.tool = 'lasso'
        pen.holdAll([1, 2], [])
        const down = pointerAt(10, 110, { node: 2 }, { ctrlKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['endEditing false', 'pen.letGo', 'setTool select', 'pick 1', 'focusMap'])
    })

    it('on a Pen Line holds the line with the selected Node', () => {
        const { state, pen, gestures } = mapOf()
        state.selected = 1
        const down = pointerAt(300, 500, {}, { metaKey: true })
        gestures.start(down, down.target as Element).up(false, down)
        expect([...pen.nodes]).toEqual([1])
        expect([...pen.picked]).toEqual(['line1'])
        expect(state.selected).toBeNull()
    })

    it('on empty canvas, or on a control of a Node’s own, adds nothing', () => {
        const { state, pen, gestures } = mapOf()
        state.selected = 1
        const empty = pointerAt(400, 300, {}, { shiftKey: true })
        gestures.start(empty, empty.target as Element).up(false, empty)
        expect([...pen.nodes]).toEqual([])
        // The press is the canvas's: it selects nothing.
        expect(state.selected).toBeNull()
    })
})

describe('a press with a tool in hand', () => {
    it('with the Connector tool is the Connector’s on a Node, and the canvas’s elsewhere', () => {
        const { state, pen, gestures } = mapOf()
        pen.tool = 'connect'
        const down = pointerAt(10, 60, { node: 1 })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['connectPress 1'])
        const empty = pointerAt(400, 300)
        gestures.start(empty, empty.target as Element).move({ x: 401, y: 302 }, empty)
        expect(state.calls.at(-1)).toBe('pan 1,2')
    })

    it('with the Connector tool is the Connector’s just outside a Node’s edge too, where an end is pinned from, and never on a control of the map’s own', () => {
        const { state, pen, gestures } = mapOf()
        pen.tool = 'connect'
        // Beans stands from 0, 50 to 100, 90: 6 past its right edge is still Beans.
        const beside = pointerAt(106, 70)
        gestures.start(beside, beside.target as Element).up(false, beside)
        expect(state.calls).toEqual(['connectPress 1'])
        const own = pointerAt(106, 70, { own: true })
        gestures.start(own, own.target as Element).move({ x: 107, y: 70 }, own)
        expect(state.calls.at(-1)).toBe('pan 1,0')
    })

    it('on the handle of a Connector’s end, with the pointer, is that end’s, whatever keys are held: the handle stands on a Node and is not the Node', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(100, 70, { link: 'link1', end: 'end', node: 1 })
        gestures.start(down, down.target as Element).up(true, down)
        expect(state.calls).toEqual(['pen.letGo', 'endPress link1 end'])
        const shift = pointerAt(100, 70, { link: 'link1', end: 'start', node: 1 }, { shiftKey: true })
        gestures.start(shift, shift.target as Element).up(true, shift)
        expect(state.calls.slice(2)).toEqual(['pen.letGo', 'endPress link1 start'])
    })

    it('a mouse moved over the map tells the Connector tool, with the tool in hand, and so does its leaving', () => {
        const { state, pen, gestures } = mapOf()
        gestures.hover(pointerAt(10, 60, { node: 1 }))
        pen.tool = 'connect'
        gestures.hover(pointerAt(10, 60, { node: 1 }))
        gestures.leave()
        expect(state.calls).toEqual(['hover select', 'hover connect', 'leave'])
    })

    it('with a pen tool is the tool’s own gesture', () => {
        const { state, pen, gestures } = mapOf()
        pen.tool = 'pen'
        const down = pointerAt(10, 60, { node: 1 })
        gestures.start(down, down.target as Element).up(true, down)
        expect(state.calls).toEqual(['pen.up'])
    })

    it('on a Connector, with the pointer, is the Connector’s', () => {
        const { state, gestures } = mapOf()
        const down = pointerAt(50, 20, { link: 'link1' })
        gestures.start(down, down.target as Element).up(false, down)
        expect(state.calls).toEqual(['pen.letGo', 'linkPress link1'])
    })
})

describe('a mouse over a Pen Line', () => {
    it('is over it with the pointer in hand, and not over a Node, with a tool in hand or off the line', () => {
        const { pen, gestures } = mapOf()
        expect(gestures.overLine(pointerAt(300, 500))).toBe(true)
        expect(gestures.overLine(pointerAt(300, 499))).toBe(false)
        expect(gestures.overLine(pointerAt(300, 500, { node: 1 }))).toBe(false)
        expect(gestures.overLine(pointerAt(300, 500, { own: true }))).toBe(false)
        pen.tool = 'lasso'
        expect(gestures.overLine(pointerAt(300, 500))).toBe(false)
    })
})
