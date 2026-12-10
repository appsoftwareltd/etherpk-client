/**
 * Which imports the Headless Client's Vite build leaves out of the bundle, for the installed
 * packages to answer at run time (`vite.config.ts`).
 *
 * The bundle compiles in the Client's own source (`#lib`) and the workspace packages that ship as
 * TypeScript source. Every other bare import stays an `import` in `dist/main.js`, and an installed
 * Headless Client has only the packages its `package.json` lists in `dependencies`. A bare import of
 * anything else works only where the installer happened to hoist that package: npm hoists a
 * dependency's own dependencies to the top of `node_modules`, pnpm does not. So the build refuses
 * one, naming the package and the file that imported it.
 */

import { builtinModules } from 'node:module'
import { relative } from 'node:path'

/** The package a bare import names: `lib0/encoding` → `lib0`, `@scope/name/deep.js` → `@scope/name`. */
export function packageOf(id: string): string | null {
    if (id.startsWith('.') || id.startsWith('/') || id.startsWith('#') || id.startsWith('\0') || /^[a-zA-Z]:[\\/]/.test(id)) return null
    const parts = id.split('/')
    if (id.startsWith('@')) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null
    return parts[0]
}

const isBuiltin = (id: string) => id.startsWith('node:') || builtinModules.includes(id)

/** Where an importer is, relative to the repository when it is inside it, for the build's message. */
function shown(importer: string | undefined): string {
    if (!importer) return 'an entry point'
    const fromRepository = relative(new URL('../../..', import.meta.url).pathname, importer)
    return fromRepository.startsWith('..') ? importer : fromRepository
}

export interface HeadlessExternalOptions {
    /** The package names in the Headless Client's `dependencies`. */
    dependencies: readonly string[]
    /** True for a workspace package the bundle compiles in from its source. */
    bundled: (id: string) => boolean
}

/**
 * The `external` callback of the Headless Client's build: true to leave an import to Node or the
 * installed packages, false to bundle it. Throws for a bare import of a package that is not in
 * `dependencies`, because the bundle would then fail to start wherever that package is not hoisted.
 */
export function headlessExternal({ dependencies, bundled }: HeadlessExternalOptions): (id: string, importer: string | undefined) => boolean {
    const listed = new Set(dependencies)
    return (id, importer) => {
        if (isBuiltin(id)) return true
        // Source the bundle compiles in: the Client's library, by alias or by its resolved path.
        if (id.includes('/client/src/lib') || bundled(id)) return false
        const name = packageOf(id)
        if (name === null) return false
        if (listed.has(name)) return true
        throw new Error(
            `The Headless Client bundle would import "${id}", from ${shown(importer)}, but "${name}" is not in its dependencies. ` +
                `An installed Headless Client has only the packages apps/mcp/package.json lists in "dependencies", so it would fail to start. ` +
                `Either add it to "dependencies" in apps/mcp/package.json, or keep the import out of the #lib code the Headless Client reaches, ` +
                `in a module only the Client's editor loads.`,
        )
    }
}
