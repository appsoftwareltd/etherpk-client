/**
 * What this browser keeps of the [[Git Bridge]]: the token it was paired with, the port, which of
 * its folders each folder here was matched with when there was more than one, and which folders here
 * are inside a repository, which the browser cannot see for itself. In `localStorage`, so it is this
 * browser's alone, and any script of the Client's origin can read it (ADR 0202).
 */
import { GIT_BRIDGE_PORT } from '@appsoftwareltd/etherpk-shared/git-bridge'

const KEY = 'etherpk-git-bridge'

export interface BridgeMemory {
    token(): string | null
    port(): number
    keep(token: string, port: number): void
    forget(): void
    chosen(folder: string): string | null
    choose(folder: string, served: string): void
    /** Whether the Git Bridge last said the folder is below the top of a repository. */
    inside(folder: string): boolean
    setInside(folder: string, inside: boolean): void
}

interface Kept {
    token: string | null
    port: number
    chosen: Record<string, string>
    inside: string[]
}

export function isPort(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65_535
}

export function createBridgeMemory(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined): BridgeMemory {
    function read(): Kept {
        try {
            const kept = JSON.parse(storage?.getItem(KEY) ?? '{}') as Partial<Kept>
            return {
                token: typeof kept.token === 'string' ? kept.token : null,
                port: isPort(kept.port) ? kept.port : GIT_BRIDGE_PORT,
                chosen: typeof kept.chosen === 'object' && kept.chosen !== null ? kept.chosen : {},
                inside: Array.isArray(kept.inside) ? kept.inside : [],
            }
        } catch {
            return { token: null, port: GIT_BRIDGE_PORT, chosen: {}, inside: [] }
        }
    }
    function write(change: Partial<Kept>): void {
        try {
            storage?.setItem(KEY, JSON.stringify({ ...read(), ...change }))
        } catch {
            // Private mode: paired for this visit only.
        }
    }
    return {
        token: () => read().token,
        port: () => read().port,
        keep: (token, port) => write({ token, port }),
        forget: () => write({ token: null, chosen: {} }),
        chosen: (folder) => read().chosen[folder] ?? null,
        choose: (folder, served) => write({ chosen: { ...read().chosen, [folder]: served } }),
        inside: (folder) => read().inside.includes(folder),
        setInside(folder, inside) {
            const others = read().inside.filter((each) => each !== folder)
            if (inside !== read().inside.includes(folder)) write({ inside: inside ? [...others, folder] : others })
        },
    }
}
