import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The process that listens for a browser loads nothing of the account (ADR 0202, "Controls").

const HERE = new URL('.', import.meta.url).pathname
/** Packages the Git Bridge may load beside Node's own. */
const PACKAGES = ['ws', '@appsoftwareltd/etherpk-shared/git-bridge']

/** Modules of the package it shares, which reach no account. */
const SHARED = [join(HERE, '..', 'file-lock.ts'), join(HERE, '..', 'home-path.ts')]

function imports(path: string): string[] {
    const source = readFileSync(path, 'utf8')
    return [...source.matchAll(/^(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/gm)].map((match) => match[1] ?? match[2] ?? match[3])
}

describe('the Git Bridge entry point', () => {
    it('reaches only its own folder, the protocol, ws and Node', () => {
        const seen = new Set<string>()
        const outside: string[] = []
        const walk = (path: string) => {
            if (seen.has(path)) return
            seen.add(path)
            for (const name of imports(path)) {
                if (name.startsWith('node:') || PACKAGES.includes(name)) continue
                const target = name.startsWith('.') ? `${resolve(dirname(path), name)}.ts` : null
                if (target === null || (!target.startsWith(HERE) && !SHARED.includes(target))) outside.push(`${path.slice(HERE.length)} imports ${name}: the Git Bridge must not reach the account's modules`)
                else walk(target)
            }
        }
        walk(join(HERE, 'main.ts'))
        expect(outside).toEqual([])
        expect(seen.size).toBeGreaterThan(8)
    })
})
