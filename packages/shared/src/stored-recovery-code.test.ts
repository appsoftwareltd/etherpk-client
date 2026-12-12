import { describe, expect, it } from 'vitest'
import { isCanonicalRecoveryCode, vaultKeyWrapping, vaultKeyWrappingChanged } from './stored-recovery-code'

/** A vault container: family 1, the kind, the wrapped key's length, the wrapped key, the content. */
function container(kind: number, wrapped: number[], content: number[]): Uint8Array {
    return Uint8Array.from([1, kind, wrapped.length >> 8, wrapped.length & 255, ...wrapped, ...content])
}

describe('a Recovery Code in the form a Client writes it', () => {
    it('accepts the canonical form', () => {
        expect(isCanonicalRecoveryCode('EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF')).toBe(true)
    })

    it.each([
        ['lower case', 'epk1-4r9tn-0wxa2-jh6mk-p3vze-c58dqf'],
        ['no dashes', 'EPK14R9TN0WXA2JH6MKP3VZEC58DQF'],
        ['a letter the alphabet leaves out', 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQI'],
        ['a short last group', 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQ'],
        ['another prefix', 'EPK2-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF'],
        ['text after the code', 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF\n'],
    ])('refuses %s', (_, value) => {
        expect(isCanonicalRecoveryCode(value)).toBe(false)
    })

    it('refuses anything that is not text', () => {
        expect(isCanonicalRecoveryCode(null)).toBe(false)
        expect(isCanonicalRecoveryCode(42)).toBe(false)
    })
})

describe('the wrapped vault key inside a vault', () => {
    it('is the segment after the header, for a v2 and a v3 container', () => {
        expect(vaultKeyWrapping(container(3, [7, 8, 9], [1, 2]))).toEqual(Uint8Array.from([7, 8, 9]))
        expect(vaultKeyWrapping(container(5, [7, 8, 9], [1, 2]))).toEqual(Uint8Array.from([7, 8, 9]))
    })

    it('is null for a vault from before containers, a truncated one and an unknown kind', () => {
        expect(vaultKeyWrapping(Uint8Array.from([1, 1, 0, 0, 5]))).toBeNull()
        expect(vaultKeyWrapping(Uint8Array.from([1, 5, 0, 9, 1, 2]))).toBeNull()
        expect(vaultKeyWrapping(Uint8Array.from([1, 9, 0, 1, 1]))).toBeNull()
        expect(vaultKeyWrapping(Uint8Array.from([1, 5]))).toBeNull()
    })
})

describe('whether the Recovery Code changed between two vaults', () => {
    it('is false when only the content changed', () => {
        expect(vaultKeyWrappingChanged(container(5, [7, 8, 9], [1, 2]), container(5, [7, 8, 9], [3, 4, 5]))).toBe(false)
    })

    it('is false when a v2 vault was written again as v3 with the same wrapping', () => {
        expect(vaultKeyWrappingChanged(container(3, [7, 8, 9], [1]), container(5, [7, 8, 9], [1]))).toBe(false)
    })

    it('is true when the wrapping changed, by a byte or in length', () => {
        expect(vaultKeyWrappingChanged(container(5, [7, 8, 9], [1]), container(5, [7, 8, 0], [1]))).toBe(true)
        expect(vaultKeyWrappingChanged(container(5, [7, 8, 9], [1]), container(5, [7, 8], [1]))).toBe(true)
    })

    it('is true when either vault cannot be read, so a stored code is never kept on a guess', () => {
        expect(vaultKeyWrappingChanged(Uint8Array.from([1, 1, 0, 0]), container(5, [7], [1]))).toBe(true)
        expect(vaultKeyWrappingChanged(container(5, [7], [1]), Uint8Array.from([9]))).toBe(true)
    })
})
