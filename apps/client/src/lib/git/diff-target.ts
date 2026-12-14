/**
 * Which change a diff shows, and that as a tab's identity, so a Layout restored later shows it again.
 * Each part is encoded, because a file's name can hold the character between the parts.
 */
export type DiffTarget = { side: 'unstaged' | 'staged'; path: string } | { side: 'commit'; path: string; from: string | null; oid: string; parent: string | null }

export function diffKey(target: DiffTarget): string {
    const parts = target.side === 'commit' ? [target.side, target.oid, target.parent ?? '', target.from ?? '', target.path] : [target.side, target.path]
    return parts.map(encodeURIComponent).join(':')
}

function decoded(key: string): string[] | null {
    try {
        return key.split(':').map(decodeURIComponent)
    } catch {
        // Not a key written here.
        return null
    }
}

function readCommitParts([oid, parent, from, path]: string[]): DiffTarget | null {
    return oid === '' ? null : { side: 'commit', oid, parent: parent || null, from: from || null, path }
}

export function readDiffKey(key: string): DiffTarget | null {
    const parts = decoded(key)
    if (parts === null || parts.at(-1) === '') return null
    const [side, ...rest] = parts
    if (side === 'commit') return rest.length === 4 ? readCommitParts(rest) : null
    return (side === 'unstaged' || side === 'staged') && rest.length === 1 ? { side, path: rest[0] } : null
}

export function diffTitle(key: string): string {
    const target = readDiffKey(key)
    if (target === null) return 'Changes'
    const name = target.path.slice(target.path.lastIndexOf('/') + 1)
    if (target.side === 'commit') return `${name} (${target.oid.slice(0, 8)})`
    return target.side === 'staged' ? `${name} (staged changes)` : `${name} (changes)`
}
