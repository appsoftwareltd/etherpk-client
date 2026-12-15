import { describe, expect, it } from 'vitest'
import { directoryOffWords } from './directory-off-words'

describe('directoryOffWords', () => {
    it('says in an app with no Release Store why it installs nothing, and where an extension does run', () => {
        expect(directoryOffWords(true)).toEqual({
            pending: "This app has no EtherPK web address to install extensions from, so it can't be installed here. It runs when you use EtherPK in a browser.",
            listing: "This app has no EtherPK web address to install extensions from. Use EtherPK in a browser to install one.",
        })
    })

    it('keeps the words for a deployment with no Directory set, where the cause is the deployment', () => {
        expect(directoryOffWords(false)).toEqual({
            pending: "This EtherPK has no Extension Directory, so it can't be installed here.",
            listing: 'This EtherPK has no Extension Directory, so there are no other extensions to install.',
        })
    })
})
