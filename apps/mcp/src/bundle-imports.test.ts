import { builtinModules } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { build, type Rolldown } from 'vite'
import { describe, expect, it } from 'vitest'

import { headlessExternal, packageOf } from './bundle-imports'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(packageRoot, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>
    devDependencies: Record<string, string>
}
const dependencies = Object.keys(manifest.dependencies)

/**
 * The Headless Client is installed from npm with only its own `dependencies`. A bare import in the
 * bundle that names any other package is resolved, if at all, from whatever the installer happened
 * to hoist: npm hoists a dependency's dependency to the top, pnpm does not, so the same bundle starts
 * under one and fails at its first line under the other.
 */
describe('which imports the Headless Client bundle leaves to the installed packages', () => {
    const external = headlessExternal({ dependencies, bundled: (id) => id.startsWith('@appsoftwareltd/etherpk-shared') })

    it('names the package a bare import comes from', () => {
        expect(packageOf('yaml')).toBe('yaml')
        expect(packageOf('lib0/encoding')).toBe('lib0')
        expect(packageOf('@modelcontextprotocol/sdk/server/mcp.js')).toBe('@modelcontextprotocol/sdk')
        expect(packageOf('@codemirror/lang-yaml')).toBe('@codemirror/lang-yaml')
    })

    it("leaves Node's own modules to Node", () => {
        expect(external('fs', undefined)).toBe(true)
        expect(external('node:fs/promises', undefined)).toBe(true)
        expect(external(builtinModules[0], undefined)).toBe(true)
    })

    it('bundles relative paths, absolute paths, #lib and the bundled workspace packages', () => {
        expect(external('./mcp-server', '/x/apps/mcp/src/main.ts')).toBe(false)
        expect(external('/x/apps/client/src/lib/document/inline-html.ts', undefined)).toBe(false)
        expect(external('#lib/document/inline-html.js', '/x/apps/mcp/src/main.ts')).toBe(false)
        expect(external('@appsoftwareltd/etherpk-shared/sync', '/x/apps/mcp/src/main.ts')).toBe(false)
    })

    it('leaves a package the Headless Client depends on to the installer, deep imports included', () => {
        expect(external('yaml', '/x/a.ts')).toBe(true)
        expect(external('lib0/encoding', '/x/a.ts')).toBe(true)
        expect(external('@modelcontextprotocol/sdk/server/stdio.js', '/x/a.ts')).toBe(true)
    })

    it('refuses a bare import of a package that is not in dependencies, and says what to do', () => {
        const importer = '/x/apps/client/src/lib/document/view/augmentations/frontmatter-parse.ts'
        expect(() => external('@codemirror/lang-yaml', importer)).toThrowError(/@codemirror\/lang-yaml/)
        expect(() => external('@codemirror/lang-yaml', importer)).toThrowError(/frontmatter-parse\.ts/)
        expect(() => external('@codemirror/lang-yaml', importer)).toThrowError(/add it to "dependencies" in apps\/mcp\/package\.json/)
        expect(() => external('@codemirror/lang-yaml', importer)).toThrowError(/keep the import out of the #lib code/)
    })

    it('refuses a package that is only a devDependency, which an installed Headless Client does not have', () => {
        expect(Object.keys(manifest.devDependencies)).toContain('@codemirror/view')
        expect(() => external('@codemirror/view', '/x/a.ts')).toThrowError(/@codemirror\/view/)
    })
})

describe('the built Headless Client bundle', () => {
    it(
        'imports no package that apps/mcp/package.json does not list in dependencies',
        async () => {
            const output = (await build({
                configFile: resolve(packageRoot, 'vite.config.ts'),
                root: packageRoot,
                logLevel: 'silent',
                build: { write: false, emptyOutDir: false },
            })) as Rolldown.RolldownOutput
            const imported = new Set<string>()
            // The bundle has two entries (main.ts and the Git Bridge's), so its chunks import each
            // other by file name: those are the bundle's own files, not packages.
            const ownFiles = new Set(output.output.map((file) => file.fileName))
            for (const chunk of output.output) {
                if (chunk.type !== 'chunk') continue
                for (const id of [...chunk.imports, ...chunk.dynamicImports]) {
                    if (id.startsWith('node:') || builtinModules.includes(id) || ownFiles.has(id)) continue
                    const name = packageOf(id)
                    if (name !== null) imported.add(name)
                }
            }
            // Both entries are there, and a part fetched when first needed is a file of the bundle's own.
            expect(output.output.filter((chunk) => chunk.type === 'chunk' && chunk.isEntry).map((chunk) => chunk.fileName).sort()).toEqual(['git-bridge.js', 'main.js'])
            expect(imported.size).toBeGreaterThan(0)
            expect([...imported].filter((name) => !dependencies.includes(name)).sort()).toEqual([])
        },
        // A build of the whole bundle: about a second here, many times that on a busy runner.
        120_000,
    )
})
