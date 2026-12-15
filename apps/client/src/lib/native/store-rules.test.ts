import { describe, expect, it } from 'vitest'
import type { ShellInfo } from '@appsoftwareltd/etherpk-native-bridge'
import { extensionsLeftOutOf, STORE_LEFT_OUT_EXTENSIONS, STORE_PLAN_TEXT, storeRulesOf } from './store-rules'

const info = (store?: string | null): ShellInfo => ({
    bridgeVersion: 1,
    platform: 'android',
    appVersion: '0.0.0',
    features: { watch: false, showInFileManager: false, print: true, signIn: true, updates: false, rememberPasscode: true, passkeys: false, defaultApp: false, extensionFrames: false },
    ...(store === undefined ? {} : { store: store as ShellInfo['store'] }),
})

const ISSUER = 'https://www.example.test'

describe('the store rules a Native App follows', () => {
    it('are none in a browser, and in an app downloaded directly', () => {
        expect(storeRulesOf(null, ISSUER)).toBe(null)
        expect(storeRulesOf(info(), ISSUER)).toBe(null)
        expect(storeRulesOf(info(null), ISSUER)).toBe(null)
    })

    it('are Google Play\'s in the Play build, naming the account site without its www', () => {
        expect(storeRulesOf(info('google-play'), ISSUER)).toEqual({ store: 'google-play', accountSite: 'example.test' })
        expect(storeRulesOf(info('google-play'), 'https://accounts.example.test')).toEqual({ store: 'google-play', accountSite: 'accounts.example.test' })
    })

    it('are followed for a store this page does not know, rather than selling there', () => {
        expect(storeRulesOf(info('another-store'), ISSUER)).toEqual({ store: 'another-store', accountSite: 'example.test' })
    })

    it('are none in a build with no account site, which has no Sync+ to sell', () => {
        expect(storeRulesOf(info('google-play'), null)).toBe(null)
    })
})

describe('what a store build says in place of an offer', () => {
    it('names the account site in each sentence and offers no price or Billing', () => {
        for (const text of Object.values(STORE_PLAN_TEXT).map((sentence) => sentence('example.test'))) {
            expect(text).toContain('example.test')
            expect(text).not.toMatch(/Billing|pricing|trial|£|\$|€/i)
        }
    })
})

describe('the Built-in Extensions an app from a store leaves out', () => {
    it('are none in a browser, and in an app downloaded directly', () => {
        expect(extensionsLeftOutOf(null)).toEqual([])
        expect(extensionsLeftOutOf(info())).toEqual([])
        expect(extensionsLeftOutOf(info(null))).toEqual([])
    })

    it('are Agent Chat in the Play build, and in a build for a store this page does not know', () => {
        expect(extensionsLeftOutOf(info('google-play'))).toEqual(['agent-chat'])
        expect(extensionsLeftOutOf(info('another-store'))).toEqual(['agent-chat'])
    })

    it('do not wait for an account site, which only what is said about Sync+ needs', () => {
        expect(storeRulesOf(info('google-play'), null)).toBe(null)
        expect(extensionsLeftOutOf(info('google-play'))).toEqual(['agent-chat'])
    })

    it('each name an extension the Client is built with, so a renamed one is not put back by its new id', () => {
        const manifests = import.meta.glob<{ etherpk?: { id?: string } }>('../../../../../extensions/*/package.json', { eager: true, import: 'default' })
        const ids = Object.values(manifests).map((manifest) => manifest.etherpk?.id)
        expect(ids.length).toBeGreaterThan(0)
        for (const id of STORE_LEFT_OUT_EXTENSIONS) expect(ids).toContain(id)
    })
})
