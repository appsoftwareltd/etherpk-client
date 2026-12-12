import { describe, expect, it } from 'vitest'
import { storageChoiceCopy, storageStateCopy, storedCodeProblemCopy, storedCodeReadCopy } from './recovery-code-storage-copy'

describe('the words for where a Recovery Code is kept', () => {
    it('names EtherPK and its administrators on Managed Sync', () => {
        const copy = storageChoiceCopy('EtherPK')

        expect(copy.stored.label).toBe('EtherPK stores the Recovery Code')
        expect(copy.stored.text).toBe(
            'Every new device opens your synced graphs on sign in. EtherPK keeps the Recovery Code, so EtherPK administrators could read synced graph data if required to do so.',
        )
        expect(copy.saved.text).toBe(
            'You save the Recovery Code, and EtherPK does NOT keep a copy. IMPORTANT: If you lose the Recovery Code and every unlocked device, nobody can open your synced graphs for you.',
        )
    })

    it('names the server and its administrators on a self-hosted server, and never EtherPK', () => {
        const copy = storageChoiceCopy('sync.example.com')

        expect(copy.stored.label).toBe('sync.example.com stores the Recovery Code')
        expect(copy.stored.text).toContain('sync.example.com keeps the Recovery Code, so its administrators could read synced graph data if required to do so.')
        expect(copy.saved.text).toContain('and sync.example.com does NOT keep a copy.')
        expect(JSON.stringify(copy)).not.toContain('EtherPK')
    })

    it('gives each option a label and two sentences, and no more', () => {
        for (const keeper of ['EtherPK', 'sync.example.com']) {
            for (const option of Object.values(storageChoiceCopy(keeper))) {
                // The host has dots of its own: count the sentence ends, which are followed by a space or the end.
                expect(option.text.split(/\.(?:\s|$)/).filter(Boolean)).toHaveLength(2)
            }
        }
    })

    it('says where the code is kept now', () => {
        expect(storageStateCopy('stored', 'EtherPK')).toBe('EtherPK stores your Recovery Code.')
        expect(storageStateCopy('saved', 'EtherPK')).toBe('You keep your Recovery Code yourself.')
    })

    it('says when the stored code was last read, or that it never was', () => {
        expect(storedCodeReadCopy(null)).toBe('The stored Recovery Code has not been read yet.')
        expect(storedCodeReadCopy('2026-11-18T10:36:00.000Z', 'en-GB')).toMatch(/^The stored Recovery Code was last read on 18 Nov 2026, \d{2}:\d{2}\.$/)
    })

    it('says why a stored code did not unlock the device, and what to do', () => {
        expect(storedCodeProblemCopy('out-of-date', 'sync.example.com')).toBe(
            'The Recovery Code that sync.example.com stores no longer unlocks your Encryption Keys. Unlock from another device, or with the Recovery Code you saved last.',
        )
        expect(storedCodeProblemCopy('unavailable', 'sync.example.com')).toBe(
            'sync.example.com cannot open the Recovery Code it stores. Unlock from another device, or with a Recovery Code you saved.',
        )
    })
})
