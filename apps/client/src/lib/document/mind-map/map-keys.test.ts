import { describe, expect, it } from 'vitest'

import { isRedo, isUndo, type KeysHost, MapKeys } from './map-keys'
import type { MapPage } from './map-page.svelte'
import { nodeTree } from './node-tree'

const PAGE = ['- Garden', '  - Beans', '    - Runner', '    - Broad', '  - Peas', '- Shed']

/** A key pressed on the map: with the modifiers held, and inside what `on` names (a selector each, as the map asks for them). */
function press(key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}, on: string[] = []) {
    const event = {
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        ...mods,
        prevented: false,
        stopped: false,
        target: { closest: (selector: string) => (selector.split(',').some((each) => on.includes(each.trim())) ? {} : null) },
        preventDefault: () => void (event.prevented = true),
        stopPropagation: () => void (event.stopped = true),
    }
    return event as unknown as KeyboardEvent & { prevented: boolean; stopped: boolean }
}

/** A map of PAGE with every Node drawn but those under a folded one, and each thing the keys ask of the View recorded. */
function mapOf() {
    const tree = nodeTree(PAGE)
    const calls: string[] = []
    const say = (call: string) => void calls.push(call)
    const pen = {
        tool: 'select' as 'select' | 'lasso' | 'pen',
        holds: false,
        letGo: () => say('pen.letGo'),
        holdAll: (nodes: Iterable<number>, inks: Iterable<string>) => say(`pen.holdAll ${[...nodes].join(',')} | ${[...inks].join(',')}`),
    }
    const connector = {
        picked: null as string | null,
        labelDraft: null as string | null,
        from: null as number | null,
        removePicked: () => say('connector.removePicked'),
    }
    const page = { locked: false, ink: { inks: [{ id: 'line1' }, { id: 'line2' }], lost: [] } as unknown as MapPage['ink'], tree }
    const canvas = {
        shown: tree.nodes,
        boxes: new Map(tree.nodes.map((node) => [node.line, { x: 0, y: node.line * 50, w: 100, h: 40 }])),
        reveal: (line: number) => say(`reveal ${line}`),
    }
    const folds = { folded: new Set<number>() }
    const nodes = {
        editing: null as number | null,
        /** Every Node of PAGE is drawn, so the Node picked is the Node selected. */
        selected: null as number | null,
        get picked(): number | null {
            return this.selected
        },
        set picked(line: number | null) {
            this.selected = line
            say(`pick ${line}`)
        },
        undo: (redo = false) => say(`undo ${redo}`),
        next: (under: boolean) => say(`next ${under}`),
        remove: () => say('remove'),
        startEditing: async (line: number, replace?: string) => say(`startEditing ${line}${replace === undefined ? '' : ` ${replace}`}`),
        endEditing: () => say('endEditing'),
        colouringOn: null as number | null,
        pickingIconOn: null as number | null,
        backToNode: () => say('backToNode'),
    }
    const host: KeysHost = {
        removeHeld: () => say('removeHeld'),
        focusMap: () => say('focusMap'),
        focusBar: () => say('focusBar'),
        setTool: (tool) => {
            pen.tool = tool as typeof pen.tool
            say(`setTool ${tool}`)
        },
    }
    const clipboard = { duplicateHeld: () => say('duplicateHeld') }
    const pointer = { cancel: () => say('cancelPress') }
    /** What a test sets of the map, and reads back: the Node selected or typed in, the page locked, a Node folded, and the calls made. */
    const state = {
        calls,
        folded: folds.folded,
        get selected() {
            return nodes.selected
        },
        set selected(line: number | null) {
            nodes.selected = line
        },
        set editing(line: number | null) {
            nodes.editing = line
        },
        get colouring() {
            return nodes.colouringOn
        },
        set colouring(line: number | null) {
            nodes.colouringOn = line
        },
        get pickingIcon() {
            return nodes.pickingIconOn
        },
        set pickingIcon(line: number | null) {
            nodes.pickingIconOn = line
        },
        set locked(locked: boolean) {
            page.locked = locked
        },
    }
    return { state, pen, connector, keys: new MapKeys(host, page, canvas, folds, nodes, pen, connector, clipboard, pointer) }
}

describe('keys on the selected Node', () => {
    it.each([
        ['Enter', 'next false'],
        ['Tab', 'next true'],
        ['Backspace', 'remove'],
        ['Delete', 'remove'],
        ['F2', 'startEditing 1'],
    ])('%s is the Node’s own, and the browser’s no more', (key, call) => {
        const { state, keys } = mapOf()
        state.selected = 1
        const event = press(key)
        keys.onMapKey(event)
        expect(state.calls).toEqual([call])
        expect(event.prevented).toBe(true)
    })

    it('a letter is typed over the Node’s words, and a space is not', () => {
        const { state, keys } = mapOf()
        state.selected = 4
        keys.onMapKey(press('p'))
        expect(state.calls).toEqual(['startEditing 4 p'])
        const space = press(' ')
        keys.onMapKey(space)
        expect(state.calls).toHaveLength(1)
        expect(space.prevented).toBe(false)
    })

    it('a key held with Ctrl, Alt or Cmd is never the Node’s, nor is one of its keys with Shift', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        for (const event of [press('Backspace', { ctrlKey: true }), press('ArrowLeft', { altKey: true }), press('Enter', { metaKey: true }), press('Tab', { shiftKey: true })]) {
            keys.onMapKey(event)
            expect(event.prevented).toBe(false)
        }
        expect(state.calls).toEqual([])
    })

    it('with no Node selected, a Node’s key is left to the browser', () => {
        const { state, keys } = mapOf()
        const event = press('Enter')
        keys.onMapKey(event)
        expect(state.calls).toEqual([])
        expect(event.prevented).toBe(false)
    })

    it('the arrows walk the tree as it is drawn', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        keys.onMapKey(press('ArrowRight'))
        expect(state.selected).toBe(2)
        keys.onMapKey(press('ArrowDown'))
        expect(state.selected).toBe(3)
        keys.onMapKey(press('ArrowUp'))
        expect(state.selected).toBe(2)
        keys.onMapKey(press('ArrowLeft'))
        expect(state.selected).toBe(1)
        keys.onMapKey(press('ArrowDown'))
        expect(state.selected).toBe(4)
        expect(state.calls.filter((call) => call.startsWith('reveal'))).toEqual(['reveal 2', 'reveal 3', 'reveal 2', 'reveal 1', 'reveal 4'])
    })

    it('Right does not go into a folded Node, and an arrow with nowhere to go stays put', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        state.folded.add(1)
        keys.onMapKey(press('ArrowRight'))
        state.selected = 0
        keys.onMapKey(press('ArrowLeft'))
        keys.onMapKey(press('ArrowUp'))
        expect(state.calls).toEqual([])
    })
})

describe('keys on the map', () => {
    it('Escape lets go of everything in one press: the press in hand, the selection, the Connector, what the lasso holds and the tool', () => {
        const { state, pen, connector, keys } = mapOf()
        state.selected = 1
        pen.tool = 'lasso'
        Object.assign(connector, { picked: 'link1', labelDraft: 'to', from: 4 })
        const event = press('Escape')
        keys.onMapKey(event)
        expect(state.calls).toEqual(['cancelPress', 'pick null', 'pen.letGo', 'setTool select'])
        expect(connector).toMatchObject({ picked: null, labelDraft: null, from: null })
        expect(event.prevented).toBe(true)
    })

    it('Escape with the pointer in hand leaves the tool as it is', () => {
        const { state, keys } = mapOf()
        keys.onMapKey(press('Escape'))
        expect(state.calls).toEqual(['cancelPress', 'pick null', 'pen.letGo'])
    })

    it('Ctrl+Z undoes, and Ctrl+Shift+Z and Ctrl+Y redo, with Cmd as well', () => {
        const { state, keys } = mapOf()
        keys.onMapKey(press('z', { ctrlKey: true }))
        keys.onMapKey(press('Z', { ctrlKey: true, shiftKey: true }))
        keys.onMapKey(press('y', { ctrlKey: true }))
        keys.onMapKey(press('z', { metaKey: true }))
        expect(state.calls).toEqual(['undo false', 'undo true', 'undo true', 'undo false'])
    })

    it('Ctrl+A holds every Node drawn and every Pen Line with the lasso, and nothing on a page the map does not draw', () => {
        const { state, keys } = mapOf()
        keys.onMapKey(press('a', { ctrlKey: true }))
        expect(state.calls).toEqual(['setTool lasso', 'pen.holdAll 0,1,2,3,4,5 | line1,line2'])

        const locked = mapOf()
        locked.state.locked = true
        const event = press('a', { ctrlKey: true })
        locked.keys.onMapKey(event)
        expect(locked.state.calls).toEqual([])
        // Still the map's key: the browser does not select the page's words behind the notice.
        expect(event.prevented).toBe(true)
    })

    it('Ctrl+D copies what is held', () => {
        const { state, keys } = mapOf()
        keys.onMapKey(press('d', { ctrlKey: true }))
        expect(state.calls).toEqual(['duplicateHeld'])
    })

    it('Delete removes what the lasso holds before it is the Connector’s or the Node’s', () => {
        const { state, pen, connector, keys } = mapOf()
        state.selected = 1
        connector.picked = 'link1'
        pen.holds = true
        keys.onMapKey(press('Delete'))
        expect(state.calls).toEqual(['removeHeld'])
    })

    it('Delete removes the selected Connector', () => {
        const { state, connector, keys } = mapOf()
        connector.picked = 'link1'
        keys.onMapKey(press('Backspace'))
        expect(state.calls).toEqual(['connector.removePicked'])
    })

    it('a key in a field of the map’s, or while a Node is typed in, is not the map’s', () => {
        const field = mapOf()
        field.state.selected = 1
        const typed = press('Delete', {}, ['input'])
        field.keys.onMapKey(typed)
        expect(field.state.calls).toEqual([])
        expect(typed.prevented).toBe(false)

        const editing = mapOf()
        editing.state.selected = 1
        editing.state.editing = 1
        editing.keys.onMapKey(press('Delete', {}, ['button']))
        editing.keys.onMapKey(press('Escape', {}, ['.mm-editor']))
        expect(editing.state.calls).toEqual([])
    })

    it('while a Node is typed in, Escape on a button of its bar closes the colours and takes the keyboard back to its words', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        state.editing = 1
        state.colouring = 1
        const escape = press('Escape', {}, ['button'])
        keys.onMapKey(escape)
        expect(state.calls).toEqual(['backToNode'])
        expect(state.colouring).toBeNull()
        expect(escape.prevented).toBe(true)
    })

    it('Enter or Space on a button presses the button, and any other key there is the map’s still', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        const enter = press('Enter', {}, ['button'])
        keys.onMapKey(enter)
        keys.onMapKey(press(' ', {}, ['button']))
        expect(state.calls).toEqual([])
        expect(enter.prevented).toBe(false)
        keys.onMapKey(press('Delete', {}, ['button']))
        expect(state.calls).toEqual(['remove'])
    })

    it('a key on a player is the player’s', () => {
        const { state, keys } = mapOf()
        state.selected = 1
        keys.onMapKey(press('Delete', {}, ['.gk-media']))
        expect(state.calls).toEqual([])
    })
})

describe('keys in the Node being typed in', () => {
    it('Tab makes a Node under it, and Shift+Tab takes the keyboard to the Node’s bar: neither reaches the editor or the browser', () => {
        const { state, keys } = mapOf()
        const tab = press('Tab')
        keys.onEditorKey(tab)
        expect(state.calls).toEqual(['next true'])
        expect([tab.prevented, tab.stopped]).toEqual([true, true])
        const back = press('Tab', { shiftKey: true })
        keys.onEditorKey(back)
        expect(state.calls).toEqual(['next true', 'focusBar'])
        expect([back.prevented, back.stopped]).toEqual([true, true])
    })

    it('Escape leaves the Node', () => {
        const { state, keys } = mapOf()
        const event = press('Escape')
        keys.onEditorKey(event)
        expect(state.calls).toEqual(['endEditing'])
        expect(event.stopped).toBe(true)
    })

    it('Escape closes what is open over the Node first, the colours and then the icons, and only then leaves it', () => {
        const { state, keys } = mapOf()
        state.editing = 3
        state.colouring = 3
        state.pickingIcon = 3
        keys.onEditorKey(press('Escape'))
        expect([state.colouring, state.pickingIcon]).toEqual([null, 3])
        keys.onEditorKey(press('Escape'))
        expect([state.colouring, state.pickingIcon]).toEqual([null, null])
        expect(state.calls).toEqual([])
        keys.onEditorKey(press('Escape'))
        expect(state.calls).toEqual(['endEditing'])
    })

    it('Escape leaves the Node at once when the colours or the icons open are another Node’s, and closes them', () => {
        const { state, keys } = mapOf()
        state.editing = 3
        state.colouring = 5
        state.pickingIcon = 6
        keys.onEditorKey(press('Escape'))
        expect(state.calls).toEqual(['endEditing'])
        expect([state.colouring, state.pickingIcon]).toEqual([null, null])
    })

    it('Undo reaches the whole page, and the Node is typed in still when it is still there', () => {
        const still = mapOf()
        still.state.selected = 2
        still.keys.onEditorKey(press('z', { ctrlKey: true }))
        expect(still.state.calls).toEqual(['undo false', 'startEditing 2'])

        const gone = mapOf()
        gone.keys.onEditorKey(press('y', { ctrlKey: true }))
        expect(gone.state.calls).toEqual(['undo true', 'focusMap'])
    })

    it('any other key is the editor’s', () => {
        const { state, keys } = mapOf()
        const event = press('Enter')
        keys.onEditorKey(event)
        expect(state.calls).toEqual([])
        expect([event.prevented, event.stopped]).toEqual([false, false])
    })
})

describe('Undo and Redo', () => {
    it('are Ctrl or Cmd with Z, Shift for Redo, and Ctrl+Y: never with Alt', () => {
        expect(isUndo(press('z', { ctrlKey: true }))).toBe(true)
        expect(isUndo(press('z', { ctrlKey: true, altKey: true }))).toBe(false)
        expect(isUndo(press('z'))).toBe(false)
        expect(isRedo(press('z', { ctrlKey: true }))).toBe(false)
        expect(isRedo(press('z', { metaKey: true, shiftKey: true }))).toBe(true)
        expect(isRedo(press('y', { ctrlKey: true }))).toBe(true)
    })
})
