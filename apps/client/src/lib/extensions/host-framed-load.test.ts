import { describe, expect, it, vi } from 'vitest'

import type { ExtensionContext, ViewContribution } from '@appsoftwareltd/etherpk-extension-api'

import type { CatalogueEntry } from './catalogue'
import { createExtensionHost } from './host'
import { createExtensionSwitches } from './switches'
import { fakeClientServices, fakeGraphServices, memoryStorage } from './testing'

const view: ViewContribution = { mount: () => ({ destroy() {} }) }

// The Client's own module for frames reaches the page, so here it is one that supplies the View at once.
let arrive: () => void = () => {}
vi.mock('./frame/framed-in-page', async () => {
    await new Promise<void>((resolve) => (arrive = resolve))
    return {
        framedInPage: () => ({
            activate(context: ExtensionContext) {
                context.views.register('meadow.field', view)
            },
        }),
    }
})

const meadow: CatalogueEntry = {
    id: 'meadow',
    source: 'loaded',
    base: '/extensions/meadow/1.0.0/',
    package: {
        name: 'etherpk-extension-meadow',
        version: '1.0.0',
        manifest: {
            id: 'meadow',
            displayName: 'Meadow',
            publisher: 'Orchard',
            main: './dist/main.js',
            minClientVersion: '1.0.0',
            isolation: 'frames',
            views: [{ kind: 'meadow.field', title: 'Meadow', region: 'main' }],
        },
    },
}

describe('an extension in frames, started before the Client’s module for frames has loaded', () => {
    it('keeps its Views waiting until that module arrives, rather than saying it supplied none', async () => {
        const storage = memoryStorage()
        const host = createExtensionHost({ catalogue: { extensions: [meadow], broken: [] }, client: fakeClientServices(storage), switches: createExtensionSwitches(storage) })
        const slot = host.views()[0].slot
        const started = host.start(fakeGraphServices().services)
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(slot.state()).toEqual({ status: 'waiting' })
        expect(host.status('meadow')).toEqual({ state: 'starting' })
        arrive()
        await started
        expect(slot.state().status).toBe('ready')
        expect(host.status('meadow')).toEqual({ state: 'starting' })
    })
})
