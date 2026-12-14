/**
 * A written id: the short name a bullet carries at the end of its first line once a [[Mind Map
 * Block]] record has named it (ADR 0238), as ` ^k3j9a`. A space, a caret and five lowercase letters
 * or digits, ending the line. An id stays when the last record that named it goes: the map never
 * takes one off a bullet, since another device may be writing a record for it, and a person may
 * have written it.
 *
 * A bullet two devices named while apart ends with both ids (` ^k3j9a ^w9x3f`). Every id of the run
 * names the bullet, and the last is the one new records use.
 *
 * Every reader that fingerprints a bullet's words (block links, Task References, Flashcards, Folds)
 * reads them without it, so writing or removing an id leaves those working.
 */

/** The written ids at the end of a line, each with the space before it: one, or a run of them. */
export const WRITTEN_ID = /(?: \^[a-z0-9]{5})+[ \t]*$/

/** The letters an id is made of. */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** Every id written at the end of `line`, in the order written. */
export function writtenIdsOf(line: string): string[] {
    return WRITTEN_ID.exec(line)?.[0].trim().split(' ^').map((id) => id.replace(/^\^/, '')) ?? []
}

/** The last id written at the end of `line`, or null. */
export function writtenIdOf(line: string): string | null {
    return writtenIdsOf(line).at(-1) ?? null
}

/** A bullet's own mark with nothing after it: `- `, or `- [ ] ` for a task, without the space that ends it. */
const BARE_MARKER = /^[ \t]*-( \[.\])?$/

/** `line` without its written ids. A bullet with no words keeps the space that makes it a bullet, which its id was led by. */
function lineWithoutId(line: string): string {
    return line.replace(WRITTEN_ID, (_ids, at: number) => (BARE_MARKER.test(line.slice(0, at)) ? ' ' : ''))
}

/** `text` without a written id at the end of its first line: the words every fingerprint reads. */
export function withoutWrittenId(text: string): string {
    const end = text.indexOf('\n')
    if (end < 0) return lineWithoutId(text)
    return lineWithoutId(text.slice(0, end)) + text.slice(end)
}

/** `line` with `id` written at its end, in place of any id it had. A bullet with no words keeps the space that makes it a bullet. */
export function withWrittenId(line: string, id: string): string {
    const words = lineWithoutId(line).replace(/[ \t]+$/, '')
    return `${words}${BARE_MARKER.test(words) ? ' ' : ''} ^${id}`
}

/**
 * A new id, none of `taken`. `random` gives numbers in [0, 1); 36^5 ids make a clash between two
 * devices naming bullets on one page at once vanishingly rare, and a clash is found when the page is
 * read (two bullets with one id), never silently.
 */
export function newWrittenId(taken: ReadonlySet<string>, random: () => number = Math.random): string {
    for (;;) {
        let id = ''
        // A letter first: an id that starts with a digit can read as a number in the block, and is then quoted.
        for (let i = 0; i < 5; i++) id += ALPHABET[Math.floor(random() * (i === 0 ? 26 : ALPHABET.length))]
        if (!taken.has(id)) return id
    }
}
