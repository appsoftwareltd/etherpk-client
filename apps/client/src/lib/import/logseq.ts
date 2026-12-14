/**
 * The Logseq converter.
 *
 * Structure is preserved verbatim (no heading promotion - see the roadmap's "formatted
 * headings inside outliner blocks"); tabs normalise to the default 2-space indent unit.
 * Namespaces become [[Scoped Concept]]s, journals convert to ISO file names, task
 * markers convert per ADR 0032, template blocks become [[Template]] pages (ADR 0144,
 * `logseq-templates.ts`), cards become [[Flashcard]]s and clozes highlights (ADR 0222), and
 * everything lossy lands in the report.
 */

import {
    normalizeDisplaySize,
    parseImageDisplaySizeHint,
} from '#lib/document/view/augmentations/image-display-size.js'
import { portableFileStem } from '#lib/document/wikilink/index.js'
import { MARKDOWN_LINK } from '#lib/document/markdown-link-target.js'

import { type AssetPlan, normaliseRef, planAssets, tryDecode } from './assets'
import { buildFrontmatter, createFenceTracker, dedupeConcept, outsideInlineCode, outsideInlineMaths, readSourceFrontmatter, scopedConceptName } from './convert-shared'
import { type LogseqConfig, logseqDateToIso, parseLogseqConfig } from './logseq-dates'
import { convertDynamicVariables, extractTemplateBlocks, keptVariablesDetail } from './logseq-templates'
import { parseLogseqTask, orgTimestampDate } from './logseq-tasks'
import { baseName, contentFiles, findFile, isMarkdownPath, readText } from './source'
import { type TaskTags, taskLine } from './task-tags'
import { breathe, type ConvertedDocument, type ConvertedGraph, type ImportControl, type ReportEntry, type SourceFile } from './types'

/** Journal file-stem formats tried after the configured one - real graphs mix eras. */
const FALLBACK_STEM_FORMATS = ['yyyy_MM_dd', 'yyyy-MM-dd', 'yyyyMMdd']

const BLOCK_REF = /\(\(([0-9a-fA-F][0-9a-fA-F-]{34,35})\)\)/g
const PAGE_PROP = /^([A-Za-z][A-Za-z0-9_-]*)::\s*(.*)$/

/**
 * Logseq's card tag (ADR 0222), in the three forms that reference its `card` page (`#card`, `#[[card]]`,
 * `[[card]]`, in any case): what makes a block a flashcard there. A tag must start the text or follow
 * a space or `(`, as the general tag rule below reads one, and a longer name (`#cards`,
 * `[[card games]]`) or a link inside another (`[[[[card]] x]]`) is another page.
 */
const CARD_TAG = /(^|[\s(])#card(?![\w-])|(^|[\s(])#\[\[card\]\]|(?<!\[)\[\[card\]\](?!\])/gi

/** The block properties Logseq writes its review schedule for a card in (SM-5), which a Flashcard's schedule cannot use. */
const CARD_SCHEDULE_PROP = /^\s*card-(?:last-interval|repeats|ease-factor|next-schedule|last-reviewed|last-score)::/

/**
 * `{{cloze text}}`, Logseq's cloze, with its optional hint after `\\`: `{{cloze 443 \\ a port}}`. Logseq
 * shows the text joined at its commas as written, so the whole text is the answer.
 */
const CLOZE = /\{\{cloze\s+([^}]*[^}\s])\s*\}\}/g

/** A cloze as a highlight, the hidden part of a Cloze in EtherPK, with its hint, if any, as words in brackets after it. */
function clozeAsHighlight(all: string, content: string): string {
    const parts = content.split('\\\\')
    // As Logseq reads it: only the part after the last separator is the hint.
    const answer = parts.slice(0, Math.max(1, parts.length - 1)).join('\\\\').trim()
    const hint = parts.length > 1 ? parts[parts.length - 1].trim() : ''
    if (answer === '') return all
    return hint === '' ? `==${answer}==` : `==${answer}== (${hint})`
}

interface LogseqDoc {
    kind: 'journal' | 'page'
    concept: string
    fileName: string
    lines: string[]
    props: Record<string, string>
    /** The keys of the YAML block a [[Mind Map]] page starts with ({@link mindMapSource}), which its frontmatter keeps. */
    frontmatter?: Record<string, unknown>
    sourcePath: string
    /** A page made from a `template::` block (ADR 0144). `isTemplatePage` also counts a page whose own properties say `template::`. */
    fromTemplateBlock?: boolean
}

interface BlockRef {
    concept: string
    text: string
}

/** Split `alias:: [[A]], B` style values into clean names. */
function splitPropList(value: string): string[] {
    return value
        .split(',')
        .map((part) => part.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim())
        .filter((part) => part !== '')
}

/** The page concept for a Logseq file stem: percent-decoded, `___`/`/` namespaces scoped. */
function pageConcept(stem: string): { concept: string; namespace: boolean } {
    const decoded = tryDecode(stem).replace(/___/g, '/')
    const segments = decoded
        .split('/')
        .map((s) => s.trim())
        .filter((s) => s !== '')
    if (segments.length > 1) return { concept: scopedConceptName(segments), namespace: true }
    return { concept: decoded, namespace: false }
}

/** Leading tabs (Logseq's indent) become two spaces so the bullet/task regexes below read them; the
 *  Indent Unit normaliser in convert.ts then puts the whole document on the grid (ADR 0067). */
function normaliseIndent(line: string): string {
    return line.replace(/^[\t ]*/, (ws) => ws.replace(/\t/g, '  '))
}

/** Top-of-file `key:: value` page properties: collect and strip. */
function extractPageProps(lines: string[]): { props: Record<string, string>; body: string[] } {
    const props: Record<string, string> = {}
    let i = 0
    while (i < lines.length) {
        const match = PAGE_PROP.exec(lines[i])
        if (!match) break
        props[match[1].toLowerCase()] = match[2].trim()
        i += 1
    }
    // Properties are only page properties when they sit at the very top.
    return { props, body: lines.slice(i) }
}

interface InlineContext {
    concept: string
    config: LogseqConfig
    blockRefs: Map<string, BlockRef>
    assetPlan: AssetPlan
    report: ReportEntry[]
    /** Namespace link targets already reported (dedupe - one entry per target). */
    reportedNamespaces: Set<string>
    /** Documents whose image-size conversion has been reported (one entry per document). */
    reportedImageSizes: Set<string>
    /** Documents whose dropped card schedule has been reported (one entry per document). */
    reportedCardSchedules: Set<string>
    sourceDir: string
}

/**
 * Logseq's image dimensions: `![alt](path){:height 609, :width 463}`.
 *
 * EtherPK carries the same idea as a [[Display Size]] hint in the alt text - `![alt|463x609]`
 * - which is the form the Obsidian importer already produces for `![[img|300]]`. Note the
 * **transposition**: Logseq writes height first, the hint is `WIDTHxHEIGHT`. On the graph this
 * was built against, 2097 images carry these attributes, and left alone they both stop the
 * image rendering (the trailing `{...}` means the image is no longer a bullet's sole content)
 * and show up as literal junk.
 *
 * Deliberately permissive about the attribute block's internals: the keys are matched
 * wherever they appear, so `{:width 463, :height 609}` and extra keys both work.
 */
const LOGSEQ_IMAGE_ATTRS = new RegExp(`${MARKDOWN_LINK}\\{(?<attrs>:[^}]*)\\}`, 'g')

/**
 * The inline transform chain, applied outside fences, inline maths and inline code. `firstLine` is a
 * bullet's own line, where Logseq's card tag becomes a [[Flashcard]]'s marker.
 */
function transformInline(text: string, ctx: InlineContext, firstLine = false): string {
    return outsideInlineMaths(text, (prose) => transformProse(prose, ctx, firstLine))
}

/** {@link transformInline} over text holding no maths. */
function transformProse(text: string, ctx: InlineContext, firstLine: boolean): string {
    return outsideInlineCode(text, (segment) => {
        let out = segment

        // A card is a Flashcard, marked on its first line. Done before block references are inlined, so
        // a block that quotes a card keeps the quoted tag as an ordinary link and is no Flashcard itself.
        if (firstLine) {
            out = out.replace(CARD_TAG, (_all, tagBefore?: string, linkTagBefore?: string) => `${tagBefore ?? linkTagBefore ?? ''}[[Flashcard]]`)
        }

        // Logseq's older ^^highlight^^ spelling becomes the ==highlight== the editor renders (ADR 0077).
        out = out.replace(/\^\^([^\s^](?:[^^\n]*[^\s^])?)\^\^/g, '==$1==')

        // A cloze is the hidden part of a card: in EtherPK, a highlight hidden while a Cloze is reviewed.
        out = out.replace(CLOZE, clozeAsHighlight)

        // {{embed [[X]]}} → [[X]]; {{embed ((uuid))}} → ((uuid)) (handled next).
        out = out.replace(/\{\{embed\s+(\[\[[^\]]+\]\]|\(\([0-9a-fA-F-]+\)\))\s*\}\}/g, (_all, inner: string) => {
            ctx.report.push({
                category: 'degradation',
                concept: ctx.concept,
                detail: `Embed \`{{embed ${inner}}}\` degraded to a plain reference`,
            })
            return inner
        })

        // ((uuid)) block refs: inline the referenced block's text plus its source link.
        out = out.replace(BLOCK_REF, (all, uuid: string) => {
            const target = ctx.blockRefs.get(uuid.toLowerCase())
            if (!target) {
                ctx.report.push({
                    category: 'unresolved',
                    concept: ctx.concept,
                    detail: `Block reference \`${all}\` could not be resolved - left as-is`,
                })
                return all
            }
            ctx.report.push({
                category: 'degradation',
                concept: ctx.concept,
                detail: `Block reference inlined as its text with a link to [[${target.concept}]]`,
            })
            return `${target.text} ([[${target.concept}]])`
        })

        // Remaining {{...}} macros (query, renderer...) are inert text - leave, report.
        for (const macro of out.matchAll(/\{\{[^}]*\}\}/g)) {
            ctx.report.push({
                category: 'unsupported',
                concept: ctx.concept,
                detail: `Macro \`${macro[0]}\` left as-is (no EtherPK equivalent)`,
            })
        }

        // A Logseq tag IS a page reference: #tag → [[tag]], #[[multi word]] → [[multi word]].
        out = out.replace(/(^|[\s(])#\[\[([^\]]+)\]\]/g, '$1[[$2]]')
        out = out.replace(/(^|[\s(])#([A-Za-z0-9][\w-]*)/g, '$1[[$2]]')

        // Wikilink targets: date-page titles → ISO; namespace paths → scoped chains.
        out = out.replace(/\[\[([^[\]]+)\]\]/g, (all, target: string) => {
            const iso = logseqDateToIso(target, ctx.config.journalTitleFormat)
            if (iso) return `[[${iso}]]`
            if (target.includes('/') && !target.includes('://')) {
                const segments = target
                    .split('/')
                    .map((s) => s.trim())
                    .filter((s) => s !== '')
                if (segments.length > 1) {
                    if (!ctx.reportedNamespaces.has(target)) {
                        ctx.reportedNamespaces.add(target)
                        ctx.report.push({
                            category: 'rename',
                            concept: ctx.concept,
                            detail: `Namespace links to \`${target}\` rewritten to the scoped concept [[${scopedConceptName(segments)}]]`,
                        })
                    }
                    return `[[${scopedConceptName(segments)}]]`
                }
            }
            return all
        })

        // Markdown asset references → the new content-hashed names.
        out = out.replace(new RegExp(MARKDOWN_LINK, 'g'), (...args) => {
            const groups = args.at(-1) as { bang: string; label: string; target: string }
            const path = normaliseRef(groups.target, ctx.sourceDir)
            const planned = ctx.assetPlan.byPath.get(path)
            if (!planned) return args[0] as string
            ctx.assetPlan.markReferenced(planned)
            return `${groups.bang}[${groups.label}](${planned.ref})`
        })

        // Image dimensions → the display-size hint. Runs AFTER the ref rewrite so it moves
        // the size onto the final reference rather than having to resolve the asset again.
        out = out.replace(LOGSEQ_IMAGE_ATTRS, (...args) => {
            const { label: alt, target: ref, attrs } = args.at(-1) as Record<string, string>
            const width = /:width\s+(\d{1,5})/.exec(attrs)?.[1]
            const height = /:height\s+(\d{1,5})/.exec(attrs)?.[1]

            // Width-less: the hint has no height-only form (`|300` / `|300x200` only), so
            // there is nothing faithful to convert to. Drop the attributes - keeping them
            // would leave visible junk AND stop the image rendering - and say so.
            if (!width) {
                if (!ctx.reportedImageSizes.has(ctx.concept)) {
                    ctx.reportedImageSizes.add(ctx.concept)
                    ctx.report.push({
                        category: 'degradation',
                        concept: ctx.concept,
                        detail: `Image attributes \`{:${attrs.trim()}}\` dropped - a display size needs a width (a height alone has no equivalent)`,
                    })
                }
                return `![${alt}](${ref})`
            }

            const spec = normalizeDisplaySize(height ? `${width}x${height}` : width)
            if (!spec) return `![${alt}](${ref})`

            // One entry per document: 2097 images on the source graph would otherwise bury
            // the rest of the report.
            if (!ctx.reportedImageSizes.has(ctx.concept)) {
                ctx.reportedImageSizes.add(ctx.concept)
                ctx.report.push({
                    category: 'degradation',
                    concept: ctx.concept,
                    detail: `Image dimensions converted to display-size hints (\`|${spec}\`) - EtherPK treats these as a maximum, so a smaller image is shown at its natural size rather than enlarged`,
                })
            }
            // The alt may already carry a hint (an earlier conversion, or hand-authored);
            // the last one wins in the parser, so strip it rather than stacking `|a|b`.
            return `![${parseImageDisplaySizeHint(alt).cleanAlt}|${spec}](${ref})`
        })

        return out
    })
}

/** A task bullet already emitted, still open to metadata from its continuation lines. */
interface OpenTask {
    index: number
    indent: string
    bullet: string
    done: boolean
    tags: TaskTags
    text: string
}

/**
 * Whether `line` is a block property the import drops: machine noise, or the review schedule Logseq
 * keeps under a card, which is reported once for the document.
 */
function isDroppedProperty(line: string, ctx: InlineContext): boolean {
    if (/^\s*(id|collapsed)::\s/.test(line)) return true
    // EtherPK schedules a Flashcard outside the document, from its first review in EtherPK.
    if (!CARD_SCHEDULE_PROP.test(line)) return false
    if (!ctx.reportedCardSchedules.has(ctx.concept)) {
        ctx.reportedCardSchedules.add(ctx.concept)
        ctx.report.push({
            category: 'drop',
            concept: ctx.concept,
            detail: 'The review schedule Logseq kept for its cards (the `card-*` properties) was dropped. In EtherPK each Flashcard starts as new.',
        })
    }
    return true
}

/** Walk one document's body lines, applying every per-line conversion. */
function convertBody(lines: string[], ctx: InlineContext): string[] {
    const out: string[] = []
    const inFence = createFenceTracker()
    let task: OpenTask | null = null
    let logbook: { completedDate: string | null } | null = null

    const rerender = () => {
        if (task) out[task.index] = taskLine(task.indent, task.bullet, task.done, task.tags, task.text)
    }

    for (const raw of lines) {
        if (inFence(raw)) {
            out.push(raw)
            continue
        }
        const line = normaliseIndent(raw)

        // :LOGBOOK: drawers: mine the DONE date, then drop the drawer.
        if (logbook) {
            const state = /State "DONE"[^[]*\[(\d{4}-\d{2}-\d{2})/.exec(line)
            if (state) logbook.completedDate = state[1]
            if (/^\s*:END:\s*$/.test(line)) {
                if (task && task.done && logbook.completedDate) {
                    task.tags.completed = logbook.completedDate
                    rerender()
                }
                logbook = null
            }
            continue
        }
        if (/^\s*:LOGBOOK:\s*$/.test(line)) {
            logbook = { completedDate: null }
            ctx.report.push({
                category: 'drop',
                concept: ctx.concept,
                detail: 'A :LOGBOOK: drawer was dropped',
            })
            continue
        }

        if (isDroppedProperty(line, ctx)) continue

        // DEADLINE / SCHEDULED continuation lines fold into the open task's tag run.
        const dated = /^\s*(DEADLINE|SCHEDULED):\s*(.*)$/.exec(line)
        if (dated && task) {
            const iso = orgTimestampDate(dated[2])
            if (iso) {
                if (dated[1] === 'DEADLINE') task.tags.due = iso
                else task.tags.scheduled = iso
                rerender()
                continue
            }
        }

        // An empty block is a lone `-` in Logseq; written `- `, with its space, it stays a bullet in the editor.
        const bullet = /^(\s*)([-*])(?:\s+|$)(.*)$/.exec(line)
        if (bullet) {
            const [, indent, marker, content] = bullet
            const parsed = parseLogseqTask(content)
            if (parsed) {
                const text = transformInline(parsed.text, ctx, true)
                task = { index: out.length, indent, bullet: marker, done: parsed.done, tags: parsed.tags, text }
                out.push(taskLine(indent, marker, parsed.done, parsed.tags, text))
            } else {
                task = null
                out.push(`${indent}${marker} ${transformInline(content, ctx, true)}`)
            }
            continue
        }

        if (line.trim() === '') task = null
        out.push(transformInline(line, ctx))
    }
    reportCardsLost(lines, out, ctx)
    return out
}

/**
 * Say in the report, once a document for each kind, where a Logseq card does not come across as the
 * Flashcard it was: a card that is also a task, and the card tag on a block's later line (EtherPK
 * reads the marker on the first line only). A cloze card with blocks under it comes across as it
 * was: its highlights are hidden in turn and the blocks are shown with the hidden words.
 */
function reportCardsLost(lines: readonly string[], out: readonly string[], ctx: InlineContext): void {
    const reasons = new Set<string>()
    const isBullet = (line: string) => /^\s*[-*](?:\s|$)/.test(line)
    const inFence = createFenceTracker()
    for (const raw of lines) {
        if (inFence(raw)) continue
        CARD_TAG.lastIndex = 0
        if (!isBullet(raw) && CARD_TAG.test(raw)) reasons.add('A card tag on a later line of a block was kept as a link: a Flashcard is marked on its first line. Move [[card]] to the first line, as [[Flashcard]], to review it.')
    }
    out.forEach((line) => {
        if (!/\[\[Flashcard\]\]/.test(line)) return
        if (/^\s*[-*] \[[ xX/-]\]/.test(line)) {
            reasons.add('A card that was also a task (TODO … #card) is a task in EtherPK, not a Flashcard. Take the task out of its first line to review it.')
        }
    })
    for (const detail of reasons) ctx.report.push({ category: 'drop', concept: ctx.concept, detail })
}

export async function convertLogseq(files: SourceFile[], control?: ImportControl): Promise<ConvertedGraph> {
    const onProgress = control?.onProgress
    const report: ReportEntry[] = []
    const configFile = findFile(files, 'logseq/config.edn')
    const config = parseLogseqConfig(configFile ? await readText(configFile) : null)

    const content = contentFiles(files)
    const assetPlan = await planAssets(
        content.filter((f) => !isMarkdownPath(f.path)),
        { control },
    )

    // First pass: identity. Journals first so a date-named page defers to the journal.
    const { docs, claim } = documentClaimer(report)

    const mdFiles = content.filter((f) => isMarkdownPath(f.path))
    const journalFiles = mdFiles.filter((f) => f.path.startsWith('journals/'))
    const pageFiles = mdFiles.filter((f) => !f.path.startsWith('journals/'))

    // Reading every markdown file is the long, I/O-bound opening stretch. It awaits (so it
    // never blocked), but it reported nothing at all, which on a big graph is a silent minute.
    let read = 0
    const reportRead = () => onProgress?.({ label: 'Reading files', done: ++read, total: mdFiles.length })

    for (const file of journalFiles) {
        reportRead()
        control?.signal?.throwIfAborted()
        claim(await readJournal(file, config, report))
    }

    for (const file of pageFiles) {
        reportRead()
        control?.signal?.throwIfAborted()
        claim(await readPage(file, report))
    }

    // Templates. A `template::` block moves to a page of its own, `[[Templates]] Name`, and leaves
    // the page it sat on (ADR 0144). This runs once every file has its name, so a template whose
    // name is taken is the one suffixed. Logseq finds a template by the name its property gives,
    // so that name is kept here for `:default-templates`, and the first template with a name wins.
    const templatesByName = liftTemplateBlocks(docs, claim, report)

    // Block-ref index: uuid → the owning bullet's cleaned first-line text + final concept.
    // Walks every line of every document with no I/O, so nothing yielded here before.
    const blockRefs = await indexBlockRefs(docs, control)

    // Second pass: convert bodies and assemble file texts.
    const documents: ConvertedDocument[] = []
    const reportedNamespaces = new Set<string>()
    const reportedImageSizes = new Set<string>()
    const reportedCardSchedules = new Set<string>()
    let converted = 0
    for (const doc of docs) {
        // The loop that DID report but never yielded: without this the toast froze on the
        // first tick and jumped straight to the last.
        await breathe(control)
        onProgress?.({ label: 'Converting documents', done: ++converted, total: docs.length })
        const ctx: InlineContext = {
            concept: doc.concept,
            config,
            blockRefs,
            assetPlan,
            report,
            reportedNamespaces,
            reportedImageSizes,
            reportedCardSchedules,
            sourceDir: doc.sourcePath.includes('/') ? doc.sourcePath.slice(0, doc.sourcePath.lastIndexOf('/')) : '',
        }
        documents.push(convertDoc(doc, ctx, report))
    }

    for (const asset of assetPlan.assets.filter((a) => a.unreferenced)) {
        report.push({
            category: 'unreferenced',
            detail: `Asset "${asset.fileName}" is referenced by no document (imported anyway)`,
        })
    }

    // `:default-templates {:journals "Name"}` becomes the graph's Journal Template (ADR 0145), named
    // by the page the template became. Graph Settings travel in `settings`, as an EtherPK source's do.
    const settings = journalTemplateSettings(config, templatesByName, report)

    return { documents, assets: assetPlan.assets, ...(settings ? { settings } : {}), report }
}

/**
 * The documents in the order they were claimed, and `claim`, which gives each one a concept and a
 * file name no earlier document has, reporting any it had to change.
 */
function documentClaimer(report: ReportEntry[]): { docs: LogseqDoc[]; claim: (doc: LogseqDoc) => void } {
    const docs: LogseqDoc[] = []
    const takenConcepts = new Set<string>()
    const takenFileNames = new Set<string>()
    const claim = (doc: LogseqDoc): void => {
        const concept = dedupeConcept(doc.concept, (key) => takenConcepts.has(key))
        if (concept !== doc.concept) {
            report.push({
                category: 'collision',
                concept,
                detail: `Concept "${doc.concept}" already exists - this document was renamed to "${concept}"`,
            })
            doc.concept = concept
            if (doc.kind === 'page') doc.fileName = `${portableFileStem(concept)}.md`
        }
        takenConcepts.add(doc.concept.toLowerCase())
        let fileName = doc.fileName
        for (let n = 2; takenFileNames.has(fileName.toLowerCase()); n++) {
            fileName = doc.fileName.replace(/\.md$/i, ` (${n}).md`)
        }
        if (fileName !== doc.fileName) {
            report.push({
                category: 'collision',
                concept: doc.concept,
                detail: `File name "${doc.fileName}" already taken - stored as "${fileName}" (frontmatter title keeps the concept)`,
            })
            doc.fileName = fileName
        }
        takenFileNames.add(doc.fileName.toLowerCase())
        docs.push(doc)
    }
    return { docs, claim }
}

/** A file of the journals folder: that day's journal, or a page when its name is no date the config reads. */
async function readJournal(file: SourceFile, config: LogseqConfig, report: ReportEntry[]): Promise<LogseqDoc> {
    const stem = baseName(file.path).replace(/\.md$/i, '')
    const lines = (await readText(file)).split('\n')
    const { props, body } = extractPageProps(lines)
    let iso: string | null = null
    for (const format of [config.journalFileFormat, ...FALLBACK_STEM_FORMATS]) {
        iso = logseqDateToIso(stem, format)
        if (iso) break
    }
    if (!iso) {
        report.push({
            category: 'rename',
            concept: stem,
            detail: `Journal file "${stem}.md" does not match the journal date format - imported as a page`,
        })
        return { kind: 'page', concept: stem, fileName: `${portableFileStem(stem)}.md`, lines: body, props, sourcePath: file.path }
    }
    if (`${iso}.md` !== baseName(file.path)) {
        report.push({
            category: 'rename',
            concept: iso,
            detail: `Journal "${stem}.md" renamed to "${iso}.md"`,
        })
    }
    return { kind: 'journal', concept: iso, fileName: `${iso}.md`, lines: body, props, sourcePath: file.path }
}

/**
 * The YAML block of a page that is a [[Mind Map]] (`mindmap: true`, ADR 0238) as its keys, and the
 * text after it, or null for any other page. Logseq writes a page's properties as `key:: value`
 * lines, so a block that marks a Mind Map is one EtherPK wrote. Its keys are carried into the page's
 * frontmatter, where the mark is read; left in the body, the page would no longer be a Mind Map. The
 * written ids that end its bullets and its Mind Map Block come across with the body, which no step
 * here takes a trailing ` ^w9x3f` from. Any other page's YAML block stays the text it was.
 */
function mindMapSource(text: string): { frontmatter: Record<string, unknown>; body: string } | null {
    const source = readSourceFrontmatter(text)
    return source.kind === 'yaml' && source.data.mindmap === true ? { frontmatter: source.data, body: source.body } : null
}

/** A page file, named by its `title::` or its file name. A namespace becomes a scoped concept. */
async function readPage(file: SourceFile, report: ReportEntry[]): Promise<LogseqDoc> {
    const stem = baseName(file.path).replace(/\.md$/i, '')
    const text = await readText(file)
    const mindMap = mindMapSource(text)
    const lines = (mindMap?.body ?? text).split('\n')
    const { props, body } = extractPageProps(lines)
    if (mindMap) {
        // The page is named as EtherPK named it: by the block's `title:`, or by its file.
        const title = mindMap.frontmatter.title
        const concept = typeof title === 'string' && title.trim() !== '' ? title : pageConcept(stem).concept
        return { kind: 'page', concept, fileName: `${portableFileStem(concept)}.md`, lines: body, props, frontmatter: mindMap.frontmatter, sourcePath: file.path }
    }
    const fromTitle = props.title ? pageConcept(props.title) : null
    const fromStem = pageConcept(stem)
    const { concept, namespace } = fromTitle ?? fromStem
    if (namespace) {
        report.push({
            category: 'rename',
            concept,
            detail: `Namespace page "${fromTitle ? props.title : tryDecode(stem)}" became the scoped concept "${concept}"`,
        })
    }
    return { kind: 'page', concept, fileName: `${portableFileStem(concept)}.md`, lines: body, props, sourcePath: file.path }
}

/**
 * Move each `template::` block to a page of its own and claim it. Returns each template's Logseq
 * name, lower-cased, with the concept it became: the first template with a name wins.
 */
function liftTemplateBlocks(docs: LogseqDoc[], claim: (doc: LogseqDoc) => void, report: ReportEntry[]): Map<string, string> {
    const templatesByName = new Map<string, string>()
    const nameTemplate = (logseqName: string, concept: string) => {
        const key = logseqName.trim().toLowerCase()
        if (!templatesByName.has(key)) templatesByName.set(key, concept)
    }
    for (const doc of [...docs]) {
        if (isTemplatePage(doc)) nameTemplate(doc.props.template, doc.concept)
        const { lines, templates } = extractTemplateBlocks(doc.lines)
        if (templates.length === 0) continue
        doc.lines = lines
        for (const template of templates) {
            const concept = scopedConceptName(['Templates', template.name])
            const page: LogseqDoc = {
                kind: 'page',
                concept,
                fileName: `${portableFileStem(concept)}.md`,
                lines: template.lines,
                props: {},
                // Asset references in the block are relative to the file it came from.
                sourcePath: doc.sourcePath,
                fromTemplateBlock: true,
            }
            claim(page)
            nameTemplate(template.name, page.concept)
            report.push({
                category: 'rename',
                concept: page.concept,
                detail: `The Logseq template "${template.name}" in [[${doc.concept}]] became a Template page of its own, and was removed from [[${doc.concept}]].`,
            })
        }
    }
    return templatesByName
}

/** Block-ref index: each block id, with its bullet's first-line text and the concept it is on. */
async function indexBlockRefs(docs: readonly LogseqDoc[], control: ImportControl | undefined): Promise<Map<string, BlockRef>> {
    const onProgress = control?.onProgress
    const blockRefs = new Map<string, BlockRef>()
    let indexed = 0
    for (const doc of docs) {
        await breathe(control)
        onProgress?.({ label: 'Indexing references', done: ++indexed, total: docs.length })
        let lastBullet: string | null = null
        for (const line of doc.lines) {
            const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
            if (bullet) {
                const parsed = parseLogseqTask(bullet[1])
                lastBullet = parsed ? parsed.text : bullet[1]
                continue
            }
            const id = /^\s*id::\s*([0-9a-fA-F-]{36})\s*$/.exec(line)
            if (id && lastBullet !== null) {
                blockRefs.set(id[1].toLowerCase(), { concept: doc.concept, text: lastBullet.trim() })
            }
        }
    }
    return blockRefs
}

/** The keys a [[Mind Map]] page's own YAML block held, the mark among them. Its name is the concept, as for any page. */
function writtenKeys(doc: LogseqDoc): Record<string, unknown> {
    if (!doc.frontmatter) return {}
    return Object.fromEntries(Object.entries(doc.frontmatter).filter(([key]) => key !== 'title'))
}

/** One document in EtherPK's form: its body converted, a Template's variables filled in, and its frontmatter rebuilt. */
function convertDoc(doc: LogseqDoc, ctx: InlineContext, report: ReportEntry[]): ConvertedDocument {
    const template = isTemplatePage(doc)
    let body = convertBody(doc.lines, ctx).join('\n')
    if (template) {
        // Only a Template's variables are filled in when it is copied, so only here do they mean anything.
        const variables = convertDynamicVariables(body)
        body = variables.text
        if (variables.kept.length > 0) {
            report.push({ category: 'unsupported', concept: doc.concept, detail: keptVariablesDetail(variables.kept) })
        }
    }

    // A Template copies only its body, so the property saying whether the block went with
    // its children has nothing left to say.
    const dropped = ['title', 'alias', 'aliases', ...(template ? ['template-including-parent'] : [])]
    const custom: Record<string, unknown> = Object.fromEntries(Object.entries(doc.props).filter(([key]) => !dropped.includes(key)))
    if (template) {
        // `template: true` marks a Template (ADR 0144). Logseq's value is the name it went by,
        // and a Template is named by its page, so a different name is reported.
        custom.template = true
        const logseqName = doc.props.template?.trim()
        if (logseqName && logseqName.toLowerCase() !== doc.concept.toLowerCase()) {
            report.push({
                category: 'rename',
                concept: doc.concept,
                detail: `Logseq named this template "${logseqName}". A Template takes the name of its page, so it is now the Template "${doc.concept}".`,
            })
        }
    }
    const aliasList = splitPropList(doc.props.aliases ?? doc.props.alias ?? '')
    const written = writtenKeys(doc)
    let frontmatter: Record<string, unknown> = {}
    if (doc.kind === 'page') {
        frontmatter = { title: doc.concept, ...written, ...(aliasList.length ? { aliases: aliasList } : {}), ...custom }
    } else {
        if (doc.props.title !== undefined) {
            report.push({
                category: 'drop',
                concept: doc.concept,
                detail: `A journal's title:: property was dropped (a journal's identity is its date)`,
            })
        }
        frontmatter = { ...(aliasList.length ? { aliases: aliasList } : {}), ...custom }
    }

    return {
        kind: doc.kind,
        concept: doc.concept,
        fileName: doc.fileName,
        text: `${buildFrontmatter(frontmatter)}${body}`,
    }
}

/** The Graph Settings that name the Journal Template, from `:default-templates {:journals "Name"}`. */
function journalTemplateSettings(config: LogseqConfig, templatesByName: ReadonlyMap<string, string>, report: ReportEntry[]): Record<string, unknown> | undefined {
    let settings: Record<string, unknown> | undefined
    if (config.journalTemplate) {
        const journalTemplate = templatesByName.get(config.journalTemplate.toLowerCase())
        if (journalTemplate) {
            settings = { journalTemplate }
        } else {
            report.push({
                category: 'unresolved',
                detail: `logseq/config.edn names "${config.journalTemplate}" as the default journal template, but the import found no template with that name. The graph has no Journal Template.`,
            })
        }
    }
    return settings
}

/** A page that becomes a Template: one made from a `template::` block, or whose page properties name it a template. */
function isTemplatePage(doc: LogseqDoc): boolean {
    return doc.kind === 'page' && (doc.fromTemplateBlock === true || (doc.props.template ?? '').trim() !== '')
}
