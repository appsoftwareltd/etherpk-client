import { describe, expect, it } from 'vitest'

import { crossedChangesMessage, replacedEditsMessage } from './replaced-edits-copy'

describe('what a person is told when another write replaced what they typed', () => {
    it('says where the replaced text is kept, on a synced graph that kept it', () => {
        expect(replacedEditsMessage('Garden', 'server', true)).toBe(
            'Garden was changed on another device, and that change replaced the text typed on this device. The replaced text is kept in the Version history of Garden.',
        )
    })

    it('says what was replaced when nothing could be kept', () => {
        expect(replacedEditsMessage('Garden', 'server', false)).toBe(
            'Garden was changed on another device, and that change replaced the text typed on this device since Garden was last saved.',
        )
    })

    it('names a change made outside EtherPK on a Folder graph, which has no other device', () => {
        expect(replacedEditsMessage('Garden', 'filesystem', false)).toContain('was changed outside EtherPK')
    })

    it('says which text is shown when two devices each saved without the other device\'s change', () => {
        expect(crossedChangesMessage('Garden', true)).toBe(
            'Garden was changed on two devices, and neither device had the other device\'s change. The text typed last is shown. The other text is kept in the Version history of Garden.',
        )
        expect(crossedChangesMessage('Garden', false)).toBe(
            'Garden was changed on two devices, and neither device had the other device\'s change. The text typed last is shown.',
        )
    })
})
