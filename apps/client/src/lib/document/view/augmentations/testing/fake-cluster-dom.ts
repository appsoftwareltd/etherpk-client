/**
 * A stand-in for the few DOM calls the inline action cluster makes (`inline-actions.ts`), so its
 * presses are tested in Node: an element keeps its attributes, its children and its listeners, and
 * a test fires an event at it by name.
 */
import type { EditorView } from '@codemirror/view'

export type FakeEvent = Partial<Pick<MouseEvent, 'button' | 'detail' | 'timeStamp' | 'ctrlKey'>> & { key?: string }

export class FakeElement {
    className = ''
    type = ''
    innerHTML = ''
    isConnected = true
    dataset: Record<string, string> = {}
    readonly attrs = new Map<string, string>()
    readonly children: FakeElement[] = []
    private readonly listeners = new Map<string, ((event: unknown) => void)[]>()
    readonly classList = {
        toggle: (name: string, on: boolean) => {
            this.className = [...this.className.split(' ').filter((part) => part && part !== name), ...(on ? [name] : [])].join(' ')
        },
    }

    constructor(readonly tag: string) {}

    setAttribute(name: string, value: string): void {
        this.attrs.set(name, value)
    }

    getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null
    }

    appendChild<T extends FakeElement>(child: T): T {
        this.children.push(child)
        return child
    }

    addEventListener(type: string, listener: (event: unknown) => void): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
    }

    querySelectorAll(tag: string): FakeElement[] {
        return this.children.filter((child) => child.tag === tag)
    }

    /** Send an event to the element's listeners, and say whether one refused its default. */
    fire(type: string, event: FakeEvent = {}): { prevented: boolean } {
        const sent = { prevented: false }
        const full = {
            button: 0,
            ctrlKey: false,
            detail: 1,
            timeStamp: 0,
            ...event,
            preventDefault: () => {
                sent.prevented = true
            },
            stopPropagation: () => {},
        }
        for (const listener of this.listeners.get(type) ?? []) listener(full)
        return sent
    }
}

/** A document that makes {@link FakeElement}s: stub it as the global `document` before a cluster is built. */
export const fakeDocument = { createElement: (tag: string) => new FakeElement(tag) }

/** A view that takes the keyboard and nothing more, counting how often it was asked to. */
export function fakeView(extra: Partial<EditorView> = {}): EditorView & { focused: number } {
    const view = {
        focused: 0,
        focus() {
            view.focused += 1
        },
        dom: { ownerDocument: { addEventListener: () => {}, removeEventListener: () => {} } },
        ...extra,
    }
    return view as unknown as EditorView & { focused: number }
}
