import { describe, expect, it } from 'vitest'

import { createBacklinksWindow, type BacklinksWindowState, type WindowGroup } from './backlinks-window'

/** Groups of `refs` quoted lines each. */
const groups = (count: number, refs = 8): WindowGroup[] => Array.from({ length: count }, () => ({ refs: Array.from({ length: refs }) }))

/** A window over a hand-cranked frame clock. */
function harness(options: { page?: number; refsPerFrame?: number } = {}) {
    const frames = new Map<number, () => void>()
    let next = 1
    const changes: BacklinksWindowState[] = []
    const window = createBacklinksWindow({
        onChange: (state) => changes.push(state),
        requestFrame(callback) {
            frames.set(next, callback)
            return next++
        },
        cancelFrame: (handle) => frames.delete(handle),
        ...options,
    })
    /** Run the frames asked for so far; returns how many ran. */
    const frame = () => {
        const due = [...frames.values()]
        frames.clear()
        for (const callback of due) callback()
        return due.length
    }
    const settle = () => {
        let ran = 0
        while (frame() > 0) ran += 1
        return ran
    }
    return { window, frame, settle, changes, pending: () => frames.size }
}

describe('backlinks window', () => {
    it('wants the first 50 linking documents of a thousand, and draws some at once', () => {
        const { window, settle } = harness()
        window.setGroups(groups(1000))
        expect(window.state().wanted).toBe(50)
        expect(window.state().total).toBe(1000)
        // 40 lines to a frame, 8 to a group: five groups before the first frame.
        expect(window.state().drawn).toBe(5)
        settle()
        expect(window.state()).toEqual({ drawn: 50, wanted: 50, total: 1000 })
    })

    it('draws a frame at a time, never more than a frame of lines but for one big group', () => {
        const { window, frame } = harness()
        window.setGroups([...groups(3, 8), { refs: Array.from({ length: 300 }) }, ...groups(10, 8)])
        expect(window.state().drawn).toBe(3)
        frame()
        // The big group is never split, and it is drawn alone.
        expect(window.state().drawn).toBe(4)
        frame()
        expect(window.state().drawn).toBe(9)
    })

    it('Show 50 more wants another page, and Show all every group', () => {
        const { window, settle } = harness()
        window.setGroups(groups(130))
        settle()
        window.showMore()
        expect(window.state().wanted).toBe(100)
        settle()
        expect(window.state().drawn).toBe(100)
        window.showAll()
        expect(window.state().wanted).toBe(130)
        settle()
        expect(window.state()).toEqual({ drawn: 130, wanted: 130, total: 130 })
    })

    it('a short list is drawn whole and offers nothing more', () => {
        const { window, settle } = harness()
        window.setGroups(groups(3))
        settle()
        expect(window.state()).toEqual({ drawn: 3, wanted: 3, total: 3 })
        window.showMore()
        expect(window.state().wanted).toBe(3)
    })

    it('a refresh keeps what was asked for, and Show all takes in groups that arrive later', () => {
        const { window, settle } = harness()
        window.setGroups(groups(200))
        settle()
        window.showMore()
        settle()
        window.setGroups(groups(201))
        settle()
        expect(window.state()).toEqual({ drawn: 100, wanted: 100, total: 201 })
        window.showAll()
        settle()
        window.setGroups(groups(205))
        settle()
        expect(window.state()).toEqual({ drawn: 205, wanted: 205, total: 205 })
    })

    it('a shorter answer draws no more than it holds', () => {
        const { window, settle } = harness()
        window.setGroups(groups(80))
        settle()
        window.setGroups(groups(20))
        expect(window.state()).toEqual({ drawn: 20, wanted: 20, total: 20 })
    })

    it('stops drawing once destroyed', () => {
        const { window, pending } = harness()
        window.setGroups(groups(1000))
        expect(pending()).toBe(1)
        window.destroy()
        expect(pending()).toBe(0)
    })
})
