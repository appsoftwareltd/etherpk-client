/**
 * A written id stays the last thing on a task's line (ADR 0238): a [[Mind Map]] finds the id that
 * names a Node only at the end of the Node's first line, so a tag, a title or a date written after
 * it would cost the Node its records. Over any task line that ends with an id, or a run of them, and
 * any series of the changes the Task Editor, the `#` helper, a board move, `set_task` and tidy on
 * leave make to it:
 *
 * - the line still ends with the same ids, in the order written, and holds each once;
 * - exactly one space leads the ids, after the line's last word or tag (a task with no words keeps
 *   the space that makes it a bullet as well);
 * - the title the Task Editor shows never holds an id.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `DOCUMENT_FUZZ_SEED=<n>` (any integer) and optionally `DOCUMENT_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { withoutWrittenId, writtenIdsOf } from './mind-map/written-id'
import { newTaskLines, readTaskStructure, taskLineWithFreeTag, taskLineWithTitle } from './task-structure'
import { applyStrayTaskTags, applyTaskTag, type TaskStatus, type TaskTagCommand, taskLineWith, toggleTaskLine } from './task-tags'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

const WORDS = ['Sharpen', 'the', 'spade', 'water', 'beans', 'Garden', 'Shed', 'oil', 'gate', '`#P1`', '[[Garden]]', '2^10']
const FREE_TAGS = ['garden', 'shed', 'Beans', 'needs-review']
const TASK_TAGS = ['#P1', '#P2', '#p3', '#W', '#D', '#T', '#C', '#A', '#D-2026-12-24', '#S-2026-12-20', '#C-2026-12-25']
const STATUSES: TaskStatus[] = ['open', 'doing', 'waiting', 'test', 'done', 'cancelled', 'archived']
const DATES = ['2026-12-24', '2027-01-05', null]

const id = fc.stringMatching(/^[a-z][a-z0-9]{4}$/)
/** One id, or the run two devices leave on a bullet they each named. */
const ids = fc.uniqueArray(id, { minLength: 1, maxLength: 3 })

/** A task's words: plain words, with Free Tags and Task Tags written among them and after them. */
const wordList = fc.array(fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...WORDS) }, { weight: 2, arbitrary: fc.constantFrom(...FREE_TAGS.map((tag) => `#${tag}`)) }, { weight: 1, arbitrary: fc.constantFrom(...TASK_TAGS) }), { maxLength: 6 })

/** A task line that ends with written ids: indented or not, ticked or not, with a tag run or none, with words or none. */
const taskLine = fc
    .record({
        indent: fc.constantFrom('', '  ', '    '),
        done: fc.boolean(),
        run: fc.subarray(TASK_TAGS, { maxLength: 3 }),
        words: wordList,
        ids,
        trailing: fc.constantFrom('', '', ' ', '\t'),
    })
    .map(({ indent, done, run, words, ids: named, trailing }) => {
        const label = [...run, ...words].join(' ')
        // A bullet with no words keeps the space that makes it a bullet, and its id is led by one more.
        return { line: `${indent}- [${done ? 'x' : ' '}] ${label}${named.map((each) => ` ^${each}`).join('')}${trailing}`, ids: named }
    })

/** A title as a person may type one: words, with tags in it, and now and then ids at its end. */
const typedTitle = fc.tuple(wordList, fc.option(ids, { freq: 3 }), fc.subarray(FREE_TAGS, { maxLength: 2 })).map(([words, typed, after]) => [...words, ...(typed ?? []).map((each) => `^${each}`), ...after.map((tag) => `#${tag}`)].join(' '))

const command = fc.oneof(
    fc.constantFrom<TaskTagCommand>({ kind: 'waiting' }, { kind: 'doing' }, { kind: 'test' }, { kind: 'cancelled' }, { kind: 'archived' }),
    fc.constantFrom<1 | 2 | 3>(1, 2, 3).map((value): TaskTagCommand => ({ kind: 'priority', value })),
    fc.constantFrom<'due' | 'scheduled' | 'completion'>('due', 'scheduled', 'completion').map((kind): TaskTagCommand => ({ kind, value: '2026-12-24' })),
)

/** One change to a task's line, as each writer makes it: null when the writer has nothing to write. */
type Change = { name: string; make: (line: string) => string | null }

const change: fc.Arbitrary<Change> = fc.oneof(
    fc.constantFrom(...STATUSES).map((status): Change => ({ name: `status ${status}`, make: (line) => taskLineWith(line, { status }) })),
    fc.constantFrom<1 | 2 | 3 | null>(1, 2, 3, null).map((priority): Change => ({ name: `priority ${priority}`, make: (line) => taskLineWith(line, { priority }) })),
    fc.tuple(fc.constantFrom(...DATES), fc.constantFrom(...DATES)).map(([due, scheduled]): Change => ({ name: `dates ${due} ${scheduled}`, make: (line) => taskLineWith(line, { due, scheduled }) })),
    typedTitle.map((title): Change => ({ name: `title "${title}"`, make: (line) => taskLineWithTitle(line, title) })),
    fc.tuple(fc.constantFrom(...FREE_TAGS, 'plot'), fc.boolean()).map(([tag, present]): Change => ({ name: `${present ? 'add' : 'remove'} #${tag}`, make: (line) => taskLineWithFreeTag(line, tag, present) })),
    command.map((issued): Change => ({ name: `helper ${JSON.stringify(issued)}`, make: (line) => applyTaskTag(line, issued) })),
    fc.constant<Change>({ name: 'tidy on leave', make: applyStrayTaskTags }),
    fc.boolean().map((done): Change => ({ name: `tick ${done}`, make: (line) => toggleTaskLine(line, done) })),
)

/** How often `needle` is written in `text`. */
const count = (text: string, needle: string) => text.split(needle).length - 1

/** What must hold of `line` when it was written to end with `named`. */
function expectIdsLast(line: string, named: readonly string[], context: string): void {
    expect(writtenIdsOf(line), context).toEqual(named)
    for (const each of named) expect(count(line, `^${each}`), context).toBe(1)
    const words = withoutWrittenId(line)
    // One space leads the ids: none of the line's own ends its words, but for the space of a bullet with no words.
    expect(/\S$/.test(words) || /^\s*- \[[ xX]\] $/.test(words), context).toBe(true)
    expect(readTaskStructure([line], 0)?.title ?? '', context).not.toMatch(/\^[a-z0-9]{5}$/)
}

describe('a written id on a task’s line', () => {
    it('stays last, once, through any series of changes to the task', () => {
        fc.assert(
            fc.property(taskLine, fc.array(change, { minLength: 1, maxLength: 6 }), ({ line: start, ids: named }, changes) => {
                let line = start
                for (const { name, make } of changes) {
                    const next = make(line)
                    if (next === null || next === line) continue
                    expectIdsLast(next, named, `${name} on "${line}" gave "${next}"`)
                    line = next
                }
            }),
            fuzz(1000),
        )
    })

    it('ends a new task whose title was read from a bullet with ids, after the Free Tags chosen for it', () => {
        fc.assert(
            fc.property(fc.array(fc.constantFrom('Sharpen', 'the', 'spade', 'Garden'), { maxLength: 4 }), ids, fc.subarray(FREE_TAGS), fc.constantFrom(...STATUSES), fc.constantFrom<1 | 2 | 3 | null>(1, 2, 3, null), (words, named, freeTags, status, priority) => {
                const title = [...words, ...named.map((each) => `^${each}`)].join(' ')
                const [line] = newTaskLines({ status, priority, title, freeTags }, '')
                expectIdsLast(line, named, `"${title}" gave "${line}"`)
                expect(readTaskStructure([line], 0)).toMatchObject({ title: words.join(' '), freeTags, status, priority })
            }),
            fuzz(300),
        )
    })
})
