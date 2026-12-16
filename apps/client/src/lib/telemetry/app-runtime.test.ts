import { describe, expect, it } from 'vitest'

import { appRuntime, type RuntimeFacts } from './app-runtime'
import { checkUsageEvent } from './usage-catalogue'

describe('appRuntime', () => {
    it('tells a browser tab from a web app installed from the browser', () => {
        expect(appRuntime({ platform: null, store: null, standalone: false })).toBe('browser')
        expect(appRuntime({ platform: null, store: null, standalone: true })).toBe('web-app')
    })

    it('names the Android app by where it came from', () => {
        expect(appRuntime({ platform: 'android', store: 'google-play', standalone: true })).toBe('android-play')
        expect(appRuntime({ platform: 'android', store: null, standalone: true })).toBe('android-direct')
    })

    it('names the desktop app by its system', () => {
        expect(appRuntime({ platform: 'windows', store: null, standalone: false })).toBe('windows')
        expect(appRuntime({ platform: 'macos', store: null, standalone: false })).toBe('macos')
        expect(appRuntime({ platform: 'linux', store: null, standalone: false })).toBe('linux')
    })

    it('gives, for every combination of facts, a value app_opened may carry', () => {
        const platforms: RuntimeFacts['platform'][] = [null, 'android', 'windows', 'macos', 'linux']
        const stores: RuntimeFacts['store'][] = [null, 'google-play']
        for (const platform of platforms) {
            for (const store of stores) {
                for (const standalone of [false, true]) {
                    const runtime = appRuntime({ platform, store, standalone })
                    expect(checkUsageEvent({ name: 'app_opened', data: { runtime } }), `${platform} ${store} ${standalone}`).toBe(true)
                }
            }
        }
    })
})
