/**
 * The pure index-derivation layer (Dual Mode Editor.md → The derived index store).
 * Turns one document's text into the rows the SQLite index stores: blocks (with
 * parent/order/kind/range), wikilink occurrences (tagged with their containing
 * block, for outline-chain backlinks), and tasks.
 *
 * This is the *shared* derivation — the same pure code the server runs over the same
 * content, which is what makes the client and server indexes compatible by
 * construction (ADR 0015). Pure and DOM-free.
 */

import { conceptKey } from './backlinks/backlink-index'
import { type Block, parseBlocks } from './block-model'
import { extensionFences } from './extension-fence'
import { mayHoldInlineHtml, withoutInlineHtml } from './inline-html'
import { codeLineText, fenceLineInfo, fencedBlocks, fencedBlockTree } from './fenced-code'
import { MAP_FENCE_INFO, readMapBody } from './map-text'
import { withoutWrittenId } from './mind-map/written-id'
import { containsCipherFence } from './protection/fence-info'
import { freeTagsIn, parseTaskTags, taskDisplay, type TaskPriority, taskTagTokens } from './task-tags'
import { wikilinkOccurrencesInSource } from './wikilink'

export interface BlockRow {
    /** Stable only within this document's derivation (0-based DFS order). */
    localId: number
    parentId: number | null
    /** Sibling order under the parent. */
    ord: number
    kind: Block['type']
    depth: number
    done?: boolean
    startLine: number
    endLine: number
    text: string
    /**
     * Display label — first line, marker stripped (the outline-chain breadcrumb text). On a
     * [[Mind Map]], a bullet's or task's label leaves out its written id ({@link DeriveOptions.mindMap}).
     */
    label: string
}

export interface LinkRow {
    concept: string
    line: number
    lineText: string
    matchStart: number
    matchEnd: number
    /** The block whose own lines contain this link, or null if outside any block. */
    blockLocalId: number | null
}

export interface TaskRow {
    blockLocalId: number
    done: boolean
    /**
     * The block label — the leading [[Task Tag]] run INCLUDED, exactly as authored, less the written
     * id a [[Mind Map]] gave the line ({@link DeriveOptions.mindMap}).
     */
    text: string
    line: number
    priority: TaskPriority | null
    waiting: boolean
    doing: boolean
    test: boolean
    cancelled: boolean
    archived: boolean
    due: string | null
    completion: string | null
    scheduled: string | null
    /** The first [[Free Tag]] in the task's text, lower-cased, or null (ADR 0166). */
    freeTag: string | null
    /** The block of the task's [[Parent Task]], or null when no task is above it (ADR 0174). */
    parentTaskLocalId: number | null
    /** The task's words as a [[Task Text Filter]] reads them ({@link taskTitleKey}). */
    titleKey: string
    /** The task's tags as a [[Task Text Filter]] reads them ({@link taskTagsKey}). */
    tagsKey: string
}

/**
 * A task's title as a [[Task Text Filter]] matches it: the words a [[Kanban Board]] card shows,
 * without the task's [[Task Tag]] run or [[Free Tag]]s, folded in JS so that case is ignored beyond
 * the ASCII that SQLite's own LIKE folds.
 */
export function taskTitleKey(label: string): string {
    return taskDisplay(label).text.toLowerCase()
}

/** The [[Free Tag]]s on a task's line, once each, in the spelling first written. */
export function taskFreeTags(label: string): string[] {
    return freeTagsIn(parseTaskTags(label).text)
}

/**
 * A task's tags as a [[Task Text Filter]] matches them: every [[Task Tag]] and every [[Free Tag]]
 * on its line, lower-cased, each with a space either side. No tag holds a space,
 * so {@link taskTagNeedle} finds a tag whole, and `#bug` is not found in `#bugfix`.
 */
export function taskTagsKey(label: string): string {
    const tags = [...taskTagTokens(label).map((token) => token.slice(1)), ...taskFreeTags(label)]
    return tags.length === 0 ? '' : ` ${tags.join(' ').toLowerCase()} `
}

/** What {@link taskTagsKey} is searched for, for a tag out of a {@link TaskTextFilter}. */
export function taskTagNeedle(tag: string): string {
    return ` ${tag} `
}

/** What a [[Task Text Filter]] asks of a task, both parts at once and all of it lower-cased. */
export interface TaskTextFilter {
    /** What the title has to hold, or empty for any title. */
    words: string
    /** The tags, without their `#`, that the task has to carry every one of. */
    tags: string[]
}

/** A tag as it is typed into a filter: what a Free Tag or a Task Tag could be, letter included. */
const TYPED_TAG = /^#(?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/

/**
 * What a person typed into a [[Task Text Filter]], or null when it asks for nothing. A whitespace-
 * separated `#word` is a tag and the rest are the words, in the order typed. A `#` on its own is a
 * tag still being typed, so it narrows nothing yet: the list does not empty on the way to `#bug`.
 * Hash text no tag can be (`#123`, `c#`) stays in the words, as a title can hold it.
 */
export function parseTaskTextFilter(typed: string): TaskTextFilter | null {
    const tokens = typed.trim().toLowerCase().split(/\s+/).filter((token) => token !== '' && token !== '#')
    const tags = tokens.filter((token) => TYPED_TAG.test(token))
    const words = tokens.filter((token) => !TYPED_TAG.test(token)).join(' ')
    return words === '' && tags.length === 0 ? null : { words, tags: tags.map((tag) => tag.slice(1)) }
}

/** Whether the task with `label` passes `filter`: the index's query, for a card it has yet to read. */
export function matchesTaskTextFilter(filter: TaskTextFilter, label: string): boolean {
    if (!taskTitleKey(label).includes(filter.words)) return false
    const tags = taskTagsKey(label)
    return filter.tags.every((tag) => tags.includes(taskTagNeedle(tag)))
}

/**
 * One [[Task Concept]] a task answers to (ADR 0051), from a wikilink on the task's own line
 * or on any ancestor [[Block]]. The document's own concept and the [[Scope]]s in its name — the
 * virtual root of that chain — are added by the index when it writes these, because derivation
 * sees text and not identity.
 */
export interface TaskConceptRow {
    blockLocalId: number
    /** As written, case preserved; the index keys it. */
    concept: string
}

/**
 * One [[Place]] or [[Route]] a [[Map Block]] holds (ADR 0118): a line of the block's fence that
 * reads, with the block the fence belongs to, whose [[Block Concept]]s it answers to.
 */
export interface MapItemRow {
    /** The block holding the fence's opening line, which a complete fence belongs to whole. */
    blockLocalId: number
    /** 0-based line of the Map Block's opening fence. */
    fenceLine: number
    /** 0-based line of the item. */
    line: number
    kind: 'place' | 'route'
    name: string
    /** The item's line as written, less the indentation up to the fence's column. */
    text: string
}

/**
 * One [[Block Concept]] of a block holding a Map Block, from a wikilink on the block or on an
 * ancestor, exactly as {@link TaskConceptRow} is for a task. The document's own concept and the
 * scopes in its name are added by the index.
 */
export interface MapConceptRow {
    blockLocalId: number
    concept: string
}

export interface DerivedRows {
    blocks: BlockRow[]
    links: LinkRow[]
    tasks: TaskRow[]
    taskConcepts: TaskConceptRow[]
    mapItems: MapItemRow[]
    mapConcepts: MapConceptRow[]
    /**
     * What text search and Semantic Search read for each block holding a Map Block, where that
     * differs from the block's text: each item's line becomes its name, so a place can be found
     * by name and its coordinates never reach either index (ADR 0118). Other blocks read as
     * written.
     */
    searchText: Map<number, string>
}

/**
 * One [[Wikilink]] inside a document's own name: the [[Scope]] of a [[Scoped Concept]]
 * (ADR 0083). Columns are within the concept string, which is what a backlink highlights.
 */
export interface TitleLinkRow {
    concept: string
    matchStart: number
    matchEnd: number
}

/**
 * A predicate over source line numbers: is this line inside a [[Fenced Code Block]]?
 *
 * A `- [ ] x` written inside a fence must not become a [[Task]]: the [[Tasks View]] would list
 * phantom tasks lifted out of code examples. The [[Block]] model now takes a complete fence
 * whole (block-model.ts), so no task starts inside one; this scan stays for what the block model
 * cannot know, that a [[Protected Document]] - an `etherpk-cipher` fence - never contributes a
 * task, whatever it holds. That is a rule, not an optimisation: the [[Derived Index]] is
 * plaintext at rest and outlives the session.
 *
 * "Inside a fence" is the EDITOR's answer, not a second one: the column-scoped pairing of
 * `fencedBlocks` (Editor Content Rules → "Inside a block"), so a task is indexed exactly when
 * the editor shows a task. This scan used to have rules of its own, and two live bugs on
 * 2026-09-11 each hid a task the author could plainly see: a fence opened on a bullet line
 * (`- ``` `) was read as text, and a stray unterminated fence was run on to the next
 * top-level block. Under the shared scan a fence on a bullet line opens a block and never
 * closes one, an unterminated opener is no fence at all (its region is plain text in the
 * editor too), and a non-blank line dedenting below a fence's column abandons that fence.
 *
 * The one exception is a [[Protected Document]]'s `etherpk-cipher` opener with no closer:
 * that still runs to the end of the document. Nothing beneath it can be trusted as plaintext,
 * and the index is plaintext at rest, so the conservative reading is the only safe one.
 */
function fencedLines(text: string): (line: number) => boolean {
    return indexFencedLines(text.split('\n'))
}

/**
 * {@link fencedLines} over a document's lines: whether the index reads 0-based line `line` as fenced,
 * so that a `- [ ]` there is no task. The editor draws a task's checkbox from this same answer
 * (`task-checkbox.ts`), so a checkbox shows exactly where the [[Tasks View]] lists a task, at every
 * step of typing a fence, before its closer arrives too.
 */
export function indexFencedLines(lines: readonly string[]): (line: number) => boolean {
    const spans: Array<[number, number]> = fencedBlocks(lines).map((b) => [b.start, b.end])
    const inside = (line: number) => spans.some(([from, to]) => line >= from && line <= to)
    for (let index = 0; index < lines.length; index++) {
        if (inside(index)) continue
        if (containsCipherFence(lines[index])) {
            spans.push([index, Number.MAX_SAFE_INTEGER])
            break
        }
    }
    if (spans.length === 0) return () => false
    return inside
}

/** First line of a block's text with its bullet/heading marker stripped. */
export function blockLabel(block: Block): string {
    const first = block.text.split('\n', 1)[0]
    if (block.type === 'heading') return first.replace(/^#{1,6}\s+/, '')
    return bulletLabel(first)
}

/**
 * A block as a reader sees it: the marker stripped as in its {@link blockLabel}, and every line
 * after the first kept - continuation lines and fenced code, which a label drops. What a
 * references [[View]] quotes and a semantic passage embeds.
 */
export function blockContent(block: Pick<BlockRow, 'label' | 'text'>): string {
    const newline = block.text.indexOf('\n')
    return newline === -1 ? block.label : block.label + block.text.slice(newline)
}

/**
 * The label of a bullet or [[Task]] line — its marker and checkbox stripped, indentation
 * ignored. Exported because the [[Tasks View]]'s write-back guard has to ask "is the line in
 * the document still the task the index recorded?", and the only honest way to answer is with
 * the very function that produced the recorded label. Two regexes that agree today would not
 * stay agreed.
 */
export function bulletLabel(line: string): string {
    return line.trimStart().replace(/^-\s+(\[[ xX]\]\s+)?/, '')
}

/** Whether a block is one a [[Mind Map]] writes an id on: a bullet or a task, never a heading or a paragraph. */
function isBulletKind(kind: Block['type']): boolean {
    return kind === 'bullet' || kind === 'task'
}

/**
 * A block's label on a [[Mind Map]]: a bullet's or a task's without the written ids its first line
 * ends with (` ^k3j9a`, ADR 0238), which name the bullet for the map and are none of its words.
 * Every label the index shows comes from here: a task's text, a breadcrumb, a quoted reference.
 */
function mindMapLabel(block: Block): string {
    return isBulletKind(block.type) ? bulletLabel(withoutWrittenId(block.text.split('\n', 1)[0])) : blockLabel(block)
}

/**
 * A label without a written id at its end. The index holds a bullet's label without its id on a
 * [[Mind Map]] and with those letters on any other page, so a reader that has a line of a document,
 * and not its Frontmatter, compares the line's label with the index's by this.
 */
export function labelWithoutWrittenId(label: string): string {
    return withoutWrittenId(label)
}

/** Flatten the block tree into rows in document (DFS) order, recording parentage. */
function flatten(roots: Block[], mindMap: boolean): BlockRow[] {
    const rows: BlockRow[] = []
    const walk = (block: Block, parentId: number | null, ord: number) => {
        const localId = rows.length
        rows.push({
            localId,
            parentId,
            ord,
            kind: block.type,
            depth: block.depth,
            ...(block.done === undefined ? {} : { done: block.done }),
            startLine: block.startLine,
            endLine: block.endLine,
            text: block.text,
            label: mindMap ? mindMapLabel(block) : blockLabel(block),
        })
        block.children.forEach((child, i) => walk(child, localId, i))
    }
    roots.forEach((root, i) => walk(root, null, i))
    return rows
}

/**
 * A document's blocks and links, each link tagged with the block holding it, and which block
 * each source line belongs to (the deepest whose own range covers it). The one reading of a
 * document's outline that the index rows and {@link blockConceptChain} share.
 */
function blocksAndLinks(text: string, mindMap = false): { blocks: BlockRow[]; links: LinkRow[]; lineToBlock: Map<number, number> } {
    const blocks = flatten(parseBlocks(text), mindMap)
    const lineToBlock = new Map<number, number>()
    for (const b of blocks) {
        for (let line = b.startLine; line <= b.endLine; line++) lineToBlock.set(line, b.localId)
    }
    const links: LinkRow[] = wikilinkOccurrencesInSource(text).map((occ) => ({
        concept: occ.concept,
        line: occ.line,
        lineText: occ.lineText,
        matchStart: occ.matchStart,
        matchEnd: occ.matchEnd,
        blockLocalId: lineToBlock.get(occ.line) ?? null,
    }))
    return { blocks, links, lineToBlock }
}

export interface DeriveOptions {
    /**
     * The document is a [[Template]] (ADR 0144). Its content is a pattern, so it gives no tasks,
     * task concepts or places, and a link whose target holds a [[Template Variable]]
     * (`[[{{date}}]]`) is no link. Its blocks and search text stay, so Search finds it, and its
     * other links stay so a rename rewrites them; the views that show links leave them out.
     */
    template?: boolean
    /**
     * The document is a [[Mind Map]] (`mindmap: true` in its Frontmatter, ADR 0238), so a written id
     * at the end of a bullet's first line (` ^k3j9a`, or a run of them) is the map's name for the
     * bullet and not its words. Each bullet's and task's label, each task's text and what Search
     * reads leave it out, so no view that shows words from the index shows an id. A block's own
     * `text` and its lines stay as written. On any other document the same letters are a person's
     * text and are kept.
     */
    mindMap?: boolean
}

/** Derive the index rows for a single document's text. Pure. */
export function deriveDoc(text: string, options: DeriveOptions = {}): DerivedRows {
    const mindMap = options.mindMap === true
    if (options.template) return deriveTemplate(text, mindMap)
    const { blocks, links, lineToBlock } = blocksAndLinks(text, mindMap)

    // Scanning for fences costs a regex per line of the document, so it is worth deciding
    // whether there is anything to exclude first. Most documents hold no tasks at all, and on
    // a graph of a few thousand this runs for every one of them on a rebuild.
    const candidateTasks = blocks.filter((b) => b.kind === 'task')
    const fenced = candidateTasks.length === 0 ? () => false : fencedLines(text)
    const taskBlocks = candidateTasks.filter((b) => !fenced(b.startLine))
    const taskIds = new Set(taskBlocks.map((b) => b.localId))
    const tasks: TaskRow[] = taskBlocks.map((b) => {
        const tags = parseTaskTags(b.label)
        return {
            blockLocalId: b.localId,
            done: b.done ?? false,
            text: b.label,
            line: b.startLine,
            priority: tags.priority,
            waiting: tags.waiting,
            doing: tags.doing,
            test: tags.test,
            cancelled: tags.cancelled,
            archived: tags.archived,
            due: tags.due,
            completion: tags.completion,
            scheduled: tags.scheduled,
            freeTag: freeTagsIn(tags.text)[0]?.toLowerCase() ?? null,
            parentTaskLocalId: nearestTaskAbove(blocks, taskIds, b),
            titleKey: taskTitleKey(b.label),
            tagsKey: taskTagsKey(b.label),
        }
    })

    const maps = deriveMaps(text, blocks, links, lineToBlock)
    return {
        blocks,
        links,
        tasks,
        taskConcepts: deriveTaskConcepts(blocks, links, taskBlocks),
        ...maps,
        searchText: searchTextOf(text, blocks, lineToBlock, maps.searchText, mindMap),
    }
}

/**
 * What search reads for each block where that is not the block's text: `fromMaps` (a Map Block's
 * names), then without an extension's fence, an Inline HTML tag, or a Mind Map's written id.
 */
function searchTextOf(text: string, blocks: readonly BlockRow[], lineToBlock: ReadonlyMap<number, number>, fromMaps: Map<number, string>, mindMap: boolean): Map<number, string> {
    const read = withoutInlineHtmlTags(blocks, withoutExtensionFences(text, blocks, lineToBlock, fromMaps))
    return mindMap ? withoutWrittenIds(blocks, read) : read
}

/** A variable's opening braces in a link target: `[[{{date}}]]` names no concept until copied. */
const VARIABLE_IN_TARGET = /\{\{/

function deriveTemplate(text: string, mindMap: boolean): DerivedRows {
    const { blocks, links, lineToBlock } = blocksAndLinks(text, mindMap)
    // The map rows are dropped, but the search text keeps reading a Map Block's names instead of
    // its coordinates, as it does for every document.
    const maps = deriveMaps(text, blocks, links, lineToBlock)
    return {
        blocks,
        links: links.filter((link) => !VARIABLE_IN_TARGET.test(link.concept)),
        tasks: [],
        taskConcepts: [],
        mapItems: [],
        mapConcepts: [],
        searchText: searchTextOf(text, blocks, lineToBlock, maps.searchText, mindMap),
    }
}

/**
 * What search and Semantic Search read for each block holding an [[Extension Fence]] (ADR 0138):
 * the block's text with the fence's lines left out, so an extension's data (a drawing's elements)
 * never fills either index. Added to what `deriveMaps` gave, block by block.
 */
function withoutExtensionFences(text: string, blocks: readonly BlockRow[], lineToBlock: ReadonlyMap<number, number>, searchText: Map<number, string>): Map<number, string> {
    // Most documents hold none, and the fence scan costs a pass over every line.
    if (!/```[a-z][a-z0-9-]*\.[a-z]/.test(text)) return searchText
    const fences = extensionFences(text.split('\n'))
    if (fences.length === 0) return searchText
    const hidden = new Map<number, Set<number>>()
    for (const fence of fences) {
        const id = lineToBlock.get(fence.start)
        if (id === undefined) continue
        const lines = hidden.get(id) ?? new Set<number>()
        for (let line = fence.start; line <= fence.end; line++) lines.add(line)
        hidden.set(id, lines)
    }
    for (const [id, lines] of hidden) {
        const block = blocks[id]
        // A block's text holds one line per source line from its first to its last (block-model.ts).
        const read = (searchText.get(id) ?? block.text).split('\n').map((line, n) => (lines.has(block.startLine + n) ? '' : line))
        searchText.set(id, read.join('\n'))
    }
    return searchText
}

/**
 * What search reads for a block holding [[Inline HTML]]: its words, without the tags, which are not
 * shown (inline-html.ts). Added to what came before, block by block; a block with no tag in it is
 * never parsed for one.
 */
function withoutInlineHtmlTags(blocks: readonly BlockRow[], searchText: Map<number, string>): Map<number, string> {
    for (const block of blocks) {
        const read = searchText.get(block.localId) ?? block.text
        if (!mayHoldInlineHtml(read)) continue
        const stripped = withoutInlineHtml(read)
        if (stripped !== read) searchText.set(block.localId, stripped)
    }
    return searchText
}

/**
 * What search and Semantic Search read for a bullet or task of a [[Mind Map]] that ends with a
 * written id: its text without the id, as its label is ({@link mindMapLabel}), so a result shows
 * the bullet's words and an id's letters find nothing. Added to what came before, block by block.
 */
function withoutWrittenIds(blocks: readonly BlockRow[], searchText: Map<number, string>): Map<number, string> {
    for (const block of blocks) {
        if (!isBulletKind(block.kind)) continue
        const read = searchText.get(block.localId) ?? block.text
        const stripped = withoutWrittenId(read)
        if (stripped !== read) searchText.set(block.localId, stripped)
    }
    return searchText
}

/**
 * The [[Place]]s and [[Route]]s a document's [[Map Block]]s hold (ADR 0118), the [[Block
 * Concept]]s of the blocks they sit in, and what text search reads for those blocks instead of
 * their coordinates.
 *
 * A Map Block is a complete, outermost fence whose info word is `map`: one shown as an example
 * inside another fence is text. A document holding any protected content gives nothing, as the
 * Map View leaves Protected Documents out: the index is plaintext at rest, and the conservative
 * reading of a page with a cipher fence beside other text is the only safe one.
 */
function deriveMaps(
    text: string,
    blocks: readonly BlockRow[],
    links: readonly LinkRow[],
    lineToBlock: ReadonlyMap<number, number>,
): Pick<DerivedRows, 'mapItems' | 'mapConcepts' | 'searchText'> {
    const searchText = new Map<number, string>()
    // Most documents hold no map, and the fence scan below costs a pass over every line.
    if (!text.includes('```' + MAP_FENCE_INFO) || containsCipherFence(text)) return { mapItems: [], mapConcepts: [], searchText }

    const lines = text.split('\n')
    const { sorted, parent } = fencedBlockTree(fencedBlocks(lines))
    const mapItems: MapItemRow[] = []
    const mapBlocks = new Set<number>()
    // What search reads on each line of a Map Block's body: an item's name, or nothing. A line
    // that did not read may hold coordinates too, so it is left out as well.
    const searchLines = new Map<number, string>()
    sorted.forEach((fence, i) => {
        if (parent[i] !== -1 || fenceLineInfo(lines[fence.start])?.info !== MAP_FENCE_INFO) return
        const blockLocalId = lineToBlock.get(fence.start)
        if (blockLocalId === undefined) return
        mapBlocks.add(blockLocalId)
        const body = lines.slice(fence.start + 1, fence.end).map((line) => codeLineText(line, fence.fenceColumn))
        body.forEach((_, n) => searchLines.set(fence.start + 1 + n, ''))
        for (const item of readMapBody(body).items) {
            const line = fence.start + 1 + item.line
            searchLines.set(line, item.name)
            mapItems.push({ blockLocalId, fenceLine: fence.start, line, kind: item.kind, name: item.name, text: body[item.line] })
        }
    })

    // A block's text holds one line per source line from its first to its last (block-model.ts),
    // so a Map Block's lines are found in it by position.
    for (const id of mapBlocks) {
        const block = blocks[id]
        const read = block.text.split('\n').map((line, n) => searchLines.get(block.startLine + n) ?? line)
        searchText.set(id, read.join('\n'))
    }

    const byBlock = linksByBlock(links)
    const mapConcepts: MapConceptRow[] = []
    if (byBlock.size > 0) {
        for (const id of mapBlocks) {
            for (const { concept } of conceptChain(blocks, byBlock, id)) mapConcepts.push({ blockLocalId: id, concept })
        }
    }
    return { mapItems, mapConcepts, searchText }
}

/** The nearest ancestor of `block` that is a task, through any plain bullets and headings between. */
function nearestTaskAbove(blocks: readonly BlockRow[], taskIds: ReadonlySet<number>, block: BlockRow): number | null {
    for (let id = block.parentId; id !== null; id = blocks[id]?.parentId ?? null) {
        if (taskIds.has(id)) return id
    }
    return null
}

/**
 * The [[Task Concept]] rows for one document (ADR 0051): for each task, every concept
 * wikilinked on its own block or on ANY ancestor, up to the root.
 *
 * Headings are ancestors here because they are ancestors in the [[Block]] tree — the heading
 * spine is the same tree the [[Backlink]] breadcrumb walks. That is what makes
 * `# Work on [[Acme]]` claim every task in the section, which is the intended, load-bearing
 * consequence rather than a leak.
 */
function deriveTaskConcepts(blocks: BlockRow[], links: LinkRow[], taskBlocks: BlockRow[]): TaskConceptRow[] {
    if (taskBlocks.length === 0) return []
    const byBlock = linksByBlock(links)
    // Nothing is linked anywhere, so every task's only Task Concept is its document's —
    // which the index adds. Skipping the walk keeps the common journal page free.
    if (byBlock.size === 0) return []

    const rows: TaskConceptRow[] = []
    for (const task of taskBlocks) {
        for (const { concept } of conceptChain(blocks, byBlock, task.localId)) rows.push({ blockLocalId: task.localId, concept })
    }
    return rows
}

/** The concepts linked on each block, in the order they are written, by block. */
function linksByBlock(links: readonly LinkRow[]): Map<number, string[]> {
    const byBlock = new Map<number, string[]>()
    for (const link of links) {
        if (link.blockLocalId === null) continue
        const existing = byBlock.get(link.blockLocalId)
        if (existing) existing.push(link.concept)
        else byBlock.set(link.blockLocalId, [link.concept])
    }
    return byBlock
}

/** A concept linked on a block or on one of its ancestors, and how many levels out it was found. */
export interface BlockConcept {
    concept: string
    /** 0 on the block itself, 1 on its parent, and so on up to the root. */
    depth: number
}

/**
 * The walk under a [[Task Concept]] (ADR 0051): the concepts linked on block `from`, then on each
 * ancestor up to the root, each named once where it is nearest, whatever its case.
 */
function conceptChain(blocks: readonly BlockRow[], byBlock: ReadonlyMap<number, string[]>, from: number): BlockConcept[] {
    const out: BlockConcept[] = []
    const seen = new Set<string>()
    let depth = 0
    for (let id: number | null = from; id !== null; id = blocks[id]?.parentId ?? null, depth++) {
        for (const concept of byBlock.get(id) ?? []) {
            const key = conceptKey(concept)
            if (seen.has(key)) continue
            seen.add(key)
            out.push({ concept, depth })
        }
    }
    return out
}

/**
 * The concepts the block holding `line` (0-based, in `text`) answers to through its outline,
 * nearest first: exactly the Task Concepts the index derives for a task on that line, less the
 * document's own concept and its [[Scope]]s, which the caller knows by the document's name. What
 * a [[Kanban Board]] offers to open from the caret (ADR 0113). Empty on a line no block covers.
 */
export function blockConceptChain(text: string, line: number): BlockConcept[] {
    const { blocks, links, lineToBlock } = blocksAndLinks(text)
    const block = lineToBlock.get(line)
    return block === undefined ? [] : conceptChain(blocks, linksByBlock(links), block)
}

/**
 * The references a document makes BY ITS NAME: every wikilink nested in the concept string, at
 * every depth, outermost first. `[[[[Physics]] Quantum]] Field Theory` names two,
 * `[[Physics]] Quantum` and `Physics`, and is a backlink of both (ADR 0083).
 *
 * A [[Scoped Concept]]'s name *contains* its [[Scope]]'s name - that is what a rename of the
 * scope follows when it cascades (ADR 0038) - so a page named `[[Dev Doc]] file name` is a
 * reference to Dev Doc whether or not any body mentions it. Without this row a folder of such
 * files, copied into `pages/`, surfaced none of their scopes: no pageless Dev Doc in Quick
 * Find, nothing under its backlinks.
 *
 * The scan is the one the cascade uses (`isScopedBy` over `wikilinkOccurrencesInSource`),
 * not a second reading of the string, so a page references its scope precisely when a rename of
 * that scope would carry the page along. A journal's name is a date and yields nothing. Pure.
 */
export function deriveTitleLinks(concept: string): TitleLinkRow[] {
    if (!concept.includes('[[')) return []
    return wikilinkOccurrencesInSource(concept).map((occ) => ({
        concept: occ.concept,
        matchStart: occ.matchStart,
        matchEnd: occ.matchEnd,
    }))
}

/**
 * The [[Task Concept]]s every task in a document has, whatever its outline (ADR 0051): the
 * document's own concept, then the [[Scope]]s in its name, outermost first. The index writes these
 * for every task, and `/kanban` offers them after the block's own (ADR 0113).
 */
export function documentTaskConcepts(concept: string): string[] {
    return [concept, ...deriveTitleLinks(concept).map((link) => link.concept)]
}

/** The ancestor labels of a block, root-first (the outline-chain breadcrumb). */
export function ancestorChain(blocks: readonly BlockRow[], localId: number | null): string[] {
    const chain: string[] = []
    let id = localId
    while (id !== null) {
        const b = blocks[id]
        if (!b) break
        chain.unshift(b.label)
        id = b.parentId
    }
    return chain
}
