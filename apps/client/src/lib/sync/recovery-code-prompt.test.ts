import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelRecoveryCode, confirmRecoveryCode, getRecoveryCodePrompt, promptRecoveryCode, subscribeRecoveryCodePrompt } from './recovery-code-prompt'

const prompt = (overrides: Partial<Parameters<typeof promptRecoveryCode>[0]> = {}) => ({
    code: 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF',
    arrival: 'first' as const,
    serverOrigin: 'https://sync.example.com',
    commit: vi.fn(async () => {}),
    ...overrides,
})

afterEach(() => cancelRecoveryCode())

describe('the pending Recovery Code prompt', () => {
    it('hands the commit where the person chose to keep the code', async () => {
        for (const storage of ['saved', 'stored', undefined] as const) {
            const pending = prompt()
            promptRecoveryCode(pending)

            await confirmRecoveryCode(storage)

            expect(pending.commit).toHaveBeenCalledWith(storage)
        }
    })

    it('clears the prompt before the commit runs, and reports the commit failing', async () => {
        const failure = new Error('the write was refused')
        const then = vi.fn()
        const seen: Array<string | null> = []
        const pending = prompt({
            commit: vi.fn(async () => {
                seen.push(getRecoveryCodePrompt().code)
                throw failure
            }),
            then,
        })
        promptRecoveryCode(pending)

        await confirmRecoveryCode('stored')

        expect(seen).toEqual([null])
        expect(then).toHaveBeenCalledWith(failure)
    })

    it('cancels without committing', () => {
        const cancel = vi.fn()
        const pending = prompt({ arrival: 'regenerate', cancel })
        promptRecoveryCode(pending)

        cancelRecoveryCode()

        expect(cancel).toHaveBeenCalledOnce()
        expect(pending.commit).not.toHaveBeenCalled()
        expect(getRecoveryCodePrompt().code).toBeNull()
    })

    it('tells a subscriber the prompt as it is, and each change after', () => {
        const codes: Array<string | null> = []
        const stop = subscribeRecoveryCodePrompt((state) => codes.push(state.code))

        promptRecoveryCode(prompt({ storage: { keeper: 'EtherPK', current: null } }))
        cancelRecoveryCode()
        stop()

        expect(codes).toEqual([null, 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF', null])
    })
})
