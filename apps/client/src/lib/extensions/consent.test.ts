import { describe, expect, it } from 'vitest'

import type { ExtensionManifest } from '@appsoftwareltd/etherpk-extension-api'

import { createPersonSettings } from '#lib/person-settings/person-settings.js'

import { addedBy, agreementOf, askOf, consentLines, recordAgreement } from './consent'
import { memoryStorage } from './testing'

// What a release asks for, what the person agreed to, and what a newer release adds. Every name is invented.

const manifest = (fields: Partial<ExtensionManifest> = {}): ExtensionManifest => ({ id: 'orchard', displayName: 'Orchard', publisher: 'example', main: './dist/main.js', ...fields })
const settings = () => createPersonSettings(() => memoryStorage())

describe('what a release asks for', () => {
    it('is its hosts and permissions when it runs in frames', () => {
        expect(askOf(manifest({ isolation: 'frames', hosts: ['https://b.example.com', 'https://a.example.com'], permissions: ['sign-in', 'documents.read'] }))).toEqual({
            framed: true,
            hosts: ['https://a.example.com', 'https://b.example.com'],
            permissions: ['documents.read', 'sign-in'],
        })
    })

    it('is nothing more than its own Views and Commands when a release in frames names neither', () => {
        expect(askOf(manifest({ isolation: 'frames' }))).toEqual({ framed: true, hosts: [], permissions: [] })
    })

    it('is everything when the release runs in the page, whatever its manifest names', () => {
        expect(askOf(manifest({ hosts: ['https://a.example.com'], permissions: ['documents.read'] }))).toEqual({ framed: false, hosts: [], permissions: [] })
        expect(askOf(manifest({ isolation: 'shadow' })).framed).toBe(false)
    })
})

describe('what a person agreed to', () => {
    it('is everything while nothing is recorded: the consent a release in the page was installed under', () => {
        expect(agreementOf(settings(), 'orchard')).toBe('everything')
    })

    it('is what was recorded for the extension, and for no other', () => {
        const person = settings()
        recordAgreement(person, 'orchard', { framed: true, hosts: ['https://a.example.com'], permissions: ['documents.read'] })
        expect(agreementOf(person, 'orchard')).toEqual({ hosts: ['https://a.example.com'], permissions: ['documents.read'] })
        expect(agreementOf(person, 'meadow')).toBe('everything')
    })

    it('is everything after a release in the page was agreed to', () => {
        const person = settings()
        recordAgreement(person, 'orchard', { framed: true, hosts: [], permissions: [] })
        recordAgreement(person, 'orchard', { framed: false, hosts: [], permissions: [] })
        expect(agreementOf(person, 'orchard')).toBe('everything')
    })

    it('is nothing at all when what is recorded cannot be read, so the person is asked again', () => {
        const person = settings()
        person.set('extensions.agreed.orchard', '{"hosts":"https://a.example.com"}')
        expect(agreementOf(person, 'orchard')).toEqual({ hosts: [], permissions: [] })
        person.set('extensions.agreed.orchard', 'not json')
        expect(agreementOf(person, 'orchard')).toEqual({ hosts: [], permissions: [] })
    })

    it('is cleared with the extension', () => {
        const person = settings()
        recordAgreement(person, 'orchard', { framed: true, hosts: [], permissions: ['documents.read'] })
        recordAgreement(person, 'orchard', null)
        expect(person.get('extensions.agreed.orchard')).toBeUndefined()
    })
})

describe('what a release adds to what was agreed', () => {
    const agreed = { hosts: ['https://a.example.com', 'https://*.orchard.example'], permissions: ['documents.read' as const] }

    it('is nothing when it asks for the same or less', () => {
        expect(addedBy({ framed: true, hosts: ['https://a.example.com'], permissions: ['documents.read'] }, agreed)).toBeNull()
        expect(addedBy({ framed: true, hosts: [], permissions: [] }, agreed)).toBeNull()
    })

    it('is each host and permission not agreed to', () => {
        expect(addedBy({ framed: true, hosts: ['https://a.example.com', 'https://b.example.com'], permissions: ['documents.read', 'documents.write'] }, agreed)).toEqual({
            framed: true,
            hosts: ['https://b.example.com'],
            permissions: ['documents.write'],
        })
    })

    it('counts a host under an agreed wildcard as agreed, and a wildcard under an agreed host as new', () => {
        expect(addedBy({ framed: true, hosts: ['https://apples.orchard.example'], permissions: [] }, agreed)).toBeNull()
        expect(addedBy({ framed: true, hosts: ['https://deep.apples.orchard.example'], permissions: [] }, agreed)).toBeNull()
        expect(addedBy({ framed: true, hosts: ['https://orchard.example'], permissions: [] }, agreed)?.hosts).toEqual(['https://orchard.example'])
        expect(addedBy({ framed: true, hosts: ['https://*.example.com'], permissions: [] }, agreed)?.hosts).toEqual(['https://*.example.com'])
        expect(addedBy({ framed: true, hosts: ['https://a.example.com:8443'], permissions: [] }, agreed)?.hosts).toEqual(['https://a.example.com:8443'])
    })

    it('is nothing for a release in frames when everything was agreed to', () => {
        expect(addedBy({ framed: true, hosts: ['https://b.example.com'], permissions: ['location'] }, 'everything')).toBeNull()
    })

    it('is everything for a release in the page, unless everything was agreed to', () => {
        expect(addedBy({ framed: false, hosts: [], permissions: [] }, agreed)).toEqual({ framed: false, hosts: [], permissions: [] })
        expect(addedBy({ framed: false, hosts: [], permissions: [] }, 'everything')).toBeNull()
    })
})

describe('what the person is told a release can do', () => {
    it('names what a release in frames may read, change and reach', () => {
        expect(consentLines({ framed: true, hosts: ['https://www.example.com', 'https://*.example.org'], permissions: ['documents.read', 'documents.write', 'sign-in', 'clipboard.write', 'location'] })).toEqual([
            'Add its own views, commands and menu rows',
            'Read and change the documents in the graphs you open, except protected ones',
            'Connect to www.example.com and any site under example.org, and send them what it reads',
            'Ask you to sign in to another service',
            'Copy text to your clipboard',
            'Ask where you are',
        ])
    })

    it('leaves out what a release does not ask for', () => {
        expect(consentLines({ framed: true, hosts: [], permissions: ['documents.read'] })).toEqual([
            'Add its own views, commands and menu rows',
            'Read the documents in the graphs you open, except protected ones',
        ])
        expect(consentLines({ framed: true, hosts: ['https://a.example.com'], permissions: [] })).toEqual(['Add its own views, commands and menu rows', 'Connect to a.example.com'])
    })

    it('says writing alone as adding and changing text', () => {
        expect(consentLines({ framed: true, hosts: [], permissions: ['documents.write'] })[1]).toBe('Add and change text in the documents in the graphs you open, except protected ones')
    })

    it('keeps the words it had for a release that runs in the page', () => {
        expect(consentLines({ framed: false, hosts: [], permissions: [] })).toEqual([
            'Read and change the documents in the graphs you open, protected ones included',
            "Read every extension's settings, keys included",
            'Send what it reads to other websites',
            'Run Git as you, in the folders you gave the Git Bridge, while the Git Bridge is running',
        ])
    })
})
