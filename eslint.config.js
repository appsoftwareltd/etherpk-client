import js from '@eslint/js'
import globals from 'globals'
import svelte from 'eslint-plugin-svelte'
import svelteParser from 'svelte-eslint-parser'
import tseslint from 'typescript-eslint'

/**
 * Lint configuration for the workspace.
 *
 * Without it, the `// eslint-disable-next-line` directives scattered through the codebase would
 * be inert and the formatting conventions (4 space indent, no semicolons, single quotes) would
 * rest on habit alone. With several agents contributing, habit drifts.
 *
 * Deliberately NOT type-aware. The type-aware rules need a program per package and would
 * roughly double the run time for rules that `pnpm -r check` already covers far better:
 * svelte-check plus `tsc --noEmit` is the type authority here, and this is the correctness and
 * consistency layer beside it. If a type-aware rule is ever worth the cost, add it as a
 * separate, narrowly scoped config block rather than switching the whole thing over.
 *
 * Formatting is not enforced here either. Prettier and ESLint disagree about Svelte templates
 * often enough that adding one would mean reformatting 875 files in a change that is supposed
 * to be about correctness. `.editorconfig` carries the whitespace conventions for editors, and
 * the rules below are the ones that catch mistakes rather than preferences.
 */

/**
 * The Client modules each compiled-in Built-in Extension imports (ADR 0121): recorded exceptions
 * to the rule that an extension reaches the Client only through the Extension API. Each is an
 * exact import specifier: a `#lib` module, a SvelteKit module or a package of this repository.
 * The list may only shrink, as the API grows to cover what an extension needs. A new import of
 * the Client from one of these extensions fails lint until it is added here, where a reviewer
 * sees it.
 */
export const CLIENT_IMPORT_EXCEPTIONS = {
    kanban: [
        // The Board Filter's Due control is the Tasks View's (2026-11-19).
        '#lib/components/ChoiceDropdown.svelte',
        // The board's filter boxes are the Tasks View's (2026-11-20).
        '#lib/components/FilterInput.svelte',
        // The board's divider moved into the Client with the Task Editor's part box, so the Client's
        // own form and Block Editor draw the same handle (2026-12-08, ADR 0224).
        '#lib/components/part-box/separator.js',
        '#lib/document/active-editor.js',
        '#lib/document/backlinks/index.js',
        '#lib/document/caret-concepts.js',
        '#lib/document/commands/agent-instruction-commands.js',
        // The board and the Tasks View watch the documents their tasks come from (2026-11-17).
        '#lib/document/document-watch.js',
        '#lib/document/index-db-sqlite.js',
        '#lib/document/index-db.js',
        '#lib/document/index-derive.js',
        '#lib/document/index-worker/client.js',
        '#lib/document/inline-parts.js',
        // The Graph Kanban's concept box offers names as the Tasks View's Name Filter does (2026-11-20).
        '#lib/document/name-match.js',
        '#lib/document/open-concept.js',
        '#lib/document/settle-scheduler.js',
        '#lib/document/task-due-window.js',
        '#lib/document/task-filter-labels.js',
        '#lib/document/task-priority-colour.js',
        '#lib/document/task-tags.js',
        '#lib/document/task-write.js',
        '#lib/document/types.js',
        '#lib/document/view/DocumentView.svelte',
        '#lib/document/view/augmentations/concept-picker.js',
        '#lib/document/view/editor-document.js',
        '#lib/extensions/catalogue.js',
        '#lib/extensions/scoped-context.js',
        '#lib/extensions/svelte-view.svelte.js',
        '#lib/extensions/testing.js',
        '#lib/layout/breakpoint.js',
        '#lib/layout/index.js',
        '#lib/layout/view-ref.js',
        '#lib/surface/active-bus.js',
        '#lib/surface/command-menu.js',
        '#lib/surface/context-menu-store.js',
        '#lib/surface/context-menu.js',
        '#lib/surface/icons.js',
        '#lib/workspace/workspace-services.js',
    ],
    maps: [
        '$app/env',
        '$app/env/public',
        '#lib/document/active-asset-store.js',
        '#lib/document/active-editor.js',
        '#lib/document/backlinks/backlink-index.js',
        '#lib/document/backlinks/index.js',
        '#lib/document/caret-concepts.js',
        '#lib/document/commands/editor-commands.js',
        '#lib/document/fence-body.js',
        '#lib/document/index-map-items.js',
        '#lib/document/index-worker/client.js',
        '#lib/document/map-text.js',
        '#lib/document/outliner.js',
        '#lib/document/publish/map-picture-renderer.js',
        '#lib/document/publish/publish.js',
        '#lib/document/view/analysis/editor-analysis.js',
        '#lib/document/view/augmentations/concept-picker.js',
        '#lib/document/view/augmentations/interactive-fence-contract.js',
        '#lib/document/view/augmentations/interactive-fence-state.js',
        '#lib/document/view/augmentations/interactive-fence.js',
        '#lib/document/view/body-writable.js',
        '#lib/document/view/editor-document.js',
        '#lib/extensions/catalogue.js',
        '#lib/extensions/host.js',
        '#lib/extensions/scoped-context.js',
        '#lib/extensions/svelte-view.svelte.js',
        '#lib/extensions/switches.js',
        '#lib/extensions/testing.js',
        '#lib/layout/view-ref.js',
        '#lib/native/bridge.js',
        '#lib/storage/fs/asset-store.js',
        '#lib/storage/index.js',
        '#lib/surface/command-menu.js',
        '#lib/surface/context-menu.js',
        '#lib/surface/contribution-registry.js',
        '#lib/surface/icons.js',
        '#lib/surface/index.js',
        '#lib/sync/sync-api.js',
        '#lib/sync/sync-deployment.js',
        '#lib/workspace/workspace-services.js',
        '@appsoftwareltd/etherpk-shared',
    ],
}

/** A regular expression source matching `text` exactly. */
const literally = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * What an extension may not import (ADR 0121): the Client, by its aliases (`#lib`, and SvelteKit's
 * `$env` and `$app`) or by a path into `apps/`, and any of the repository's own packages but the
 * Extension API, which takes in other extensions. `allowed` lists the exact specifiers a
 * compiled-in extension is still let import.
 */
function extensionImportRule(allowed = []) {
    const exceptions = allowed.length > 0 ? `(?!(${allowed.map(literally).join('|')})$)` : ''
    return [
        'error',
        {
            patterns: [
                {
                    regex: `^${exceptions}(#lib|\\$lib|\\$env|\\$app)(/|$)`,
                    message:
                        'An extension reaches the Client only through @appsoftwareltd/etherpk-extension-api (ADR 0121). A compiled-in extension may keep the imports eslint.config.js records, and no more.',
                },
                { regex: '(^|/)apps/', message: 'An extension reaches the Client only through @appsoftwareltd/etherpk-extension-api (ADR 0121).' },
                {
                    regex: `^${exceptions}@appsoftwareltd/etherpk-(?!extension-api(/|$))`,
                    message: "An extension imports no other package of this repository but the Extension API, so it never depends on another extension's code (ADR 0121).",
                },
            ],
        },
    ]
}

/**
 * What the Client may not import (ADR 0121): any extension's package or folder. It finds the
 * Built-in Extensions by a build-time glob and the Vite plugin instead, so an extension is added
 * or removed without the Client naming it. `allowed` lets the Headless Client, which loads no
 * extension, import the Graph View's pure model, and the picture drawing of maps and drawings.
 */
function clientImportRule(allowed = []) {
    const exceptions = ['api(/|$)', ...allowed.map((path) => `${literally(path)}$`)].join('|')
    return [
        'error',
        {
            patterns: [
                {
                    regex: `^@appsoftwareltd/etherpk-extension-(?!${exceptions})`,
                    message: 'The Client names no extension (ADR 0121): it finds the Built-in Extensions by their manifests (src/lib/extensions/built-ins.ts).',
                },
                { regex: '^(\\.\\./)+extensions/', message: 'The Client names no extension (ADR 0121): it finds the Built-in Extensions by their manifests (src/lib/extensions/built-ins.ts).' },
            ],
        },
    ]
}

/**
 * The HTML sinks Trusted Types guards (ADR 0130), as `no-restricted-syntax` entries. `message` gives
 * each sink's message: the Client points at its helper for that sink, an extension at what it
 * does instead.
 */
function htmlSinkRules(message) {
    return [
        { selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]', message: message('innerHTML') },
        { selector: 'AssignmentExpression[left.property.name="srcdoc"], SvelteAttribute[key.name="srcdoc"]', message: message('srcdoc') },
        { selector: 'CallExpression[callee.property.name="parseFromString"]', message: message('parseFromString') },
        {
            selector:
                'CallExpression[callee.property.name="insertAdjacentHTML"], CallExpression[callee.object.name="document"][callee.property.name=/^(write|writeln)$/]',
            message: message('write'),
        },
    ]
}

/**
 * Work passed to an optional call: `callback?.(await write())` skips the write itself when nobody
 * listens, since an optional call that stops evaluates none of its arguments (a new task from
 * `/Create a Task` was never written, 2026-12-09). Do the work first, then hand its result on.
 */
const WORK_IN_OPTIONAL_CALL = [
    {
        selector: 'CallExpression[optional=true] > AwaitExpression.arguments',
        message: 'An optional call skips its arguments when the callee is missing: await the work first, then pass its result (const done = await work(); callback?.(done)).',
    },
]

/**
 * "Today" read once and kept (AGENTS.md, Time-dependent state): a tab stays open for days, so a
 * component or module that holds `todayISO()` from when it loaded shows yesterday's date after
 * midnight. Reading it inside a function, an effect or a `$derived.by` body is the fix.
 */
const CACHED_TODAY_MESSAGE = 'Call todayISO() at the moment of use, not once when the component or module loads: tabs stay open for days.'
const CACHED_TODAY = [
    'SvelteScriptElement > VariableDeclaration > VariableDeclarator > CallExpression[callee.name="todayISO"]',
    'SvelteScriptElement > VariableDeclaration > VariableDeclarator > CallExpression > CallExpression[callee.name="todayISO"]',
    'Program > VariableDeclaration > VariableDeclarator > CallExpression[callee.name="todayISO"]',
    'Program > ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > CallExpression[callee.name="todayISO"]',
    'PropertyDefinition > CallExpression[callee.name="todayISO"]',
    'PropertyDefinition > CallExpression > CallExpression[callee.name="todayISO"]',
].map((selector) => ({ selector, message: CACHED_TODAY_MESSAGE }))

/** `rule`, a `no-restricted-imports` setting, with `patterns` refused as well. */
function withPatterns(rule, ...patterns) {
    const [level, options] = rule
    return [level, { ...options, patterns: [...options.patterns, ...patterns] }]
}

/**
 * The `etherpk-icons` policy passes markup as it is, which is safe only because its one caller, the
 * icon table, holds constant text (ADR 0130). Every other icon comes from `iconSvg`.
 */
const TRUSTED_ICON_IMPORT = {
    group: ['**/security/trusted-types', '$lib/security/trusted-types'],
    importNames: ['trustedIconMarkup'],
    message: 'Icon markup comes from iconSvg in $lib/surface/icons, whose table is constant text (ADR 0130).',
}

export default tseslint.config(
    {
        ignores: [
            '**/node_modules/**',
            '**/build/**',
            // The Installed Build (ADR 0209): the Client's built files, which every Native App packages.
            'apps/client/build-installed*/**',
            // The desktop app's packaged output and the Android app's Gradle output.
            'apps/desktop/release/**',
            'apps/android/**/build/**',
            'apps/android/.gradle/**',
            '**/dist/**',
            '**/.svelte-kit/**',
            // The files of the Demo Graph and of this repository's two graph folders: a library an app there
            // imports is another project's built file, kept as it was published.
            'apps/client/static/demo-graph/assets/**',
            'blog/assets/**',
            'docs/public/assets/**',
            '**/playwright-report*/**',
            '**/test-results/**',
            // Generated: the dated report tree and the v8 coverage HTML it copies in.
            'reports/**',
            '**/coverage/**',
            'resources/**',
            // The explainer video is its own pnpm root with its own checks (ADR 0105).
            'video/**',
            // Git worktrees Claude Code creates inside the repository: whole checkouts, each
            // linted by a run of its own. Relative to this file, so a run inside one still lints it.
            '.claude/worktrees/**',
            // Handoff notes and reproduction scripts: gitignored, so they exist only in the checkout
            // that wrote them and CI never lints them. One here would otherwise stop every push from it.
            'handoff/**',
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    ...svelte.configs.recommended,
    {
        languageOptions: {
            globals: { ...globals.browser, ...globals.node },
        },
        rules: {
            // The codebase's own convention, and the reason several directives above exist.
            '@typescript-eslint/no-explicit-any': 'error',
            // `catch {}` with no binding is used deliberately throughout; an unused CAUGHT
            // binding is the mistake worth flagging. Leading underscore is the opt-out.
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                    destructuredArrayIgnorePattern: '^_',
                },
            ],
            // `console.log` is the one to catch: on the server the structured logger is the
            // sanctioned path, and in the browser these diagnostics carry a subsystem prefix
            // and are read during development. warn/error/debug are deliberate; log is a
            // leftover.
            'no-console': ['error', { allow: ['debug', 'warn', 'error'] }],
            // Flags every Set and Map in a Svelte file. Every site it finds here is either
            // non-reactive bookkeeping (a `const` dismissal set, a listener registry, a pane
            // handle map) or a `$state` Set that is REASSIGNED rather than mutated, which is
            // already a correct reactivity pattern. The rule cannot tell those apart from the
            // mistake it is looking for, so it is only producing false positives here.
            'svelte/prefer-svelte-reactivity': 'off',
            // Every site it flags is a `$state` seeded by an $effect for a browser-only value
            // (btoa, WebAuthn support, a prop mirror already marked state_referenced_locally).
            // A writable $derived would evaluate during SSR, which is the thing the effect
            // exists to avoid. Worth revisiting per component, not as a blanket rewrite.
            'svelte/prefer-writable-derived': 'off',
            // Requires SvelteKit's resolve() around every href and goto. A reasonable
            // convention, and adopting it means touching 80 navigation sites across the three
            // apps, which is its own change with its own testing. Off rather than 'warn' so
            // the lint output stays a list of things to act on.
            'svelte/no-navigation-without-resolve': 'off',
        },
    },
    {
        files: ['**/*.svelte', '**/*.svelte.ts'],
        languageOptions: {
            parser: svelteParser,
            parserOptions: { parser: tseslint.parser },
        },
    },
    {
        // Trusted Types (ADR 0130). The Client's CSP refuses a plain string at an HTML sink unless
        // a named policy made it, and its own sinks go through `lib/security/trusted-types.ts`, so
        // a string from a document reaches one only through the default policy, which sanitizes it.
        // The browser enforces that at run time; this says where at the line.
        files: ['apps/client/src/**/*.ts', 'apps/client/src/**/*.svelte'],
        ignores: ['apps/client/src/lib/security/trusted-types.ts', 'apps/client/src/**/*.test.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                ...htmlSinkRules(
                    (sink) =>
                        ({
                            innerHTML: 'Use setTrustedMarkup from $lib/security/trusted-types (Trusted Types, ADR 0130).',
                            srcdoc: 'Use setSandboxedSrcdoc from $lib/security/trusted-types (Trusted Types, ADR 0130).',
                            parseFromString: 'Use parseInertHtml from $lib/security/trusted-types (Trusted Types, ADR 0130).',
                        })[sink] ?? 'Write markup through $lib/security/trusted-types (Trusted Types, ADR 0130).',
                ),
                ...CACHED_TODAY,
                ...WORK_IN_OPTIONAL_CALL,
            ],
        },
    },
    {
        // Extension code runs under the Client's Trusted Types too (ADR 0130), with no policy of its
        // own and no reach to the Client's sink helpers, so it writes no HTML at all: it builds
        // elements with the DOM and draws icons with `context.icons.svg`, whose markup the Client
        // made. Nor may it create a policy.
        files: ['extensions/**/*.{ts,js,svelte}'],
        ignores: ['extensions/**/*.test.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                ...htmlSinkRules(
                    () =>
                        'An extension writes no HTML (Trusted Types, ADR 0130): build elements with the DOM, and draw icons with context.icons.svg.',
                ),
                {
                    selector: 'CallExpression[callee.property.name="createPolicy"]',
                    message: 'An extension creates no Trusted Types policy (ADR 0130).',
                },
                ...CACHED_TODAY,
                ...WORK_IN_OPTIONAL_CALL,
            ],
        },
    },
    {
        // Tests reach into internals and stub globals, and print diagnostics. `any` stays an
        // error here though: the existing eslint-disable directives are almost all in test
        // files, and turning the rule off in tests would make those directives inert.
        files: ['**/*.test.ts', '**/*.spec.ts', 'tests-*/**/*.ts', '**/__mocks__/**'],
        rules: { 'no-console': 'off' },
    },
    {
        // Firefox refuses a context that asks for `isMobile`, so a phone spec written with `true`
        // fails at once in the Client's Firefox run (Browser Tests.md).
        files: ['tests-client/**/*.ts'],
        rules: {
            'no-restricted-syntax': [
                'error',
                {
                    selector: "Property[key.name='isMobile'][value.value=true]",
                    message: 'Write isMobile: CAN_EMULATE_MOBILE (helpers/client-browser.ts): Firefox refuses a context that asks for isMobile.',
                },
            ],
        },
    },
    // The extension boundary (ADR 0121), both ways. Tests of the boundary's own code reach across it
    // as the app does, so the rules cover the tests too, but not the Playwright suites.
    {
        files: ['apps/**/*.{ts,js,svelte}', 'packages/**/*.{ts,js,svelte}'],
        rules: { 'no-restricted-imports': clientImportRule() },
    },
    {
        // A later `no-restricted-imports` replaces an earlier one, so the Client's own files take
        // the icon policy's import rule joined to the boundary's.
        files: ['apps/client/src/**/*.ts', 'apps/client/src/**/*.svelte'],
        ignores: ['apps/client/src/lib/surface/icons.ts', 'apps/client/src/**/*.test.ts'],
        rules: { 'no-restricted-imports': withPatterns(clientImportRule(), TRUSTED_ICON_IMPORT) },
    },
    {
        files: ['apps/mcp/**/*.ts'],
        rules: { 'no-restricted-imports': clientImportRule(['graph-view/model', 'maps/picture', 'excalidraw/picture', 'excalidraw/format']) },
    },
    {
        files: ['extensions/**/*.{ts,js,svelte}'],
        rules: { 'no-restricted-imports': extensionImportRule() },
    },
    {
        // The desktop app's unit tests run in CI before the Client's generated tsconfig exists, and a
        // Client file cannot be compiled without it. What the two share lives in packages/.
        files: ['apps/desktop/src/**/*.ts'],
        rules: {
            'no-restricted-imports': withPatterns(clientImportRule(), {
                group: ['**/client/*', '**/client/**'],
                message: 'The desktop app imports no file of apps/client: put what both need in packages/native-bridge or packages/shared.',
            }),
        },
    },
    ...Object.entries(CLIENT_IMPORT_EXCEPTIONS).map(([folder, allowed]) => ({
        files: [`extensions/${folder}/**/*.{ts,js,svelte}`],
        rules: { 'no-restricted-imports': extensionImportRule(allowed) },
    })),
    {
        // Build scripts, one-off tools and the loggers themselves: console IS the output.
        files: [
            'scripts/**',
            '**/scripts/**',
            'deeprename.mjs',
            'apps/*/src/server.ts',
            'apps/*/src/migrate.ts',
            'packages/shared/src/logging/logger.ts',
            // The Headless Client's command line: stdout is the user's, stderr the operator's.
            'apps/mcp/src/main.ts',
            'apps/mcp/src/git-bridge/command.ts',
            '*.config.ts',
            '*.config.js',
        ],
        rules: { 'no-console': 'off' },
    },
)
