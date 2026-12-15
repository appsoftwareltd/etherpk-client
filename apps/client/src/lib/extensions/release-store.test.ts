import { describe, expect, it } from 'vitest'

import { releaseStoreOriginOf } from './release-store'

const app = { native: true, extensionFrames: true, syncServer: null, shellReleaseStore: undefined, builtWebClient: 'https://app.example.test' } as const

describe('releaseStoreOriginOf', () => {
    it('is the page’s own server in a browser', () => {
        expect(releaseStoreOriginOf({ ...app, native: false })).toBe('')
    })

    it('is the web Client a published app was built with', () => {
        expect(releaseStoreOriginOf(app)).toBe('https://app.example.test')
    })

    it('is the web Client an organisation set beside its own Sync Server, and none when it set none', () => {
        expect(releaseStoreOriginOf({ ...app, syncServer: 'https://sync.example.test', shellReleaseStore: 'https://notes.example.test' })).toBe('https://notes.example.test')
        expect(releaseStoreOriginOf({ ...app, syncServer: 'https://sync.example.test', shellReleaseStore: null })).toBeNull()
        expect(releaseStoreOriginOf({ ...app, syncServer: 'https://sync.example.test' })).toBeNull()
    })

    it('is none in an app built with no web Client, or whose shell keeps no frame pages', () => {
        expect(releaseStoreOriginOf({ ...app, builtWebClient: null })).toBeNull()
        expect(releaseStoreOriginOf({ ...app, extensionFrames: false })).toBeNull()
    })
})
