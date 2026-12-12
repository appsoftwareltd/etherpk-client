<script lang="ts">
    import { getAppliedResolvedTheme } from '@appsoftwareltd/etherpk-shared/theme'
    import { EditorState, StateEffect } from '@codemirror/state'
    import { onMount } from 'svelte'
    import * as Y from 'yjs'

    import {
        DocumentView,
        type IndexDoc,
        type IndexSource,
        type RemoteGraphIndex,
        createInMemoryDocumentStore,
        createRemoteGraphIndex,
        inlineTransport,
        getActiveEditorView,
        getActiveGraphSettings,
        registerAppBlock,
        registerAugmentationRenderers,
        registerEditorCommands,
        registerLinkCommands,
        setActiveAssetStore,
        setActiveDocumentStore,
        setActiveGraphIndex,
        setActiveGraphSettings,
    } from '#lib/document/index.js'
    import {
        createCommandRegistry,
        createContributionRegistry,
        createEventBus,
        setActiveCommandRegistry,
        setActiveContributionRegistry,
    } from '#lib/surface/index.js'
    import { iconSvg, registerIcons } from '#lib/surface/icons.js'
    import { personSettings } from '#lib/person-settings/person-settings.js'
    import { conceptKey } from '#lib/document/backlinks/index.js'
    import { createDocumentsReader } from '#lib/agent-read/documents-reader.js'
    import { todayISO } from '#lib/document/calendar/month-grid-core.js'
    import { builtInCatalogue } from '#lib/extensions/built-ins.js'
    import { createExtensionAssets } from '#lib/extensions/extension-assets.js'
    import { openExtensionWindow } from '#lib/extensions/extension-window.js'
    import { graphRecords } from '#lib/extensions/graph-records.js'
    import { extensionPersonalRecords, memoryPersonalRecords } from '#lib/extensions/personal-records.js'
    import { extensionQuotes } from '#lib/extensions/quotes.svelte.js'
    import { extensionNameFilters } from '#lib/extensions/name-filters.svelte.js'
    import { extensionEmbeddedEditors } from '#lib/extensions/embedded-editors.svelte.js'
    import { openExtensionPanel } from '#lib/extensions/inline-panel.js'
    import { createDialogs } from '#lib/extensions/dialogs.js'
    import { createExtensionHost } from '#lib/extensions/host.js'
    import { browserSignIn } from '#lib/extensions/sign-in.js'
    import { insertBlock } from '#lib/document/view/block-insert.js'
    import { createExtensionSwitches } from '#lib/extensions/switches.js'
    import { RELEASE_VERSION } from '#lib/release.js'
    import { createAssetStore, createMemoryDirectoryAdapter } from '#lib/storage/index.js'
    import type { AssetStore } from '#lib/storage/fs/asset-store.js'
    import { performanceRecorder } from '#lib/diagnostics/performance.js'
    import {
        editorAnalysisDiagnostics,
        resetEditorAnalysisDiagnostics,
    } from '#lib/document/view/analysis/editor-analysis.js'
    import {
        browserImageFootprints,
        releaseActiveImageFootprints,
        setActiveImageFootprints,
    } from '#lib/document/view/augmentations/image-footprints.js'
    import {
        resetWikilinkDecorationDiagnostics,
        wikilinkDecorationDiagnostics,
    } from '#lib/document/view/augmentations/wikilink.js'
    import type { ViewRef } from '#lib/layout/index.js'
    import CommandBar from '#lib/layout/renderers/CommandBar.svelte'
    import ContextMenu from '#lib/surface/ui/ContextMenu.svelte'
    import { registerBlockCommands } from '#lib/document/commands/block-commands.js'
    import { registerPasteCommands } from '#lib/document/commands/paste-commands.js'
    import {
        browserFoldMemory,
        releaseActiveFoldMemory,
        setActiveFoldMemory,
    } from '#lib/document/view/augmentations/fold-memory.js'

    const store = createInMemoryDocumentStore({
        'doc-a':
            '# Doc A\n\nHello with a [[Wikilink]] and [[[[Physics]] Quantum Mechanics]].\n\n```\n[[NotALink]]\n```\n',
    })
    setActiveDocumentStore(store)

    // ?yjs=1 — the ADR 0010 gate: the editor buffer is a Y.Text through y-codemirror.next,
    // seeded from the store BEFORE mount so CM and Y.Text agree from the first frame.
    // The `window` guard is load-bearing: this route SSRs in dev, so this instance script
    // runs once server-side (no window → non-yjs) and again during hydration before
    // DocumentView's onMount creates the editor.
    const yjsMode =
        typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('yjs')
    const ydoc = yjsMode ? new Y.Doc() : undefined
    const ytext = ydoc?.getText('content')
    if (ytext) ytext.insert(0, store.open('doc-a').getText())

    // An in-memory Asset store so the upload routes (slash command, drag-and-drop) work
    // in the harness without a real directory.
    const assetStore = createAssetStore(createMemoryDirectoryAdapter({ now: () => Date.now() }))
    // Test hook (`__holdUploads` below): while held, each save reports half its bytes and then waits,
    // so a spec can edit the document, or watch a dialog's progress, while an upload is in flight. A
    // memory store otherwise saves before a person could do either.
    let uploadsHeld: { gate: Promise<void>; release: () => void } | null = null
    const heldAssetStore: AssetStore = new Proxy(assetStore, {
        get(target, prop) {
            if (prop !== 'save') {
                const value = Reflect.get(target, prop)
                return typeof value === 'function' ? value.bind(target) : value
            }
            return async (input: Parameters<AssetStore['save']>[0], onBytes?: (delta: number) => void) => {
                const held = uploadsHeld
                if (!held) return target.save(input, onBytes)
                const half = Math.floor(input.bytes.length / 2)
                onBytes?.(half)
                await held.gate
                // The store reports every byte again; pass on only the ones not reported yet.
                let reported = half
                return target.save(input, (delta) => {
                    const skip = Math.min(reported, delta)
                    reported -= skip
                    if (delta > skip) onBytes?.(delta - skip)
                })
            }
        },
    })
    setActiveAssetStore(heldAssetStore)

    // Image footprints kept in this browser as a graph's are, under a graph id of the harness's
    // own, so a spec can reload and find them (image-footprints.ts). Set before the editor mounts;
    // never on the server render.
    const footprints = typeof window === 'undefined' ? null : browserImageFootprints('dev-editor')
    if (footprints) setActiveImageFootprints(footprints)
    // The bullets folded here, kept as a graph's are (fold-memory.ts), so a spec can reload and find them.
    const folds = typeof window === 'undefined' ? null : browserFoldMemory('dev-editor')
    if (folds) setActiveFoldMemory(folds)

    // The Command + Contribution registries so the `/` Command Menu has commands to offer
    // (mirrors the /graph/[where]/[name] composition root). Editor commands reach the focused editor
    // through the active-view accessor that DocumentView publishes on mount.
    const commandRegistry = createCommandRegistry()
    const contributions = createContributionRegistry()
    setActiveCommandRegistry(commandRegistry)
    setActiveContributionRegistry(contributions)
    const detachEditorCommands = registerEditorCommands(commandRegistry, contributions)
    const detachLinkCommands = registerLinkCommands(commandRegistry, contributions)
    // The line and block menus' rows, which the workspace registers (the menu is hosted below).
    const detachPasteCommands = registerPasteCommands(commandRegistry, contributions)
    const detachBlockCommands = registerBlockCommands(commandRegistry, contributions)
    // The built-in Augmentation renderers (mermaid, math) — ADR 0022.
    const detachRenderers = registerAugmentationRenderers(contributions)
    // The App Block: an `app` fence runs in a sandboxed frame (ADR 0219).
    // `?appShared` stands in for a graph with other members, which the harness has no way to be.
    const detachAppBlock = registerAppBlock(contributions, typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('appShared') ? { shared: async () => true } : {})
    // Every extension, started as a graph starts them, so a Map Block draws over its `map` fence and
    // `/map` is offered, and an extension side-loaded in development (`ETHERPK_DEV_EXTENSIONS`) draws
    // its fences here too. The harness has no Layout, so a View an extension supplies is never drawn,
    // and no Sync Server, so a map's search says what can be typed instead.
    const extensionHost = createExtensionHost({
        catalogue: builtInCatalogue,
        switches: createExtensionSwitches(),
        client: {
            clientVersion: RELEASE_VERSION,
            dev: true,
            isDark: () => getAppliedResolvedTheme() === 'dark',
            iconSvg,
            storage: typeof localStorage === 'undefined' ? undefined : localStorage,
            settings: personSettings(),
            dialogs: createDialogs(),
            signIn: browserSignIn(),
        },
    })

    // A fixed graph index so the wikilink-completion popover has concepts to offer:
    // existing pages + an alias + a journal, plus a "pageless" concept referenced
    // only by a wikilink ([[Relativity]] has no page).
    const indexDocs: IndexDoc[] = [
        { concept: 'Physics', kind: 'page', aliases: ['Phys'], text: '' },
        { concept: 'Quantum Mechanics', kind: 'page', aliases: [], text: '' },
        { concept: 'Project', kind: 'page', aliases: [], text: '' },
        // A real page whose name nests a wikilink (a scoped concept) — must be linkable.
        { concept: 'This is a [[Mini Inside]] new page tab', kind: 'page', aliases: [], text: '' },
        { concept: '2026-06-25', kind: 'journal', aliases: [], text: '- see [[Relativity]]' },
    ]
    const indexListeners = new Set<(change?: { concept: string }) => void>()
    const indexSource: IndexSource = {
        snapshotForIndex: async () => indexDocs,
        snapshotDocument: (concept) => indexDocs.find((doc) => doc.concept === concept) ?? null,
        onChange(listener) {
            indexListeners.add(listener)
            return () => indexListeners.delete(listener)
        },
    }
    let graphIndex: RemoteGraphIndex | undefined

    const view: ViewRef = { kind: 'document', target: 'doc-a' }
    let externalText = $state('# Doc A (external)\n\nReplaced from outside.')
    let readout = $state('')
    let indexReady = $state(false)

    function pushExternal() {
        store.setText('doc-a', externalText)
    }
    function readBack() {
        readout = store.open('doc-a').getText()
    }

    onMount(() => {
        // Dev-only seed: `?displaysize=300` primes the graph's default image display size before
        // the editor mounts, so e2e can prove the Graph Settings → upload path without a real
        // etherpk/settings.json. Client-only (it reads location), so it lives here rather than at
        // module scope.
        const params = new URLSearchParams(window.location.search)
        const displaySize = params.get('displaysize')
        setActiveGraphSettings({
            ...(displaySize ? { defaultMaxImageDisplaySize: displaySize } : {}),
        })

        // Test hooks (e2e only): seed arbitrary document content, and read the caret's position
        // relative to its line — so a Playwright test can assert exactly where a click lands.
        const w = window as unknown as Record<string, unknown>
        w.__setDoc = (text: string) => {
            store.setText('doc-a', text)
            // Over a Y.Text the buffer is the Y.Text: written under an origin of its own, which the
            // undo manager does not track, so the seed is no step to undo.
            if (ydoc && ytext && ytext.toString() !== text) {
                ydoc.transact(() => {
                    ytext.delete(0, ytext.length)
                    ytext.insert(0, text)
                }, 'harness seed')
            }
        }
        w.__getDoc = () => getActiveEditorView()?.state.doc.toString() ?? null
        // Hold every upload that starts from now on half way, until `__releaseUploads()`.
        w.__holdUploads = () => {
            if (uploadsHeld) return // already held: one release lets every held upload go
            let release = () => {}
            const gate = new Promise<void>((resolve) => (release = resolve))
            uploadsHeld = { gate, release }
        }
        w.__releaseUploads = () => {
            uploadsHeld?.release()
            uploadsHeld = null
        }
        // Every range of the selection, the main one, and whether a caret stands past the end of its
        // line (code-carets.ts draws those itself): what a history step must give back whole.
        w.__getSelection = () => {
            const view = getActiveEditorView()
            if (!view) return null
            const { ranges, mainIndex } = view.state.selection
            return { ranges: ranges.map((range) => [range.anchor, range.head]), main: mainIndex, virtual: view.dom.classList.contains('gk-virtual-carets') }
        }
        // A document that cannot be written, as nothing else in this harness makes one.
        w.__setReadOnly = () => getActiveEditorView()?.dispatch({ effects: StateEffect.appendConfig.of(EditorState.readOnly.of(true)) })
        // Raw change (no keymap) — e2e uses it to simulate a paste and prove the fence-guard backstop.
        // Raw deletion (no keymap): a block cut or deleted elsewhere, as Bombadil's uploads run deletes one.
        w.__deleteRaw = (from: number, to: number) => getActiveEditorView()?.dispatch({ changes: { from, to } })
        w.__insertRaw = (pos: number, text: string) => {
            const view = getActiveEditorView()
            if (view) view.dispatch({ changes: { from: pos, insert: text } })
        }
        w.__setCaret = (pos: number) => {
            const view = getActiveEditorView()
            if (!view) return
            view.focus()
            view.dispatch({ selection: { anchor: pos } })
        }
        // An edit and a caret brought into view in one task, as a key that types and moves does:
        // the edit queues the overlays' redraw, and the scroll is still to come when it runs.
        w.__editThenShowCaret = (at: number, text: string, caret: number) => {
            const view = getActiveEditorView()
            if (!view) return
            view.dispatch({ changes: { from: at, insert: text } })
            view.dispatch({ selection: { anchor: caret + text.length }, scrollIntoView: true })
        }
        w.__setSelection = (anchor: number, head: number) => {
            const view = getActiveEditorView()
            if (!view) return
            view.focus()
            view.dispatch({ selection: { anchor, head } })
        }
        // CM's own coords→pos mapping at a viewport point — for diagnosing click-placement drift
        // (stale height map vs DOM hit-test) without reaching into the view from a test.
        w.__posAtCoords = (x: number, y: number) => getActiveEditorView()?.posAtCoords({ x, y }) ?? null
        // Per-line drift between CM's HEIGHT MAP (lineBlockAt — what click mapping consults) and
        // the real DOM — pinpoints which block above a line mis-measures. The DOM side is the
        // line's own box, which is what the height map models: a character's rectangle
        // (coordsAtPos) sits inside it by an amount that differs between browsers, and between a
        // line of text and a blank one.
        w.__lineDrift = () => {
            const view = getActiveEditorView()
            if (!view) return null
            const out: Array<{ n: number; hmTop: number; realTop: number; drift: number }> = []
            for (let n = 1; n <= view.state.doc.lines; n++) {
                const pos = view.state.doc.line(n).from
                const { node } = view.domAtPos(pos)
                const line = (node instanceof Element ? node : node.parentElement)?.closest(".cm-line")
                if (!line) continue
                const block = view.lineBlockAt(pos)
                const realTop = line.getBoundingClientRect().top - view.documentTop
                out.push({ n, hmTop: Math.round(block.top), realTop: Math.round(realTop), drift: Math.round(block.top - realTop) })
            }
            return out
        }
        // An inline panel (ADR 0147) at the caret's line, drawn as a text field and a button that
        // puts a block in through the panel, so a spec can drive the panel without an extension.
        // Returns the panel's index for `__closePanel`, or null where no panel can go.
        const panels: Array<{ close(): void }> = []
        w.__openPanel = (height: number, block: string) => {
            const view = getActiveEditorView()
            const panel = view
                ? openExtensionPanel(view, {
                      height,
                      mount(host, opened) {
                          const field = host.appendChild(document.createElement('textarea'))
                          field.setAttribute('data-testid', 'dev-panel-field')
                          const button = host.appendChild(document.createElement('button'))
                          button.setAttribute('data-testid', 'dev-panel-insert')
                          button.textContent = 'Put in'
                          button.addEventListener('click', () => opened.insertBlock(block))
                          // The host is in the page only once CodeMirror has placed the widget.
                          requestAnimationFrame(() => field.focus())
                          return { destroy: () => host.replaceChildren() }
                      },
                  })
                : null
            if (!panel) return null
            panels.push(panel)
            return panels.length - 1
        }
        w.__closePanel = (index: number) => panels[index]?.close()
        w.__caret = () => {
            const view = getActiveEditorView()
            if (!view) return null
            const { head, anchor } = view.state.selection.main
            const line = view.state.doc.lineAt(head)
            return { head, anchor, lineFrom: line.from, lineTo: line.to, col: head - line.from, lineText: line.text }
        }
        // Override the default code language used by fence completion (ADR 0018).
        w.__setDefaultCodeLanguage = (lang: string) => {
            setActiveGraphSettings({ ...getActiveGraphSettings(), defaultCodeLanguage: lang })
        }
        // Read a line's computed clamp styling. Resolve via the source position (not nth `.cm-line`),
        // so a block widget above the line doesn't shift the index.
        w.__lineStyle = (n: number) => {
            const view = getActiveEditorView()
            if (!view) return null
            let el: Node | null = view.domAtPos(view.state.doc.line(n).from).node
            if (el && el.nodeType === Node.TEXT_NODE) el = el.parentElement
            while (el && !(el as HTMLElement).classList?.contains('cm-line')) el = (el as HTMLElement).parentElement
            if (!el) return null
            const s = getComputedStyle(el as HTMLElement)
            return { paddingLeft: s.paddingLeft, textIndent: s.textIndent }
        }
        w.__measureEditorTransaction = async (kind: 'edit' | 'selection') => {
            const editor = getActiveEditorView()
            if (!editor) throw new Error('Editor is not mounted')
            const dimensions = {
                lines: editor.state.doc.lines,
                bytes: new TextEncoder().encode(editor.state.doc.toString()).byteLength,
            }
            const startedAt = performance.now()
            if (kind === 'edit') {
                const at = editor.state.selection.main.head
                performanceRecorder.measure('editor.transaction', dimensions, () => {
                    editor.dispatch({ changes: { from: at, insert: 'x' } })
                })
            } else {
                const next = Math.min(editor.state.doc.length, editor.state.selection.main.head + 1)
                performanceRecorder.measure('editor.selection', dimensions, () => {
                    editor.dispatch({ selection: { anchor: next } })
                })
            }
            const transactionMs = performance.now() - startedAt
            const frameStartedAt = performance.now()
            await performanceRecorder.measureAsync('editor.next-frame', dimensions, () =>
                new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
            )
            return {
                kind,
                transactionMs,
                nextFrameMs: performance.now() - frameStartedAt,
                ...dimensions,
            }
        }
        w.__performanceMetrics = () => performanceRecorder.snapshot()
        w.__editorDiagnostics = () => ({
            ...editorAnalysisDiagnostics(),
            wikilinkDecorationBuilds: wikilinkDecorationDiagnostics().builds,
        })
        w.__resetEditorDiagnostics = () => {
            resetEditorAnalysisDiagnostics()
            resetWikilinkDecorationDiagnostics()
        }
        w.__changeIndexDoc = (concept: string, text: string) => {
            const doc = indexDocs.find((candidate) => candidate.concept === concept)
            if (!doc) throw new Error(`Unknown index fixture: ${concept}`)
            doc.text = text
            for (const listener of indexListeners) listener({ concept })
        }

        const detachExtensionIcons = registerIcons(extensionHost.icons())
        /** The harness's Personal Records, in memory for the page's life. */
        const devPersonalRecords = memoryPersonalRecords()
        const media = window.matchMedia('(min-width: 1024px)')
        void extensionHost.start({
            graphId: 'dev-editor',
            commands: commandRegistry,
            contributions,
            events: createEventBus('dev-editor'),
            index: {
                allConcepts: () => graphIndex?.allConcepts() ?? [],
                linkGraph: () => (graphIndex ? graphIndex.linkGraph() : Promise.reject(new Error("The harness's index is not open."))),
                onUpdated: (listener) => graphIndex?.onUpdated(listener) ?? (() => {}),
            },
            layout: {
                openView: (view) => console.debug('[dev-editor] open view', view),
                reveal: () => {},
                closeView: () => {},
                openDocument: (concept) => console.debug('[dev-editor] open document', concept),
                activeDocument: () => 'doc-a',
                activeFile: () => null,
                isDesktop: () => media.matches,
                // The harness's documents are in memory, never a Draft.
                isDraft: () => false,
                openWindow: (options) => openExtensionWindow(options),
            },
            concepts: { key: conceptKey, canonicalName: (name) => name },
            keybindings: { add: () => () => {} },
            notify: (text) => console.debug(text),
            // The harness raises no menus on tasks.
            menuTask: () => null,
            // The harness holds no Protected Document.
            isProtected: () => false,
            // The harness's documents are its index fixtures (ADR 0147).
            documents: createDocumentsReader({
                source: {
                    list: () => indexDocs.map(({ concept, kind, aliases }) => ({ concept, kind, aliases })),
                    texts: async (concepts) => new Map(indexDocs.filter((doc) => concepts.includes(doc.concept)).map((doc) => [doc.concept, doc.text])),
                },
                index: () => graphIndex ?? null,
                today: () => todayISO(),
            }),
            records: (extensionId) => graphRecords('dev-editor', extensionId),
            personalRecords: (extensionId) => extensionPersonalRecords(devPersonalRecords, extensionId),
            quotes: extensionQuotes(),
            embeddedEditors: extensionEmbeddedEditors(),
            nameFilters: extensionNameFilters(
                { isDesktop: () => media.matches },
                { allConcepts: () => graphIndex?.allConcepts() ?? [], onUpdated: (listener) => graphIndex?.onUpdated(listener) ?? (() => {}) },
            ),
            assets: createExtensionAssets({ store: () => null, view: async () => {} }),
            editor: {
                insertBlock(text, options) {
                    const view = getActiveEditorView()
                    return view ? insertBlock(view, text, options) : false
                },
                openPanel: (options) => openExtensionPanel(getActiveEditorView(), options),
                // The harness has no graph to write a Block or a journal entry into.
                blockAtCaret: () => null,
                replaceBlock: () => Promise.reject(new Error('The editor harness has no graph to write to.')),
            },
            journal: { add: () => Promise.reject(new Error('The editor harness has no journal to write to.')) },
        })

        void (async () => {
            graphIndex = createRemoteGraphIndex(indexSource, inlineTransport(), { graphId: 'dev-editor' })
            await graphIndex.refresh()
            setActiveGraphIndex(graphIndex)
            indexReady = true
        })()
        return () => {
            detachRenderers()
            detachAppBlock()
            extensionHost.stop()
            detachExtensionIcons()
            detachEditorCommands()
            detachLinkCommands()
            detachPasteCommands()
            detachBlockCommands()
            setActiveGraphIndex(null)
            graphIndex?.dispose()
            setActiveDocumentStore(null)
            setActiveAssetStore(null)
            assetStore.dispose()
            if (footprints) {
                releaseActiveImageFootprints(footprints)
                footprints.dispose()
            }
            if (folds) {
                releaseActiveFoldMemory(folds)
                folds.dispose()
            }
            setActiveGraphSettings({})
            setActiveCommandRegistry(null)
            setActiveContributionRegistry(null)
        }
    })
</script>

<svelte:head><title>/dev/editor</title></svelte:head>

<div class="harness">
    <div class="bar" data-testid="editor-command-bar">
        <button data-testid="editor-read-back" onclick={readBack}>read store</button>
        <button data-testid="editor-push-external" onclick={pushExternal}>push external</button>
        {#if indexReady}<span data-testid="editor-index-ready">index ready</span>{/if}
        {#if yjsMode}<span data-testid="editor-yjs-mode">yjs</span>{/if}
        <pre data-testid="editor-readout">{readout}</pre>
    </div>
    <div class="surface">
        {#key view.target}
            <DocumentView {view} {ytext} />
        {/key}
    </div>
    <!-- The mobile Command Bar, mounted here so its button → Command → editor path is
         exercised against a real DocumentView and the registered editor Commands. -->
    <CommandBar />
</div>
<!-- The Context Menu the workspace hosts once: the line and block menus open in it. -->
<ContextMenu />

<style>
    .harness {
        /* Fill the (app) content area beneath the full-width top navbar
           (h-14 = 3.5rem), matching /dev/layout. inset:0 would overlap the
           sticky navbar and intercept clicks on the command bar. */
        position: fixed;
        inset: 3.5rem 0 0 0;
        display: grid;
        grid-template-rows: auto 1fr auto;
        background: var(--gk-surface-1);
        color: var(--gk-text-default);
    }
    .bar {
        display: flex;
        gap: 0.5rem;
        align-items: center;
        padding: 0.4rem 0.5rem;
        border-bottom: 1px solid var(--gk-border-soft);
    }
    .bar pre {
        margin: 0;
        font:
            12px/1.4 ui-monospace,
            monospace;
        opacity: 0.8;
    }
    .surface {
        min-height: 0;
    }
</style>
