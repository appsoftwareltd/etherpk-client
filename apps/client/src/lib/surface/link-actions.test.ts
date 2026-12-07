import { afterEach, describe, expect, it, vi } from 'vitest'

import { createContributionRegistry } from './contribution-registry'
import { type ClientLinkAction, type ClientLinkActions, hearLinkActions, linkActionsAt, listLinkActions, registerLinkActions } from './link-actions'

// The registrations behind the buttons an extension draws after links to a concept: what the
// editor reads from them, and what one extension's fault costs the others (nothing).

const target = { document: 'Garden', line: 0, concept: 'Flashcard', text: '- What do beans climb? [[Flashcard]]' }

function action(id: string, label = 'Review this Flashcard'): ClientLinkAction {
    return { id, icon: 'flashcards', label, run: () => {} }
}

function registration(overrides: Partial<ClientLinkActions> = {}): ClientLinkActions {
    return { concept: 'Flashcard', extensionName: 'Flashcards', actions: () => [action('flashcards.review')], subscribe: () => () => {}, ...overrides }
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('the link actions registry', () => {
    it('lists the registrations in the order they were added, and lets one go when it is taken back', () => {
        const registry = createContributionRegistry()
        const [first, second] = [registration(), registration({ concept: 'Kitchen' })]
        const stop = registerLinkActions(registry, 'flashcards.link-actions-1', first)
        registerLinkActions(registry, 'kitchen.link-actions-1', second)
        expect(listLinkActions(registry)).toEqual([first, second])
        stop()
        expect(listLinkActions(registry)).toEqual([second])
    })
})

describe('the buttons a registration answers', () => {
    it('are its answer, in order', () => {
        const buttons = [action('flashcards.review'), action('flashcards.add-answer', 'Add an answer')]
        expect(linkActionsAt(registration({ actions: () => buttons }), target)).toEqual(buttons)
    })

    it('are none when it throws, and the console names the extension', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const broken = registration({
            actions: () => {
                throw new Error('no answer')
            },
        })
        expect(linkActionsAt(broken, target)).toEqual([])
        expect(error.mock.calls[0][0]).toContain('Flashcards')
    })

    it('hold each id once: a second button under an id already answered is left out, and the console says so', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const first = action('flashcards.review')
        const other = action('flashcards.add-answer', 'Add an answer')
        const answered = linkActionsAt(registration({ actions: () => [first, action('flashcards.review', 'Preview this Flashcard'), other] }), target)
        expect(answered).toEqual([first, other])
        expect(error.mock.calls[0][0]).toContain('"flashcards.review"')
    })
})

describe("hearing a registration's changes", () => {
    it('calls the listener when the registration says its answers changed, until stopped', () => {
        let changed: () => void = () => {}
        const stopped = vi.fn()
        const heard = vi.fn()
        const stop = hearLinkActions(
            registration({
                subscribe: (listener) => {
                    changed = listener
                    return stopped
                },
            }),
            heard,
        )
        changed()
        expect(heard).toHaveBeenCalledOnce()
        stop()
        expect(stopped).toHaveBeenCalledOnce()
    })

    it('hears nothing from a registration whose subscribe throws, and the console names the extension', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const stop = hearLinkActions(
            registration({
                subscribe: () => {
                    throw new Error('not ready')
                },
            }),
            () => {},
        )
        expect(error.mock.calls[0][0]).toContain('Flashcards')
        expect(() => stop()).not.toThrow()
    })

    it('stops quietly for the caller when the way to stop throws, and the console names the extension', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const stop = hearLinkActions(
            registration({
                subscribe: () => () => {
                    throw new Error('already gone')
                },
            }),
            () => {},
        )
        expect(() => stop()).not.toThrow()
        expect(error.mock.calls[0][0]).toContain('Flashcards')
    })
})
