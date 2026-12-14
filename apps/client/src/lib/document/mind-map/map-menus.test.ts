import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { TextChange } from '../types'
import { MapMenus, type MenusHost } from './map-menus'
import type { MapMenuTarget } from './mind-map-commands'
import { nodeTree } from './node-tree'

// The menu itself is the app's: a test reads what the map raised it on.
const openContextMenu = vi.hoisted(() => vi.fn())
vi.mock('#lib/surface/context-menu-store.js', () => ({ openContextMenu }))

const PAGE = ['- Garden', '  - Beans ^b2n6d', '    - Runner', '  - Peas']

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

/** A right-click at `x`, `y` on a Node, a Connector, the Branch Line to a Node, a control of the map's own, or empty canvas. */
function rightClick(x: number, y: number, on: { node?: number; link?: string; branch?: number; own?: boolean } = {}) {
    const event = {
        clientX: x + 100,
        clientY: y + 50,
        prevented: false,
        preventDefault: () => void (event.prevented = true),
        target: {
            closest(selector: string) {
                if (selector === '[data-node]') return on.node === undefined ? null : { dataset: { node: String(on.node) } }
                if (selector === '[data-link]') return on.link === undefined ? null : { dataset: { link: on.link } }
                if (selector === '[data-branch-line]') return on.branch === undefined ? null : { dataset: { branchLine: String(on.branch) } }
                return on.own ? {} : null
            },
        },
    }
    return event as unknown as MouseEvent & { prevented: boolean }
}

/** A map of PAGE, its View 100px right of the screen's edge and 50px down, with what the menus ask of the map recorded. */
function mapOf() {
    const calls: string[] = []
    const say = (call: string) => void calls.push(call)
    const state = { lines: [...PAGE], locked: false, nameable: true }
    const page = {
        get locked() {
            return state.locked
        },
        placed: new Map<number, { x: number; y: number }>(),
        write: (make: (lines: string[]) => TextChange[]) => {
            state.lines = apply(state.lines, make([...state.lines]))
            say('write')
        },
    }
    const canvas = {
        local: (event: MouseEvent) => ({ x: event.clientX - 100, y: event.clientY - 50 }),
        toMap: (at: { x: number; y: number }): [number, number] => [at.x * 2, at.y * 2],
        fit: () => say('fit'),
    }
    const folds = { folded: new Set<number>(), toggle: (node: { line: number }) => say(`toggleFold ${node.line}`) }
    const nodes = {
        selected: null as number | null,
        get selectedNode() {
            return this.selected === null ? null : (nodeTree(state.lines).byLine.get(this.selected) ?? null)
        },
        get picked(): number | null {
            return this.selected
        },
        set picked(line: number | null) {
            this.selected = line
            say(`pick ${line}`)
        },
        colouringOn: null as number | null,
        pickingIconOn: null as number | null,
        pickIcon: (line: number) => say(`pickIcon ${line}`),
        startEditing: async (line: number) => say(`startEditing ${line}`),
        endEditing: (focusMap?: boolean) => say(`endEditing ${focusMap}`),
        next: (under: boolean) => say(`next ${under}`),
        resetPosition: () => say('resetPosition'),
        remove: () => say('remove'),
        newNode: (at?: { x: number; y: number }) => say(`newNode ${at?.x},${at?.y}`),
    }
    const pen = {
        tool: 'select' as 'select' | 'lasso' | 'pen',
        picked: new Set<string>() as ReadonlySet<string>,
        letGo() {
            say('pen.letGo')
            this.picked = new Set()
        },
        /** The one Pen Line of this map lies along y = 500 of the map. */
        lineAt: (at: readonly [number, number]) => (at[1] === 500 ? { id: 'line1' } : null) as ReturnType<MapMenus['pen']['lineAt']>,
        stackPicked: (to: 'front' | 'back') => say(`pen.stackPicked ${to}`),
        duplicatePicked: () => say('pen.duplicatePicked'),
    }
    const connector = {
        picked: null as string | null,
        labelDraft: null as string | null,
        action: (action: string) => say(`connector.action ${action}`),
        is: { dashed: () => true } as Record<string, () => boolean>,
        connectFromSelected: () => say('connectFromSelected'),
    }
    const clipboard = {
        copyFromMenu: async (cut: boolean) => say(`copyFromMenu ${cut}`),
        pasteFromMenu: async (at?: { x: number; y: number }) => say(`pasteFromMenu ${at ? `${at.x},${at.y}` : ''}`),
        duplicateHeld: () => say('duplicateHeld'),
    }
    const uploads = { attachWithDialog: (landing: { line: number | null; at?: { x: number; y: number } }) => say(`attach ${JSON.stringify(landing)}`) }
    const host: MenusHost = {
        setTool: (tool) => {
            pen.tool = tool as typeof pen.tool
            say(`setTool ${tool}`)
        },
        nameable: () => state.nameable,
        removeHeld: () => say('removeHeld'),
    }
    const menus = new MapMenus(host, page, canvas, folds, nodes, pen, connector, clipboard, uploads)
    /** The menu raised by `event`: what it is on, and where on screen. */
    const raise = (event: MouseEvent) => {
        menus.onContextMenu(event)
        return openContextMenu.mock.lastCall as [MapMenuTarget, number, number] | undefined
    }
    return { state, calls, page, folds, nodes, pen, connector, raise }
}

beforeEach(() => openContextMenu.mockReset())

describe('the menu a right-click raises on a map', () => {
    it('on a Node is the Node’s, at the pointer: the Node is picked before the Node being typed in is left, with the pointer in hand', () => {
        const { calls, connector, raise } = mapOf()
        connector.picked = 'link1'
        const event = rightClick(10, 60, { node: 1 })
        const [target, x, y] = raise(event)!
        expect(target.kind).toBe('mindmap.node')
        expect([x, y]).toEqual([110, 110])
        expect(calls).toEqual(['setTool select', 'pen.letGo', 'pick 1', 'endEditing false'])
        expect(connector.picked).toBeNull()
        expect(event.prevented).toBe(true)
    })

    it('on a Connector is the Connector’s, which is selected in place of any Node', () => {
        const { nodes, connector, raise } = mapOf()
        nodes.selected = 1
        connector.labelDraft = 'to'
        const [target] = raise(rightClick(50, 20, { link: 'link1' }))!
        expect(target.kind).toBe('mindmap.connector')
        expect(nodes.selected).toBeNull()
        expect(connector).toMatchObject({ picked: 'link1', labelDraft: null })
        expect(target.is('dashed')).toBe(true)
        expect(target.is('curved')).toBe(false)
    })

    it('on a Branch Line is the menu of the Node at its child end, which is selected: with a tool in hand it is the canvas’s', () => {
        const { calls, nodes, pen, raise } = mapOf()
        const [target] = raise(rightClick(60, 70, { branch: 3 }))!
        expect(target.kind).toBe('mindmap.node')
        expect(nodes.selected).toBe(3)
        expect(calls).toEqual(['endEditing false', 'setTool select', 'pen.letGo', 'pick 3', 'endEditing false'])
        nodes.selected = null
        pen.tool = 'lasso'
        expect(raise(rightClick(60, 70, { branch: 3 }))![0].kind).toBe('mindmap.canvas')
        expect(nodes.selected).toBeNull()
    })

    it('on a Pen Line is the lines’: the line is picked, unless it is held already with others', () => {
        const { pen, raise } = mapOf()
        const [target] = raise(rightClick(30, 250))!
        expect(target.kind).toBe('mindmap.ink')
        expect([...pen.picked]).toEqual(['line1'])

        const held = mapOf()
        held.pen.picked = new Set(['line1', 'line2'])
        held.raise(rightClick(30, 250))
        expect([...held.pen.picked]).toEqual(['line1', 'line2'])
    })

    it('on a Pen Line with a pen tool in hand is the canvas’s', () => {
        const { pen, raise } = mapOf()
        pen.tool = 'pen'
        expect(raise(rightClick(30, 250))![0].kind).toBe('mindmap.canvas')
    })

    it('is left to the browser on a control of the map’s own, and on a page the map does not draw', () => {
        const own = mapOf()
        const event = rightClick(10, 60, { node: 1, own: true })
        expect(own.raise(event)).toBeUndefined()
        expect(event.prevented).toBe(false)

        const locked = mapOf()
        locked.state.locked = true
        expect(locked.raise(rightClick(400, 300))).toBeUndefined()
        expect(locked.calls).toEqual([])
    })
})

describe('a row of a Node’s menu', () => {
    /** The menu of the Node on line 1, with the calls made to raise it forgotten. */
    function nodeMenu() {
        const map = mapOf()
        const [target] = map.raise(rightClick(10, 60, { node: 1 }))!
        map.calls.length = 0
        return { ...map, target }
    }

    it.each([
        ['edit', 'startEditing 1'],
        ['under', 'next true'],
        ['attach', 'attach {"line":1}'],
        ['connect', 'connectFromSelected'],
        ['fold', 'toggleFold 1'],
        ['reset', 'resetPosition'],
        ['copy', 'copyFromMenu false'],
        ['cut', 'copyFromMenu true'],
        ['paste', 'pasteFromMenu '],
        ['duplicate', 'duplicateHeld'],
        ['delete', 'remove'],
    ])('%s acts on the selected Node', (action, call) => {
        const { calls, target } = nodeMenu()
        target.run(action)
        expect(calls).toEqual([call])
    })

    it('Colour opens the colours on the Node’s bar', () => {
        const { nodes, target } = nodeMenu()
        nodes.pickingIconOn = 1
        target.run('colour')
        expect(nodes.colouringOn).toBe(1)
        expect(nodes.pickingIconOn).toBeNull()
    })

    it('Icon opens the icons to choose from, for the Node', () => {
        const { calls, target } = nodeMenu()
        target.run('icon')
        expect(calls).toEqual(['pickIcon 1'])
    })

    it('Bring to front writes the Node’s place in the stack, and says so when its bullet can carry no id', () => {
        const front = nodeMenu()
        front.target.run('front')
        expect(front.calls).toEqual(['write'])
        expect(front.state.lines.some((line) => line.includes('stack:') && line.includes('b2n6d'))).toBe(true)

        const picture = nodeMenu()
        picture.state.nameable = false
        picture.target.run('back')
        expect(picture.calls).toEqual([])
        expect(picture.state.lines).toEqual(PAGE)
    })

    it('says what is so of the Node: Nodes under it, folded, put by hand', () => {
        const { page, folds, target } = nodeMenu()
        expect([target.is('parent'), target.is('folded'), target.is('placed')]).toEqual([true, false, false])
        folds.folded.add(1)
        page.placed.set(1, { x: 0, y: 0 })
        expect([target.is('folded'), target.is('placed')]).toEqual([true, true])
    })

    it('does nothing once no Node is selected', () => {
        const { calls, nodes, target } = nodeMenu()
        nodes.selected = null
        target.run('delete')
        expect(calls).toEqual([])
    })
})

describe('a row of the canvas’s menu', () => {
    it('acts at the point of the map the menu was raised at: a Node’s left edge, half way down it', () => {
        const { calls, raise } = mapOf()
        // 200, 150 of the View is 400, 300 of this map.
        const [target] = raise(rightClick(200, 150))!
        target.run('new')
        target.run('paste')
        target.run('attach')
        target.run('fit')
        expect(calls).toEqual(['endEditing false', 'newNode 400,300', 'pasteFromMenu 384,280', 'attach {"line":null,"at":{"x":384,"y":280}}', 'fit'])
    })
})

describe('a row of the Pen Lines’ menu', () => {
    it('stacks, copies or removes what is held', () => {
        const { calls, raise } = mapOf()
        const [target] = raise(rightClick(30, 250))!
        calls.length = 0
        for (const action of ['front', 'back', 'duplicate', 'delete']) target.run(action)
        expect(calls).toEqual(['pen.stackPicked front', 'pen.stackPicked back', 'pen.duplicatePicked', 'removeHeld'])
    })
})
