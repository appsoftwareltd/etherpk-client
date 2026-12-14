/**
 * Which paths a repository's own ignore files leave out: `.gitignore` in any folder, and
 * `.git/info/exclude`. The person's global ignore file is outside the folder and is not read, which
 * is one way the read-only status can differ from Git's (ADR 0201).
 */
import ignore, { type Ignore } from 'ignore'

export interface IgnoreRules {
    /** Read a folder's rules before its entries are asked about. */
    add(folder: string, text: string): void
    /** Whether `path` is left out by itself. A path in a folder that is left out is the caller's to skip. */
    ignores(path: string, isDirectory: boolean): boolean
}

/** `ignorecase` is the repository's `core.ignorecase`: the library's own default is to look past case. */
export function createIgnoreRules(exclude: string | null, ignorecase: boolean): IgnoreRules {
    const folders = new Map<string, Ignore>()
    // Git gives `.git/info/exclude` less weight than any `.gitignore`.
    const base = exclude === null ? null : ignore({ ignorecase }).add(exclude)
    const verdict = (rules: Ignore, path: string): boolean | null => {
        const result = rules.test(path)
        return result.ignored ? true : result.unignored ? false : null
    }
    return {
        add(folder, text) {
            folders.set(folder, ignore({ ignorecase }).add(text))
        },
        ignores(path, isDirectory) {
            const name = isDirectory ? `${path}/` : path
            // The nearest folder's rules win, and the last matching line within them.
            for (let folder = path.slice(0, Math.max(0, path.lastIndexOf('/'))); ; folder = folder.slice(0, Math.max(0, folder.lastIndexOf('/')))) {
                const rules = folders.get(folder)
                const found = rules ? verdict(rules, folder === '' ? name : name.slice(folder.length + 1)) : null
                if (found !== null) return found
                if (folder === '') break
            }
            return base === null ? false : (verdict(base, name) ?? false)
        },
    }
}
