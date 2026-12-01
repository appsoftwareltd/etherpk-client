import { describe, expect, it } from 'vitest'
import type { ShellInfo } from '@appsoftwareltd/etherpk-native-bridge'
import { STORE_PLAN_TEXT, storeRulesOf } from './store-rules'

const info = (store?: string | null): ShellInfo => ({
    bridgeVersion: 1,
    platform: 'android',
    appVersion: '0.0.0',
    features: { watch: false, showInFileManager: false, print: true, signIn: true, updates: false, rememberPasscode: true, passkeys: false },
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
