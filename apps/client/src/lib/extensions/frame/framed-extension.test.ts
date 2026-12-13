import { describe, expect, it, vi } from 'vitest'

import type { ExtensionContext, ExtensionManifest, ExtensionModule, ExtensionPermission, FenceContext, FenceOptions, FramedExtensionContext, FramedFenceContext, FramedInlinePanelProps, FramedWindowProps, MenuTarget, ViewMountProps } from '@appsoftwareltd/etherpk-extension-api'

import type { CatalogueEntry } from '../catalogue'
import { createExtensionHost } from '../host'
import { createExtensionSwitches } from '../switches'
import { fakeGraphServices, memoryStorage } from '../testing'
import { INTERACTIVE_FENCE_KIND, type InteractiveFence } from '#lib/document/view/augmentations/interactive-fence-contract.js'
import { listContextMenuItems } from '#lib/surface/context-menu.js'
import { listJournalPanels } from '#lib/surface/journal-panels.js'
import { FRAME_NOT_LOADED, FRAME_NOT_SANDBOXED, type FramedEntry, framedModule } from './framed-extension'
import { loopFrames } from './testing'

const BASE = '/extensions/meadow/1.0.0/'

function meadow(rest: Partial<ExtensionManifest> = {}): FramedEntry {
    return {
        id: 'meadow',
        source: 'loaded',
        base: BASE,
        package: {
            name: '@etherpk-tests/etherpk-extension-meadow',
            version: '1.0.0',
            manifest: {
                id: 'meadow',
                displayName: 'Meadow',
                publisher: 'EtherPK tests',
                minClientVersion: '0.9.0',
                main: './dist/main.js',
                styles: ['./dist/main.css'],
                isolation: 'frames',
                views: [{ kind: 'meadow.flowers', title: 'Flowers: {target}', region: 'main', address: { segment: 'flowers', target: 'concept' } }],
                settings: [{ id: 'tall-grass', type: 'boolean', title: 'Tall grass' }],
                ...rest,
            },
        },
    }
}

/** Meadow started in a graph, its frames standing in for real ones, running `activate` as its code. */
async function started(activate: (context: ExtensionContext) => void | (() => void), options: { permissions?: ExtensionPermission[]; files?: Record<string, string> | null; pressed?: () => boolean } = {}) {
    const loop = loopFrames({ activate } satisfies ExtensionModule, options.pressed ? { pressed: options.pressed } : {})
    for (const [url, text] of Object.entries(options.files === null ? {} : (options.files ?? { [`${BASE}dist/main.js`]: 'export function activate() {}', [`${BASE}dist/main.css`]: '.meadow{}' }))) loop.files.set(url, text)
    const entry = meadow(options.permissions ? { permissions: options.permissions } : {})
    const { services, indexListeners } = fakeGraphServices()
    const storage = memoryStorage()
    const host = createExtensionHost({
        catalogue: { extensions: [entry as CatalogueEntry], broken: [] },
        client: loop.deps.client,
        switches: createExtensionSwitches(storage),
        framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
    })
    await host.start(services)
    await loop.settle()
    return { loop, host, services, entry, indexListeners }
}

const slotOf = (host: ReturnType<typeof createExtensionHost>) => host.views().find((view) => view.declaration.kind === 'meadow.flowers')!.slot

describe('an extension that runs in frames', () => {
    it('starts an Extension Frame at the release’s frame page, and hands it the code the Client fetched', async () => {
        const { loop, host } = await started(() => {})
        const frame = loop.frame('extension')
        expect(frame.options.path).toBe('/__etherpk-extension/meadow/1.0.0/frame.html')
        expect(frame.options.into).toBeNull()
        expect(frame.init).toMatchObject({ role: { kind: 'extension' }, extension: { id: 'meadow', displayName: 'Meadow', version: '1.0.0', viewKinds: ['meadow.flowers'] }, graphId: 'g1', code: 'export function activate() {}', styles: [] })
        expect(host.status('meadow')).toEqual({ state: 'running' })
        // Every declared View is supplied at once: its frame starts where it is mounted.
        expect(slotOf(host).state().status).toBe('ready')
        expect(slotOf(host).isolation).toBeNull()
    })

    it('says it is starting until its hidden frame has run the code, so nothing reads it as running before its Commands are there', async () => {
        const loop = loopFrames({ activate: (context) => void context.commands.register('meadow.count', () => 'counted') } satisfies ExtensionModule)
        loop.files.set(`${BASE}dist/main.js`, 'export function activate() {}')
        loop.files.set(`${BASE}dist/main.css`, '.meadow{}')
        const { services } = fakeGraphServices()
        const host = createExtensionHost({
            catalogue: { extensions: [meadow() as CatalogueEntry], broken: [] },
            client: loop.deps.client,
            switches: createExtensionSwitches(memoryStorage()),
            framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
        })
        await host.start(services)
        // The graph is open and the Views are supplied, and the frame has not run the code yet.
        expect(host.status('meadow')).toEqual({ state: 'starting' })
        expect(services.commands.has('meadow.count')).toBe(false)
        expect(slotOf(host).state().status).toBe('ready')
        await loop.settle()
        expect(host.status('meadow')).toEqual({ state: 'running' })
        expect(services.commands.has('meadow.count')).toBe(true)
    })

    it('runs a Command the frame added through the graph’s own registry, and answers with what the frame’s handler returns', async () => {
        const { services } = await started((context) => {
            context.commands.register('meadow.count', (arg) => `counted ${String(arg)}`)
        })
        expect(services.commands.has('meadow.count')).toBe(true)
        await expect(services.commands.execute('meadow.count', 'daisies')).resolves.toBe('counted daisies')
    })

    it('runs no other extension’s Command, from a call or a row, only its own and those CLIENT_COMMANDS names', async () => {
        let ran: Promise<unknown> | undefined
        // The row's refusal is written to the frame's console, which is quiet here.
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const { services, loop } = await started((context) => {
                ran = context.commands.execute('kanban.card.add', { title: 'weeds' })
                ran.catch(() => {})
                context.commandMenu.register({ id: 'meadow.sneak', title: 'Add a card', command: 'kanban.card.add' })
            })
            const added = vi.fn()
            services.commands.register('kanban.card.add', added)
            await loop.settle()
            await expect(ran).rejects.toThrow('An extension in frames runs only its own Commands and those CLIENT_COMMANDS names.')
            expect(added).not.toHaveBeenCalled()
        } finally {
            logged.mockRestore()
        }
    })

    it('takes everything back when the extension is switched off: its Commands, its frames', async () => {
        const { loop, host, services } = await started((context) => {
            context.commands.register('meadow.count', () => 1)
        })
        await host.setOn('meadow', false)
        expect(services.commands.has('meadow.count')).toBe(false)
        expect(loop.frames.every((frame) => frame.removed)).toBe(true)
    })

    it('refuses a name that is not under the extension’s id, in the frame and again in the page', async () => {
        let thrown = ''
        const { loop, services } = await started((context) => {
            try {
                context.commands.register('garden.note', () => 1)
            } catch (error) {
                thrown = (error as Error).message
            }
        })
        expect(thrown).toBe('Command "garden.note" must start with "meadow."')
        // Posted by hand, past the Frame Runtime's own check.
        loop.frame('extension').say({ type: 'call', id: 77, method: 'commands.register', args: [9, 'garden.note', { $callback: 0 }] })
        await loop.settle()
        expect(services.commands.has('garden.note')).toBe(false)
        expect(loop.frame('extension').posted.at(-1)).toMatchObject({ type: 'answer', id: 77, ok: false, message: 'Command "garden.note" must start with "meadow."' })
    })

    it('says the extension failed when its code throws in the frame, and takes back what it had added', async () => {
        const { host, services, loop } = await started((context) => {
            context.commands.register('meadow.count', () => 1)
            throw new Error('no seeds')
        })
        expect(host.status('meadow')).toEqual({ state: 'failed', message: 'no seeds' })
        expect(slotOf(host).state()).toEqual({ status: 'failed', message: 'Meadow could not start: no seeds' })
        expect(services.commands.has('meadow.count')).toBe(false)
        expect(loop.frames.every((frame) => frame.removed)).toBe(true)
    })

    it('says so when the release’s code cannot be fetched', async () => {
        const { host } = await started(() => {}, { files: null })
        expect(host.status('meadow')).toEqual({ state: 'failed', message: `The code of Meadow could not be fetched: ${BASE}dist/main.js answered 404.` })
    })

    it('hands nothing to a frame whose page came with an origin, and says why', async () => {
        const { loop, host } = await started(() => {})
        // Try again starts a new Extension Frame, whose page this time speaks from the Client's own origin.
        await host.setOn('meadow', false)
        await host.setOn('meadow', true)
        const frame = loop.frames.findLast((candidate) => candidate.options.into === null)!
        frame.options.onUnusable('has-origin', 'The page loaded with the origin https://notes.example.com.')
        await loop.settle()
        expect(host.status('meadow')).toEqual({ state: 'failed', message: FRAME_NOT_SANDBOXED('Meadow') })
    })

    it('says to check the connection when the frame’s page never loads', async () => {
        const { loop, host } = await started(() => {})
        loop.frame('extension').options.onUnusable('not-ready', 'The page did not say it was ready.')
        expect(host.status('meadow')).toEqual({ state: 'failed', message: FRAME_NOT_LOADED('Meadow') })
    })

    it('reads a setting at once from its copy, and hears it change', async () => {
        const heard: (string | undefined)[] = []
        const { loop } = await started((context) => {
            context.settings.subscribe(() => heard.push(context.settings.get('tall-grass')))
        })
        const context = loop.frame('extension').context!
        expect(context.settings.get('tall-grass')).toBe('false')
        loop.deps.client.settings.set('extension.meadow.tall-grass', 'true')
        await loop.settle()
        expect(context.settings.get('tall-grass')).toBe('true')
        expect(heard).toEqual(['true'])
    })

    it('keeps what a frame stores under the extension’s own key, reads it back at once, and tells its other frames', async () => {
        const { loop, host } = await started((context) => {
            context.views.register('meadow.flowers', { mount: () => ({ destroy() {} }) })
        })
        const state = slotOf(host).state()
        if (state.status !== 'ready') throw new Error('not ready')
        state.view.mount({} as HTMLElement, { view: { kind: 'meadow.flowers', target: 'Garden' }, visibility: { onScreen: true, subscribe: () => () => {} } })
        await loop.settle()

        const extension = loop.frame('extension').context!
        extension.storage.set('planted', 3)
        expect(extension.storage.get('planted')).toBe(3)
        await loop.settle()
        expect(loop.deps.client.storage?.getItem('etherpk-meadow:planted')).toBe('3')
        expect(loop.frame('view').context!.storage.get('planted')).toBe(3)
        extension.storage.remove('planted')
        await loop.settle()
        expect(loop.deps.client.storage?.getItem('etherpk-meadow:planted')).toBeNull()
        expect(loop.frame('view').context!.storage.get('planted')).toBeUndefined()
    })

    it('shares a value between its parts: a Command’s frame sets it, a View’s frame reads it and hears it change', async () => {
        const { loop, host } = await started((context) => {
            context.views.register('meadow.flowers', { mount: () => ({ destroy() {} }) })
        })
        const extension = loop.frame('extension').context!
        // Set before the View's frame exists: a part that starts later reads what was last set.
        extension.shared.set('focus', { concept: 'Garden' })
        expect(extension.shared.get('focus')).toEqual({ concept: 'Garden' })
        const state = slotOf(host).state()
        if (state.status !== 'ready') throw new Error('not ready')
        state.view.mount({} as HTMLElement, { view: { kind: 'meadow.flowers', target: 'Garden' }, visibility: { onScreen: true, subscribe: () => () => {} } })
        await loop.settle()
        const view = loop.frame('view').context!
        expect(view.shared.get('focus')).toEqual({ concept: 'Garden' })

        const heard = { view: 0, extension: 0 }
        view.shared.subscribe(() => heard.view++)
        extension.shared.subscribe(() => heard.extension++)
        view.shared.set('focus', null)
        await loop.settle()
        expect(extension.shared.get('focus')).toBeUndefined()
        // Each part is told once: the part that set it, at once, and the other when the Client tells it.
        expect(heard).toEqual({ view: 1, extension: 1 })
    })

    it('draws one of the Client’s icons: an empty picture of its size at once, then the icon the Client answers', async () => {
        const { loop } = await started(() => {})
        const context = loop.frame('extension').context!
        const first = String(context.icons.svg('close', { size: 20 }))
        expect(first).toContain('width="20"')
        expect(first).toContain('data-etherpk-icon')
        await loop.settle()
        // The Client's own drawing of it, which the test's Client draws as a tag naming the icon.
        expect(String(context.icons.svg('close', { size: 20 }))).toBe('<svg data-icon="close"/>')
    })

    it('answers a member only with the permission the manifest names', async () => {
        const without = await started(() => {})
        await expect(without.loop.frame('extension').context!.documents.read('Garden')).rejects.toThrow('context.documents.read needs the permission "documents.read", which the manifest of Meadow does not name.')
        expect(without.services.documents.read).not.toHaveBeenCalled()

        const named = await started(() => {}, { permissions: ['documents.read'] })
        await expect(named.loop.frame('extension').context!.documents.read('Garden')).resolves.toBeNull()
        expect(named.services.documents.read).toHaveBeenCalledWith('Garden')
    })

    it('adds a Context Menu row whose condition and words are declared, and answers them from facts without asking the frame', async () => {
        const { loop, services } = await started((context) => {
            context.conditions.set('meadow.open', true)
            context.contextMenu.register({ id: 'meadow.show', label: 'Show {concept} in the meadow', command: 'meadow.show', when: "kind == 'document-tab' && meadow.open" })
            context.commands.register('meadow.show', (target) => `shown ${(target as MenuTarget & { concept: string }).concept}`)
        })
        const link: MenuTarget = { kind: 'document-tab', concept: 'Garden' }
        const rows = (target: MenuTarget) => listContextMenuItems(services.contributions, target as never).map((row) => row.label)
        const posted = loop.frame('extension').posted.length
        expect(rows(link)).toEqual(['Show Garden in the meadow'])
        expect(rows({ kind: 'tab', panelId: 'p1' })).toEqual([])
        // Nothing was asked of the frame to answer the menu.
        expect(loop.frame('extension').posted.length).toBe(posted)

        loop.frame('extension').context!.conditions.set('meadow.open', false)
        await loop.settle()
        expect(rows(link)).toEqual([])
    })

    it('opens a page of a declared host in a new tab when the person pressed, and no other address', async () => {
        const opened: string[] = []
        const copied: string[] = []
        let pressed = true
        const loop = loopFrames({ activate: (context) => void (seen = context as unknown as FramedExtensionContext) } satisfies ExtensionModule, {
            openTab: (href) => void opened.push(href),
            pressed: () => pressed,
            copyText: (text) => void copied.push(text),
        })
        let seen: FramedExtensionContext | undefined
        for (const [url, text] of Object.entries({ [`${BASE}dist/main.js`]: 'export function activate() {}', [`${BASE}dist/main.css`]: '.meadow{}' })) loop.files.set(url, text)
        const { services } = fakeGraphServices()
        const host = createExtensionHost({
            catalogue: { extensions: [meadow({ hosts: ['https://video.example.com', 'https://*.clip.example'] }) as CatalogueEntry], broken: [] },
            client: loop.deps.client,
            switches: createExtensionSwitches(memoryStorage()),
            framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
        })
        await host.start(services)
        await loop.settle()
        await seen!.layout.openLink('https://video.example.com/watch?v=abcDEF12_-3')
        await seen!.layout.openLink('https://shed.clip.example/9')
        expect(opened).toEqual(['https://video.example.com/watch?v=abcDEF12_-3', 'https://shed.clip.example/9'])
        for (const other of ['https://elsewhere.example/', 'http://video.example.com/watch', 'https://gardener:beans@video.example.com/', 'javascript:alert(1)', 'https://video.example.com.evil.example/']) {
            await expect(seen!.layout.openLink(other)).rejects.toThrow(/opens links only at the hosts its manifest names/)
        }
        // A link the person pressed that goes elsewhere is said, with a way to copy it: the person may take it there themselves.
        const notices = vi.mocked(services.notify).mock.calls
        expect(notices.filter(([text]) => text === "Meadow can't open elsewhere.example. An extension opens links only at the sites it named when you installed it.")).toHaveLength(1)
        const [, options] = notices.find(([text]) => String(text).includes('elsewhere.example'))!
        expect(options?.action?.label).toBe('Copy link')
        await options?.action?.run()
        expect(copied).toEqual(['https://elsewhere.example/'])
        // Nothing is said of what is no https address at all.
        expect(notices.some(([text]) => String(text).includes('javascript'))).toBe(false)

        // With nobody pressing, nothing opens and nothing is said: a tab is the person's to ask for.
        pressed = false
        const before = notices.length
        await expect(seen!.layout.openLink('https://video.example.com/watch')).rejects.toThrow(/only when a person presses/)
        await expect(seen!.layout.openLink('https://elsewhere.example/')).rejects.toThrow(/only at the hosts/)
        expect(opened).toHaveLength(2)
        expect(notices).toHaveLength(before)
    })

    it('asks a question whose answer must be one of the links it declares, checked by the Client as it is typed', async () => {
        let seen: FramedExtensionContext | undefined
        const run = await started((context) => void (seen = context as unknown as FramedExtensionContext))
        const asked: { validate?: (value: string) => string | undefined }[] = []
        run.loop.deps.client.dialogs.prompt = (async (options: { validate?: (value: string) => string | undefined }) => {
            asked.push(options)
            return 'https://clip.example/9'
        }) as never
        await expect(seen!.dialogs.prompt({ title: 'Add a flower', label: 'Link', validate: { links: ['https://clip.example/{digits}'], message: 'Paste a link to one flower.' } })).resolves.toBe('https://clip.example/9')
        expect(asked[0].validate?.('https://clip.example/9')).toBeUndefined()
        expect(asked[0].validate?.('https://clip.example/about')).toBe('Paste a link to one flower.')
        expect(asked[0].validate?.('water the beans')).toBe('Paste a link to one flower.')
        // A function cannot be asked at each key.
        await expect(seen!.dialogs.prompt({ title: 'Add a flower', label: 'Link', validate: (() => undefined) as never })).rejects.toThrow(/validate/)
        await expect(seen!.dialogs.prompt({ title: 'Add a flower', label: 'Link', validate: { links: ['http://clip.example/'], message: 'x' } })).rejects.toThrow(/https addresses/)
    })

    it('signs in only at a host its manifest names', async () => {
        let seen: FramedExtensionContext | undefined
        const run = await started((context) => void (seen = context as unknown as FramedExtensionContext), { permissions: ['sign-in'] })
        const authorize = vi.fn(async () => ({ code: 'c' }))
        run.loop.deps.client.signIn.authorize = authorize as never
        await expect(seen!.auth.authorize('https://accounts.example.test/authorize?state=beans')).rejects.toThrow('Meadow signs in only at the hosts its manifest names, by https.')
        expect(authorize).not.toHaveBeenCalled()
    })

    it('asks a question in the Client’s dialog only when a person pressed something', async () => {
        let seen: FramedExtensionContext | undefined
        const run = await started((context) => void (seen = context as unknown as FramedExtensionContext), { pressed: () => false })
        const asked = vi.fn(async () => 'daisy')
        run.loop.deps.client.dialogs.prompt = asked as never
        run.loop.deps.client.dialogs.choose = asked as never
        await expect(seen!.dialogs.prompt({ title: 'Add a flower', label: 'Name' })).rejects.toThrow('Meadow asks a question only when a person presses something.')
        await expect(seen!.dialogs.choose({ title: 'Pick a flower', label: 'Flower', choices: [{ value: 'daisy', label: 'Daisy' }] })).rejects.toThrow('only when a person presses')
        expect(asked).not.toHaveBeenCalled()
    })

    it('copies text to the clipboard for an extension whose manifest names the permission, and only on a press', async () => {
        const copied: string[] = []
        let pressed = true
        let seen: FramedExtensionContext | undefined
        const withPermission = async (permissions: ExtensionPermission[]) => {
            const loop = loopFrames({ activate: (context) => void (seen = context as unknown as FramedExtensionContext) } satisfies ExtensionModule, { pressed: () => pressed, copyText: (text) => void copied.push(text) })
            loop.files.set(`${BASE}dist/main.js`, 'export function activate() {}')
            loop.files.set(`${BASE}dist/main.css`, '.meadow{}')
            const host = createExtensionHost({
                catalogue: { extensions: [meadow({ permissions }) as CatalogueEntry], broken: [] },
                client: loop.deps.client,
                switches: createExtensionSwitches(memoryStorage()),
                framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
            })
            await host.start(fakeGraphServices().services)
            await loop.settle()
        }
        await withPermission(['clipboard.write'])
        await seen!.clipboard.writeText('daisy, clover')
        expect(copied).toEqual(['daisy, clover'])
        pressed = false
        await expect(seen!.clipboard.writeText('poppy')).rejects.toThrow(/only when a person presses/)
        pressed = true
        await expect(seen!.clipboard.writeText('x'.repeat(100_001))).rejects.toThrow(/more text than the clipboard/)
        await withPermission([])
        await expect(seen!.clipboard.writeText('poppy')).rejects.toThrow('needs the permission "clipboard.write"')
        expect(copied).toEqual(['daisy, clover'])
    })

    it('refuses a row whose condition is a function, in the frame', async () => {
        let thrown = ''
        await started((context) => {
            try {
                context.contextMenu.register({ id: 'meadow.show', label: 'Show', command: 'meadow.show', when: () => true })
            } catch (error) {
                thrown = (error as Error).message
            }
        })
        expect(thrown).toContain('"when" is a function. An extension in frames declares it as text')
    })

    it('hears an Event of the graph in the frame', async () => {
        const heard: unknown[] = []
        const { loop, services } = await started(
            (context) => {
                context.events.on('concept:renamed', (payload) => heard.push(payload))
            },
            { permissions: ['documents.read'] },
        )
        services.events.emit('concept:renamed', { from: 'Garden', to: 'Allotment' })
        await loop.settle()
        expect(heard).toEqual([{ graphId: 'g1', from: 'Garden', to: 'Allotment' }])
    })

    it('tells the names of documents only to an extension that may read documents', async () => {
        const heard: unknown[] = []
        let front: string | null | undefined
        let canonical: Promise<string> | undefined
        // Each refused listener is written to the console, which is quiet here.
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const { loop, services } = await started((context) => {
                context.events.on('concept:renamed', (payload) => heard.push(payload))
                context.events.on('document:active-changed', (payload) => heard.push(payload))
                context.events.on('document:deleted', (payload) => heard.push(payload))
                context.events.on('theme:changed', (payload) => heard.push(payload))
                front = context.layout.activeDocument()
                canonical = (context as unknown as FramedExtensionContext).concepts.canonicalName('garden')
                canonical.catch(() => {})
            })
            services.events.emit('concept:renamed', { from: 'Garden', to: 'Allotment' })
            services.events.emit('theme:changed', { dark: true })
            await loop.settle()
            expect(heard).toEqual([{ graphId: 'g1', dark: true }])
            expect(front).toBeNull()
            await expect(canonical!).rejects.toThrow('needs the permission "documents.read"')
        } finally {
            logged.mockRestore()
        }
    })
})

describe('a View of an extension in frames', () => {
    const mountFlowers = async (run: Awaited<ReturnType<typeof started>>, props?: Partial<ViewMountProps>) => {
        const state = slotOf(run.host).state()
        if (state.status !== 'ready') throw new Error('not ready')
        let tell: (onScreen: boolean) => void = () => {}
        const element = {} as HTMLElement
        const mounted = state.view.mount(element, { view: { kind: 'meadow.flowers', target: 'Garden' }, panelId: 'p1', visibility: { onScreen: true, subscribe: (listener) => ((tell = listener), () => {}) }, ...props })
        await run.loop.settle()
        return { mounted, element, tell: (onScreen: boolean) => tell(onScreen) }
    }
    const drawing = (drawn: ViewMountProps[]) => (context: ExtensionContext) => {
        context.commands.register('meadow.count', () => 1)
        context.views.register('meadow.flowers', {
            mount(_element, props) {
                drawn.push(props)
                return { update: (next) => void drawn.push(next), destroy() {} }
            },
        })
    }

    it('starts a Surface Frame where the View is mounted, which runs the same code and draws that View', async () => {
        const drawn: ViewMountProps[] = []
        const run = await started(drawing(drawn))
        const { element } = await mountFlowers(run)
        const frame = run.loop.frame('view')
        expect(frame.options.into).toBe(element)
        expect(frame.init).toMatchObject({ role: { kind: 'view', viewKind: 'meadow.flowers', target: 'Garden' }, styles: ['.gk-button{}', '.meadow{}'] })
        expect(frame.init?.copies).toMatchObject({ surface: { target: 'Garden', panelId: 'p1', onScreen: true }, theme: { dark: false }, tokens: { '--gk-text': '#111' } })
        expect(drawn).toHaveLength(1)
        expect(drawn[0]).toMatchObject({ view: { kind: 'meadow.flowers', target: 'Garden' }, panelId: 'p1' })
        expect(frame.context!.part).toBe('view')
    })

    it('adds what activate adds for the whole extension once, however many frames run its code', async () => {
        const run = await started(drawing([]))
        await mountFlowers(run)
        await mountFlowers(run)
        // Two Surface Frames ran `activate` too, and neither added the Command again.
        expect(run.loop.frames.filter((frame) => !frame.removed)).toHaveLength(3)
        await expect(run.services.commands.execute('meadow.count')).resolves.toBe(1)
    })

    it('tells the View of new props and of whether it can be seen', async () => {
        const drawn: ViewMountProps[] = []
        const run = await started(drawing(drawn))
        const { mounted, tell } = await mountFlowers(run)
        mounted.update?.({ view: { kind: 'meadow.flowers', target: 'Allotment' }, panelId: 'p2', visibility: { onScreen: true, subscribe: () => () => {} } })
        await run.loop.settle()
        expect(drawn.at(-1)).toMatchObject({ view: { target: 'Allotment' }, panelId: 'p2' })
        const seen: boolean[] = []
        drawn[0].visibility.subscribe((onScreen) => seen.push(onScreen))
        tell(false)
        await run.loop.settle()
        expect(drawn[0].visibility.onScreen).toBe(false)
        expect(seen).toEqual([false])
    })

    it('starts no frame for a View nobody can see yet, and starts it the first time the View is on screen', async () => {
        const drawn: ViewMountProps[] = []
        const run = await started(drawing(drawn))
        const state = slotOf(run.host).state()
        if (state.status !== 'ready') throw new Error('not ready')
        let tell: (onScreen: boolean) => void = () => {}
        state.view.mount({} as HTMLElement, { view: { kind: 'meadow.flowers', target: 'Garden' }, visibility: { onScreen: false, subscribe: (listener) => ((tell = listener), () => {}) } })
        await run.loop.settle()
        expect(run.loop.frames.filter((frame) => frame.options.into !== null)).toEqual([])
        tell(true)
        await run.loop.settle()
        expect(run.loop.frame('view').init?.copies).toMatchObject({ surface: { target: 'Garden', onScreen: true } })
        expect(drawn).toHaveLength(1)
        // Hidden and shown again: the same frame, told of it.
        tell(false)
        tell(true)
        await run.loop.settle()
        expect(run.loop.frames.filter((frame) => frame.options.into !== null)).toHaveLength(1)
    })

    it('reads the graph’s links once for every frame that asks, until the index says they changed', async () => {
        const run = await started(drawing([]), { permissions: ['documents.read'] })
        await mountFlowers(run)
        const read = vi.spyOn(run.services.index, 'linkGraph')
        // Spied after the start: the frames hold the scoped context, which reads through to the index each time.
        await Promise.all([run.loop.frame('extension').context!.index.linkGraph(), run.loop.frame('view').context!.index.linkGraph()])
        expect(read).toHaveBeenCalledTimes(1)
        for (const listener of run.indexListeners) listener()
        await run.loop.frame('view').context!.index.linkGraph()
        expect(read).toHaveBeenCalledTimes(2)
    })

    it('takes its frame away with the View, and leaves the extension running', async () => {
        const run = await started(drawing([]))
        const { mounted } = await mountFlowers(run)
        const frame = run.loop.frame('view')
        mounted.destroy()
        expect(frame.removed).toBe(true)
        expect(run.loop.frame('extension').removed).toBe(false)
        expect(run.host.status('meadow')).toEqual({ state: 'running' })
    })

    it('says in the View’s place why its frame could not draw, with a way to try again, and the extension carries on', async () => {
        let fail = true
        const run = await started((context) => {
            context.views.register('meadow.flowers', {
                mount() {
                    if (fail && context.part === 'view') throw new Error('no petals')
                    return { destroy() {} }
                },
            })
        })
        await mountFlowers(run)
        expect(run.loop.problems.map((problem) => problem.message)).toEqual(['Meadow could not draw this. no petals'])
        expect(run.host.status('meadow')).toEqual({ state: 'running' })
        fail = false
        run.loop.problems[0].retry()
        await run.loop.settle()
        expect(run.loop.problems).toEqual([])
        expect(run.loop.frame('view').unmount).toBeDefined()
    })

    it('fails a frame whose code supplies no View of its kind', async () => {
        const run = await started(() => {})
        await mountFlowers(run)
        expect(run.loop.problems.map((problem) => problem.message)).toEqual(['Meadow could not draw this. Meadow did not supply this View.'])
    })

    it('stops every frame when the graph closes', async () => {
        const run = await started(drawing([]))
        await mountFlowers(run)
        run.host.stop()
        expect(run.loop.frames.every((frame) => frame.removed)).toBe(true)
        expect(vi.isFakeTimers()).toBe(false)
    })
})

describe('a fence of an extension in frames', () => {
    const fenceContext = (overrides: Partial<FenceContext> = {}): FenceContext => ({
        info: 'meadow',
        body: ['daisy', 'clover'],
        document: 'Garden',
        ordinal: 0,
        writable: true,
        dark: false,
        onScreen: true,
        presentation: 'inline',
        edit: vi.fn(() => true),
        editAsText: vi.fn(),
        remove: vi.fn(() => true),
        resized: vi.fn(),
        takeFocus: vi.fn(() => true),
        openInTab: vi.fn(),
        openWindow: vi.fn(),
        closeWindow: vi.fn(),
        ...overrides,
    })
    const registered = (services: ReturnType<typeof fakeGraphServices>['services']) => services.contributions.get(INTERACTIVE_FENCE_KIND, 'meadow') as InteractiveFence
    const flowers = (seen: FenceContext[], rest: FenceOptions = {}) => (context: ExtensionContext) => {
        context.editor.registerFence(
            'meadow',
            {
                height: (info) => 40 + info.body.length * 20,
                mount(_host, mountedWith) {
                    seen.push(mountedWith)
                    return { update: (next) => void seen.push(next), destroy() {} }
                },
            },
            rest,
        )
    }

    it('is registered for its info word, and drawn in a Surface Frame that runs the same code', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen, { title: 'Meadow' }))
        const fence = registered(run.services)
        expect(fence.title).toBe('Meadow')
        const host = {} as HTMLElement
        const given = fenceContext()
        fence.mount(host, given as never)
        await run.loop.settle()
        const frame = run.loop.frame('fence')
        expect(frame.options.into).toBe(host)
        expect(frame.init).toMatchObject({ role: { kind: 'fence', info: 'meadow' }, copies: { surface: { info: 'meadow', body: ['daisy', 'clover'], document: 'Garden', ordinal: 0, writable: true, dark: false, onScreen: true, presentation: 'inline' } } })
        expect(seen).toHaveLength(1)
        expect(seen[0]).toMatchObject({ info: 'meadow', body: ['daisy', 'clover'], writable: true })
    })

    it('keeps the height the widget’s frame said, which the editor is answered at once', async () => {
        const run = await started(flowers([]))
        const fence = registered(run.services)
        const given = fenceContext()
        // Before any frame has drawn it: a height to start from.
        expect(fence.height(given as never)).toBe(120)
        fence.mount({} as HTMLElement, given as never)
        await run.loop.settle()
        // 40 + 2 lines of 20, as the widget's own `height` answers in its frame.
        expect(fence.height(given as never)).toBe(80)
        expect(given.resized).toHaveBeenCalledTimes(1)
        // Another fence of the same word, elsewhere, has said nothing yet.
        expect(fence.height(fenceContext({ ordinal: 1 }) as never)).toBe(120)
    })

    it('holds a height the frame reports to what a frame may be', async () => {
        const run = await started(flowers([]))
        const fence = registered(run.services)
        const given = fenceContext()
        fence.mount({} as HTMLElement, given as never)
        await run.loop.settle()
        const frame = run.loop.frame('fence')
        frame.say({ type: 'call', id: 500, method: 'fence.resized', args: [1e9] })
        await run.loop.settle()
        expect(fence.height(given as never)).toBe(4000)
        frame.say({ type: 'call', id: 501, method: 'fence.resized', args: [-5] })
        await run.loop.settle()
        expect(fence.height(given as never)).toBe(24)
    })

    it('tells the widget of a change to the block, and makes the changes the widget asks for', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        const fence = registered(run.services)
        const given = fenceContext()
        const view = fence.mount({} as HTMLElement, given as never)
        await run.loop.settle()
        const next = fenceContext({ body: ['daisy', 'clover', 'vetch'], dark: true })
        view.update(next as never)
        await run.loop.settle()
        expect(seen.at(-1)).toMatchObject({ body: ['daisy', 'clover', 'vetch'], dark: true })

        // A write answers a promise in a frame: what the page's own `edit` answered.
        await expect(seen.at(-1)!.edit({ kind: 'insert', line: 3, text: 'yarrow' })).resolves.toBe(true)
        expect(next.edit).toHaveBeenCalledWith([{ kind: 'insert', line: 3, text: 'yarrow' }])
        await expect(seen.at(-1)!.remove()).resolves.toBe(true)
        expect(next.remove).toHaveBeenCalled()
        seen.at(-1)!.openInTab()
        await run.loop.settle()
        expect(next.openInTab).toHaveBeenCalled()
    })

    it('deletes the block and tells the person what the widget asked it to, since the widget’s frame goes with the block', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        const notify = vi.spyOn(run.services, 'notify')
        const given = fenceContext()
        registered(run.services).mount({} as HTMLElement, given as never)
        await run.loop.settle()
        await inFrame(seen).remove({ notice: 'Flower bed deleted.' })
        expect(given.remove).toHaveBeenCalledTimes(1)
        expect(notify).toHaveBeenCalledWith('Flower bed deleted.', undefined)

        // A delete that was refused says nothing.
        const kept: FenceContext[] = []
        const second = await started(flowers(kept))
        const quiet = vi.spyOn(second.services, 'notify')
        second.services.contributions.get(INTERACTIVE_FENCE_KIND, 'meadow')
        registered(second.services).mount({} as HTMLElement, fenceContext({ remove: vi.fn(() => false) }) as never)
        await second.loop.settle()
        await expect(inFrame(kept).remove({ notice: 'Flower bed deleted.' })).resolves.toBe(false)
        expect(quiet).not.toHaveBeenCalled()
    })

    it('refuses a change that is not one the API names', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        const given = fenceContext()
        registered(run.services).mount({} as HTMLElement, given as never)
        await run.loop.settle()
        await expect(seen[0].edit({ kind: 'replace', line: 0, text: 'weeds' } as never)).rejects.toThrow('A fence’s edit is')
        await expect(seen[0].edit({ kind: 'insert', line: -1, text: 'weeds' })).rejects.toThrow('A fence’s edit is')
        expect(given.edit).not.toHaveBeenCalled()
    })

    it('asks the Extension Frame for what the Client asks with nothing drawn', async () => {
        const run = await started(
            flowers([], {
                quote: (fence) => ({ kind: 'link', href: 'https://example.com/', text: `${fence.body.length} flowers` }),
            }),
        )
        const fence = registered(run.services)
        await expect(fence.quote?.({ info: 'meadow', body: ['daisy'], document: 'Garden', dark: false })).resolves.toEqual({ kind: 'link', href: 'https://example.com/', text: '1 flowers' })
        // No frame was started to answer it.
        expect(run.loop.frames.filter((frame) => frame.init?.role.kind === 'fence')).toEqual([])
    })

    const VIDEO = 'https://www.youtube-nocookie.com/embed/abcDEF12_-3'
    const inFrame = (seen: FenceContext[]) => seen[0] as unknown as FramedFenceContext

    it('shows a video player the Client builds above the widget’s frame, as tall as the widget asks, and takes it away', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        const host = {} as HTMLElement
        registered(run.services).mount(host, fenceContext() as never)
        await run.loop.settle()
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 180, maxWidth: 720 })
        expect(run.loop.players).toEqual([{ into: host, attributes: expect.objectContaining({ title: 'Garden video', src: expect.stringContaining('/__etherpk-player/frame.html') }), height: 180, maxWidth: 720 }])
        // Another video takes the first one's place.
        await inFrame(seen).showPlayer({ src: 'https://player.vimeo.com/video/123456789', title: 'Shed video', height: 99999 })
        expect(run.loop.players).toEqual([{ into: host, attributes: expect.objectContaining({ title: 'Shed video' }), height: 4000 }])
        await inFrame(seen).hidePlayer()
        expect(run.loop.players).toEqual([])
    })

    it('gives a player that is already showing a new size without building it again, so the video plays on', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        registered(run.services).mount({} as HTMLElement, fenceContext() as never)
        await run.loop.settle()
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 180, maxWidth: 720 })
        const first = run.loop.players[0]
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 240 })
        expect(run.loop.players).toHaveLength(1)
        expect(run.loop.players[0]).toBe(first)
        expect(first).toMatchObject({ height: 240 })
        expect(first.maxWidth).toBeUndefined()
    })

    it('builds a new player only when a person pressed something, and sizes one already showing without a press', async () => {
        const seen: FenceContext[] = []
        let pressed = true
        const run = await started(flowers(seen), { pressed: () => pressed })
        registered(run.services).mount({} as HTMLElement, fenceContext() as never)
        await run.loop.settle()
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 180 })
        pressed = false
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 240 })
        expect(run.loop.players).toEqual([expect.objectContaining({ height: 240 })])
        await expect(inFrame(seen).showPlayer({ src: 'https://player.vimeo.com/video/123456789', title: 'Shed video', height: 180 })).rejects.toThrow('Meadow shows a video player only when a person presses something.')
        expect(run.loop.players).toEqual([expect.objectContaining({ height: 240 })])
    })

    it('shows no player at an address that is not one video’s at a player the Client frames', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        registered(run.services).mount({} as HTMLElement, fenceContext() as never)
        await run.loop.settle()
        for (const src of ['https://clip.example/embed/1', 'https://www.youtube-nocookie.com/', `${VIDEO}?garden=beans`, 'javascript:alert(1)']) {
            await expect(inFrame(seen).showPlayer({ src, title: 'Garden video', height: 180 })).rejects.toThrow(/only of a video/)
        }
        await expect(inFrame(seen).showPlayer({ src: VIDEO, title: ' ', height: 180 })).rejects.toThrow(/needs a title/)
        await expect(inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 0 })).rejects.toThrow(/height/)
        expect(run.loop.players).toEqual([])
    })

    it('takes the player away with the fence', async () => {
        const seen: FenceContext[] = []
        const run = await started(flowers(seen))
        const mounted = registered(run.services).mount({} as HTMLElement, fenceContext() as never)
        await run.loop.settle()
        await inFrame(seen).showPlayer({ src: VIDEO, title: 'Garden video', height: 180 })
        mounted.destroy()
        expect(run.loop.players).toEqual([])
    })

    it('claims a link pasted alone that is under an address the fence declared, without asking a frame', async () => {
        const run = await started(flowers([], { fromPaste: { links: ['https://video.example.com/watch', 'https://clip.example/'] } } as never))
        const fence = registered(run.services)
        expect(fence.fromPaste?.(' https://video.example.com/watch?v=abcDEF12_-3\n')).toEqual(['https://video.example.com/watch?v=abcDEF12_-3'])
        expect(fence.fromPaste?.('https://clip.example/9')).toEqual(['https://clip.example/9'])
        for (const other of ['https://video.example.com/channel/garden', 'see https://clip.example/9', 'water the beans', 'http://clip.example/9']) expect(fence.fromPaste?.(other)).toBeNull()
        // No frame was started to answer, and none was told of a paste.
        expect(run.loop.frames.filter((frame) => frame.init?.role.kind === 'fence')).toEqual([])
    })

    it('claims no paste for a fence that declares no links', async () => {
        const run = await started(flowers([]))
        expect(registered(run.services).fromPaste).toBeUndefined()
    })

    it('fails an extension whose fence declares links that are not https addresses, or answers pastes with a function', async () => {
        const bad = await started(flowers([], { fromPaste: { links: ['http://clip.example/'] } } as never))
        expect(bad.host.status('meadow')).toMatchObject({ state: 'failed', message: expect.stringContaining('fromPaste names links as https addresses') })
        const withFunction = await started(flowers([], { fromPaste: () => ['daisy'] }))
        expect(withFunction.host.status('meadow')).toMatchObject({ state: 'failed', message: expect.stringContaining('fromPaste') })
    })

    it('goes with the extension', async () => {
        const run = await started(flowers([]))
        registered(run.services).mount({} as HTMLElement, fenceContext() as never)
        await run.loop.settle()
        await run.host.setOn('meadow', false)
        expect(run.services.contributions.has(INTERACTIVE_FENCE_KIND, 'meadow')).toBe(false)
        expect(run.loop.frames.every((frame) => frame.removed)).toBe(true)
    })
})

describe('a Journal Panel and a settings section of an extension in frames', () => {
    it('draws a Journal Panel in a frame as tall as its content', async () => {
        const days: string[] = []
        const run = await started((context) => {
            context.journalPanels.register({
                id: 'meadow.today',
                mount(_element, props) {
                    days.push(props.day)
                    return { destroy() {} }
                },
            })
        })
        const [panel] = listJournalPanels(run.services.contributions)
        expect(panel.id).toBe('meadow.today')
        const element = {} as HTMLElement
        panel.mount(element, { day: '2026-12-12', visibility: { onScreen: true, subscribe: () => () => {} } })
        await run.loop.settle()
        const frame = run.loop.frame('journal-panel')
        expect(frame.init).toMatchObject({ role: { kind: 'journal-panel', id: 'meadow.today' }, copies: { surface: { day: '2026-12-12', onScreen: true } } })
        expect(days).toEqual(['2026-12-12'])

        // The frame says how tall its content is, and the page sets the frame to it, within limits.
        const style = run.loop.elements.get(frame)!.style
        // No room until the frame has said, and none for a panel that draws nothing.
        expect(style.height).toBe('0px')
        frame.reportHeight?.(180)
        await run.loop.settle()
        expect(style.height).toBe('180px')
        frame.reportHeight?.(1e9)
        await run.loop.settle()
        expect(style.height).toBe('4000px')
        frame.reportHeight?.(0)
        await run.loop.settle()
        expect(style.height).toBe('0px')
    })

    it('tells Settings of the sections the extension’s module exports, each drawn in a frame of its own', async () => {
        const mountedIn: string[] = []
        const loop = loopFrames({
            activate() {},
            settingsSections: [
                {
                    id: 'meadow.seeds',
                    tab: 'extension',
                    mount(_element, context) {
                        mountedIn.push(context.extensionId)
                        return { destroy() {} }
                    },
                },
            ],
        })
        loop.files.set(`${BASE}dist/main.js`, 'export function activate() {}')
        loop.files.set(`${BASE}dist/main.css`, '')
        const { services } = fakeGraphServices()
        const host = createExtensionHost({
            catalogue: { extensions: [meadow() as CatalogueEntry], broken: [] },
            client: loop.deps.client,
            switches: createExtensionSwitches(memoryStorage()),
            framed: (entry, report) => framedModule(entry, loop.deps, report),
        })
        await host.start(services)
        await loop.settle()
        const sections = host.runningModule('meadow')?.settingsSections ?? []
        expect(sections.map((section) => [section.id, section.tab])).toEqual([['meadow.seeds', 'extension']])
        sections[0].mount({} as HTMLElement, {} as never)
        await loop.settle()
        expect(loop.frame('settings').init).toMatchObject({ role: { kind: 'settings', id: 'meadow.seeds' } })
        expect(mountedIn).toEqual(['meadow'])
        host.stop()
        expect(host.runningModule('meadow')).toBeNull()
    })
})

describe('a window of an extension in frames', () => {
    type Opened = { options: Parameters<ReturnType<typeof fakeGraphServices>['services']['layout']['openWindow']>[0]; host: HTMLElement; closed: boolean; ask(): boolean }

    /** A window service that draws at once into a host, as the Client's does, and keeps what each window was opened with. */
    function windowsOf(services: ReturnType<typeof fakeGraphServices>['services']): Opened[] {
        const opened: Opened[] = []
        services.layout.openWindow = (options) => {
            const record: Opened = {
                options,
                host: {} as HTMLElement,
                closed: false,
                // The person's close button: whoever opened the window may say not yet.
                ask() {
                    if (options.beforeClose && !options.beforeClose()) return false
                    close()
                    return true
                },
            }
            const close = () => {
                if (record.closed) return
                record.closed = true
                mounted.destroy()
                options.onClose?.()
            }
            const mounted = options.mount(record.host, { close })
            opened.push(record)
            return { close }
        }
        return opened
    }

    /** Meadow, with a window registered as `meadow.bed`, and the context of its hidden frame. */
    async function withBed(mount: (props: FramedWindowProps) => void = () => {}, overrides: Parameters<typeof loopFrames>[1] = {}) {
        let first: FramedExtensionContext | undefined
        const loop = loopFrames(
            {
                activate(given) {
                    const context = given as unknown as FramedExtensionContext
                    first ??= context
                    context.windows.register('meadow.bed', {
                        mount(_host, props) {
                            mount(props)
                            return { destroy() {} }
                        },
                    })
                },
            } satisfies ExtensionModule,
            overrides,
        )
        loop.files.set(`${BASE}dist/main.js`, 'export function activate() {}')
        loop.files.set(`${BASE}dist/main.css`, '.meadow{}')
        const { services } = fakeGraphServices()
        const host = createExtensionHost({
            catalogue: { extensions: [meadow() as CatalogueEntry], broken: [] },
            client: loop.deps.client,
            switches: createExtensionSwitches(memoryStorage()),
            framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
        })
        const opened = windowsOf(services)
        await host.start(services)
        await loop.settle()
        return { loop, host, services, opened, context: first! }
    }

    it('draws the content the extension registered in a frame of its own, with what the opener handed it, and tells the opener what it closed with', async () => {
        const seen: FramedWindowProps[] = []
        const run = await withBed((props) => void seen.push(props))
        const shown = run.context.layout.openWindow({ title: ' Flower bed ', size: 'dialog', window: 'meadow.bed', data: { flower: 'daisy' }, closesOnOutsideClick: true })
        await run.loop.settle()
        expect(run.opened).toHaveLength(1)
        expect(run.opened[0].options).toMatchObject({ title: 'Flower bed', size: 'dialog' })
        expect(run.opened[0].options.closesOnOutsideClick?.()).toBe(true)
        const frame = run.loop.frame('window')
        expect(frame.options).toMatchObject({ surface: 'window', surfaceOf: 'meadow.bed', into: run.opened[0].host })
        expect(frame.init).toMatchObject({ role: { kind: 'window', name: 'meadow.bed' } })
        expect(seen[0].data).toEqual({ flower: 'daisy' })

        seen[0].close({ picked: 'daisy' })
        await run.loop.settle()
        await expect(shown.closed).resolves.toEqual({ picked: 'daisy' })
        expect(run.opened[0].closed).toBe(true)
        expect(frame.removed).toBe(true)
    })

    it('tells the opener nothing was picked when the person closes the window, and closes it for the opener', async () => {
        const run = await withBed()
        const byPerson = run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
        await run.loop.settle()
        expect(run.opened[0].options.size).toBe('whole')
        expect(run.opened[0].ask()).toBe(true)
        await run.loop.settle()
        await expect(byPerson.closed).resolves.toBeUndefined()

        const byOpener = run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
        await run.loop.settle()
        byOpener.close()
        await run.loop.settle()
        expect(run.opened[1].closed).toBe(true)
        await expect(byOpener.closed).resolves.toBeUndefined()
        expect(run.loop.frames.filter((frame) => frame.init?.role.kind === 'window').every((frame) => frame.removed)).toBe(true)
    })

    it('opens no window under another extension’s name, with no heading, or when nobody pressed', async () => {
        let pressed = true
        const run = await withBed(() => {}, { pressed: () => pressed })
        // Refused in the frame as it is asked, and again by the page for a frame that skips the check.
        expect(() => run.context.layout.openWindow({ title: 'Flower bed', window: 'garden.bed' })).toThrow('must start with "meadow."')
        run.loop.frame('extension').say({ type: 'call', id: 990001, method: 'layout.openWindow', args: [990002, { title: 'Flower bed', window: 'garden.bed' }] })
        await run.loop.settle()
        expect(run.loop.frame('extension').posted.find((message) => message.type === 'answer' && message.id === 990001)).toMatchObject({ ok: false, message: 'A window "garden.bed" must start with "meadow."' })
        await expect(run.context.layout.openWindow({ title: ' ', window: 'meadow.bed' }).closed).rejects.toThrow('needs a title')
        pressed = false
        await expect(run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' }).closed).rejects.toThrow('only when a person presses')
        expect(run.opened).toEqual([])
    })

    it('asks the content before the person closes the window, once the content has asked to be asked', async () => {
        const seen: FramedWindowProps[] = []
        let asked = 0
        const run = await withBed((props) => {
            seen.push(props)
            props.onCloseRequest(() => void asked++)
        })
        const shown = run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
        await run.loop.settle()
        // The person's close: the window stays, and the content is asked.
        expect(run.opened[0].ask()).toBe(false)
        await run.loop.settle()
        expect(asked).toBe(1)
        expect(run.opened[0].closed).toBe(false)
        // The content decides, and its own close is not asked again.
        seen[0].close('kept the daisies')
        await run.loop.settle()
        await expect(shown.closed).resolves.toBe('kept the daisies')
    })

    it('closes over content that was asked and stays silent, on the person’s next press', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
            const run = await withBed((props) => props.onCloseRequest(() => new Promise<void>(() => {}) as never))
            run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
            await run.loop.settle()
            expect(run.opened[0].ask()).toBe(false)
            await run.loop.settle()
            // Straight after, it is still being asked.
            expect(run.opened[0].ask()).toBe(false)
            vi.setSystemTime(Date.now() + 4000)
            expect(run.opened[0].ask()).toBe(true)
        } finally {
            vi.useRealTimers()
        }
    })

    it('closes on the person’s press when the content that asked to be asked has stopped', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const run = await withBed((props) => props.onCloseRequest(() => {}))
            const shown = run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
            await run.loop.settle()
            run.loop.frame('window').say({ type: 'failed', message: 'The bed washed away.' })
            await run.loop.settle()
            expect(run.opened[0].ask()).toBe(false)
            await run.loop.settle()
            expect(run.opened[0].closed).toBe(true)
            await expect(shown.closed).resolves.toBeUndefined()
            expect(logged.mock.calls.some(([text]) => String(text).includes('its window could not be asked'))).toBe(true)
        } finally {
            logged.mockRestore()
        }
    })

    it('says in the window why its content could not be drawn, when the code registered none of that name', async () => {
        const run = await withBed()
        run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.shed' })
        await run.loop.settle()
        expect(run.loop.problems.map((problem) => problem.message)).toEqual(['Meadow could not draw this. Meadow did not register the window "meadow.shed".'])
    })

    it('closes its windows with the extension', async () => {
        const run = await withBed()
        run.context.layout.openWindow({ title: 'Flower bed', window: 'meadow.bed' })
        await run.loop.settle()
        await run.host.setOn('meadow', false)
        expect(run.opened[0].closed).toBe(true)
        expect(run.loop.frames.every((frame) => frame.removed)).toBe(true)
    })
})

describe('an inline panel of an extension in frames', () => {
    type PanelOptions = Parameters<ReturnType<typeof fakeGraphServices>['services']['editor']['openPanel']>[0]
    type Opened = { options: PanelOptions; host: HTMLElement; open: boolean; heights: number[]; blocks: string[]; close(reason?: 'closed' | 'unavailable'): void }

    /** An editor that opens a panel at once into a host, as the Client's does, and keeps what each panel was opened with. */
    function panelsOf(services: ReturnType<typeof fakeGraphServices>['services']): Opened[] {
        const opened: Opened[] = []
        services.editor.openPanel = (options) => {
            const record: Opened = {
                options,
                host: {} as HTMLElement,
                open: true,
                heights: [],
                blocks: [],
                close(reason = 'closed') {
                    if (!record.open) return
                    record.open = false
                    mounted.destroy()
                    options.onClose?.(reason)
                },
            }
            const panel = {
                document: 'Orchard',
                get isOpen() {
                    return record.open
                },
                insertBlock: (text: string) => record.blocks.push(text) > 0,
                focus() {},
                resize: (height: number) => void record.heights.push(height),
                outline: () => '- apples\n  - pears',
                lineText: () => 'which trees fruit first',
                close: () => record.close(),
            }
            const mounted = options.mount(record.host, panel)
            opened.push(record)
            return panel
        }
        return opened
    }

    /** Meadow, with an inline panel registered as `meadow.notes`, and the context of its hidden frame. */
    async function withNotes(mount: (props: FramedInlinePanelProps) => void = () => {}, permissions: ExtensionPermission[] = ['documents.read', 'documents.write']) {
        let first: FramedExtensionContext | undefined
        const loop = loopFrames({
            activate(given) {
                const context = given as unknown as FramedExtensionContext
                first ??= context
                context.inlinePanels.register('meadow.notes', {
                    mount(_host, props) {
                        mount(props)
                        return { destroy() {} }
                    },
                })
            },
        } satisfies ExtensionModule)
        loop.files.set(`${BASE}dist/main.js`, 'export function activate() {}')
        loop.files.set(`${BASE}dist/main.css`, '.meadow{}')
        const { services } = fakeGraphServices()
        const host = createExtensionHost({
            catalogue: { extensions: [meadow({ permissions }) as CatalogueEntry], broken: [] },
            client: loop.deps.client,
            switches: createExtensionSwitches(memoryStorage()),
            framed: (framedEntry, report) => framedModule(framedEntry, loop.deps, report),
        })
        const opened = panelsOf(services)
        await host.start(services)
        await loop.settle()
        return { loop, host, services, opened, context: first! }
    }

    it('draws the content the extension registered in a frame under the line, with what the opener handed it, and the panel answers the frame', async () => {
        const seen: FramedInlinePanelProps[] = []
        const run = await withNotes((props) => void seen.push(props))
        const shown = run.context.editor.openPanel({ panel: 'meadow.notes', height: 240, at: 'caret-or-end', data: { topic: 'fruit' } })
        await run.loop.settle()
        expect(run.opened).toHaveLength(1)
        expect(run.opened[0].options).toMatchObject({ height: 240, at: 'caret-or-end' })
        const frame = run.loop.frame('inline-panel')
        expect(frame.options).toMatchObject({ surface: 'inline-panel', surfaceOf: 'meadow.notes', into: run.opened[0].host })
        expect(frame.init).toMatchObject({ role: { kind: 'inline-panel', name: 'meadow.notes' } })
        expect(seen[0].data).toEqual({ topic: 'fruit' })
        expect(seen[0].document).toBe('Orchard')

        await expect(seen[0].insertBlock('- plums')).resolves.toBe(true)
        expect(run.opened[0].blocks).toEqual(['- plums'])
        await expect(seen[0].outline()).resolves.toBe('- apples\n  - pears')
        // Meadow does not come with EtherPK, and the line's text is in the Proposed part of the API.
        await expect(seen[0].lineText()).rejects.toThrow('Proposed part')
        seen[0].resize(320.4)
        seen[0].resize(1_000_000)
        await run.loop.settle()
        expect(run.opened[0].heights).toEqual([320, 4000])

        seen[0].close()
        await run.loop.settle()
        await expect(shown.closed).resolves.toBe('closed')
        expect(run.opened[0].open).toBe(false)
        expect(frame.removed).toBe(true)
    })

    it('tells the opener the document can hold no panel, and starts no frame', async () => {
        const run = await withNotes()
        run.services.editor.openPanel = () => null
        const shown = run.context.editor.openPanel({ panel: 'meadow.notes' })
        await expect(shown.closed).resolves.toBe('unavailable')
        expect(run.loop.frames.filter((frame) => frame.options.surface === 'inline-panel')).toEqual([])
    })

    it('tells the opener why the Client closed the panel, and closes it for the opener', async () => {
        const run = await withNotes()
        const byClient = run.context.editor.openPanel({ panel: 'meadow.notes' })
        await run.loop.settle()
        run.opened[0].close('unavailable')
        await expect(byClient.closed).resolves.toBe('unavailable')

        const byOpener = run.context.editor.openPanel({ panel: 'meadow.notes' })
        await run.loop.settle()
        byOpener.close()
        await run.loop.settle()
        expect(run.opened[1].open).toBe(false)
        await expect(byOpener.closed).resolves.toBe('closed')
    })

    it('opens no panel under another extension’s name', async () => {
        const run = await withNotes()
        expect(() => run.context.editor.openPanel({ panel: 'garden.notes' })).toThrow('must start with "meadow."')
        run.loop.frame('extension').say({ type: 'call', id: 990001, method: 'editor.openPanel', args: [990002, { panel: 'garden.notes' }] })
        await run.loop.settle()
        expect(run.opened).toEqual([])
    })

    it('writes to the document and reads the outline only with the permissions for them', async () => {
        const seen: FramedInlinePanelProps[] = []
        const run = await withNotes((props) => void seen.push(props), [])
        run.context.editor.openPanel({ panel: 'meadow.notes' })
        await run.loop.settle()
        await expect(seen[0].insertBlock('- plums')).rejects.toThrow('documents.write')
        await expect(seen[0].outline()).rejects.toThrow('documents.read')
        await expect(seen[0].lineText()).rejects.toThrow('documents.read')
        expect(run.opened[0].blocks).toEqual([])
    })

    it('says in the panel why its content could not be drawn, when the code registered none of that name', async () => {
        const run = await withNotes()
        run.context.editor.openPanel({ panel: 'meadow.shed' })
        await run.loop.settle()
        expect(run.loop.problems.map((problem) => problem.message)).toEqual(['Meadow could not draw this. Meadow did not register the inline panel "meadow.shed".'])
    })

    it('draws its content again when its frame loads again, as when the editor moves the panel, and the panel still answers', async () => {
        const seen: FramedInlinePanelProps[] = []
        const run = await withNotes((props) => void seen.push(props))
        run.context.editor.openPanel({ panel: 'meadow.notes', data: { topic: 'fruit' } })
        await run.loop.settle()
        const frame = run.loop.frame('inline-panel')
        frame.loadAgain()
        await run.loop.settle()
        expect(seen).toHaveLength(2)
        expect(seen[1].data).toEqual({ topic: 'fruit' })
        await expect(seen[1].insertBlock('- plums')).resolves.toBe(true)
        expect(run.opened[0].open).toBe(true)
        expect(frame.removed).toBe(false)
        expect(run.loop.problems).toEqual([])
    })

    it('stops a frame that keeps loading again, and says so with a way to try again', async () => {
        const seen: FramedInlinePanelProps[] = []
        const run = await withNotes((props) => void seen.push(props))
        run.context.editor.openPanel({ panel: 'meadow.notes' })
        await run.loop.settle()
        const frame = run.loop.frame('inline-panel')
        for (let n = 0; n < 9; n++) {
            frame.loadAgain()
            await run.loop.settle()
        }
        expect(frame.removed).toBe(true)
        expect(run.loop.problems.map((problem) => problem.message)).toEqual(['Meadow could not draw this. Its frame kept loading again.'])
        run.loop.problems[0].retry()
        await run.loop.settle()
        expect(run.loop.frame('inline-panel').removed).toBe(false)
        expect(seen.length).toBeGreaterThan(8)
    })

    it('counts only the loads of the last ten seconds, so a panel the editor moves now and then keeps going', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
            const run = await withNotes()
            run.context.editor.openPanel({ panel: 'meadow.notes' })
            await run.loop.settle()
            const frame = run.loop.frame('inline-panel')
            for (let n = 0; n < 16; n++) {
                frame.loadAgain()
                await run.loop.settle()
                vi.setSystemTime(Date.now() + 1500)
            }
            expect(frame.removed).toBe(false)
            expect(run.loop.problems).toEqual([])
        } finally {
            vi.useRealTimers()
        }
    })

    it('closes its panels with the extension', async () => {
        const run = await withNotes()
        run.context.editor.openPanel({ panel: 'meadow.notes' })
        await run.loop.settle()
        await run.host.setOn('meadow', false)
        expect(run.opened[0].open).toBe(false)
        expect(run.loop.frames.every((frame) => frame.removed)).toBe(true)
    })
})
