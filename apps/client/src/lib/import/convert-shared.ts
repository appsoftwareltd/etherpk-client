/**
 * Line-walk helpers shared by the Logseq, Obsidian and AS Notes converters: fence tracking
 * (fence interiors pass through verbatim - the degradation policy never rewrites code), an
 * inline-code guard, the scoped-concept chain for hierarchies, and reading and assembling
 * frontmatter.
 */

import { frontmatterData, renderFrontmatter } from '#lib/document/frontmatter/frontmatter-yaml.js'
import { scanInlineMath } from '#lib/document/view/augmentations/math-inline-core.js'
import { frontmatterSpan } from '#lib/storage/fs/frontmatter-span.js'

/**
 * A source document's Frontmatter as a converter must see it. `parseFrontmatter` answers "no
 * properties" both for a document without a block and for one whose block YAML rejects, and a
 * converter that rebuilt the block from that answer deleted the second kind. `unreadable` keeps
 * the block's text so the converter can carry it over as written.
 */
export type SourceFrontmatter =
    | { kind: 'none'; data: Record<string, unknown>; body: string }
    | { kind: 'yaml'; data: Record<string, unknown>; body: string }
    | {
          kind: 'unreadable'
          data: Record<string, unknown>
          body: string
          /** The whole block, both delimiters and the closing line break included. */
          block: string
          /** The lines between the delimiters. */
          yaml: string
      }

export function readSourceFrontmatter(text: string): SourceFrontmatter {
    const span = frontmatterSpan(text)
    if (!span) return { kind: 'none', data: {}, body: text }
    const body = text.slice(span.end)
    const data = frontmatterData(span.body)
    if (data === null) return { kind: 'unreadable', data: {}, body, block: text.slice(0, span.end), yaml: span.body }
    return { kind: 'yaml', data, body }
}

/** The report line for a block kept as written (see {@link SourceFrontmatter}). */
export const UNREADABLE_FRONTMATTER_DETAIL =
    'Frontmatter is not valid YAML, so it was kept exactly as written. EtherPK reads none of its properties until it is corrected.'

/**
 * Tracks fenced-code state across a line walk. Call once per line, in order; returns
 * true when the line must pass through verbatim (an opening/closing fence line or any
 * interior line). Tolerates bullet-carried fences (`- ```js`) the way the outliner does.
 */
export function createFenceTracker(): (line: string) => boolean {
    let open: string | null = null
    return (line) => {
        const fence = /^\s*(?:[-*+]\s+)?(`{3,}|~{3,})/.exec(line)
        if (open) {
            if (fence && fence[1][0] === open[0] && fence[1].length >= open.length) open = null
            return true
        }
        if (fence) {
            open = fence[1]
            return true
        }
        return false
    }
}

/**
 * Apply `transform` to the parts of `text` outside inline-code spans (single or double
 * backtick pairs). An unpaired backtick leaves the tail untransformed - the safe side.
 */
export function outsideInlineCode(text: string, transform: (segment: string) => string): string {
    const parts = text.split(/(`+[^`]*`+)/)
    return parts.map((part, i) => (i % 2 === 0 ? transform(part) : part)).join('')
}

/**
 * Apply `transform` to the parts of each line of `text` outside inline maths, read as EtherPK reads
 * it (`scanInlineMath`). Maths is opaque (EtherPK Format version 4): a tag or a link inside a formula
 * is part of it, so a converter leaves the formula as written.
 */
export function outsideInlineMaths(text: string, transform: (segment: string) => string): string {
    if (!text.includes('$')) return transform(text)
    return text
        .split('\n')
        .map((line) => {
            let out = ''
            let at = 0
            for (const span of scanInlineMath(line)) {
                out += transform(line.slice(at, span.from)) + line.slice(span.from, span.to)
                at = span.to
            }
            return out + transform(line.slice(at))
        })
        .join('\n')
}

/**
 * The scoped-concept name for a hierarchy path (CONTEXT.md → [[Scoped Concept]]):
 * `a/b` → `[[a]] b`, `a/b/c` → `[[[[a]] b]] c` - each level scopes the next, so the
 * parent linkage survives as backlinks.
 */
export function scopedConceptName(segments: string[]): string {
    return segments.reduce((scope, segment) => (scope === '' ? segment : `[[${scope}]] ${segment}`), '')
}

/** Serialize frontmatter (`''` when there is nothing to write). Key order is the caller's. */
export function buildFrontmatter(data: Record<string, unknown>): string {
    const entries = Object.entries(data).filter(([, v]) => v !== undefined && v !== null)
    if (entries.length === 0) return ''
    return renderFrontmatter(Object.fromEntries(entries))
}

/** Append ` (2)`, ` (3)`... to a concept until `taken` no longer contains its key. */
export function dedupeConcept(concept: string, taken: (key: string) => boolean): string {
    if (!taken(concept.toLowerCase())) return concept
    for (let n = 2; ; n++) {
        const candidate = `${concept} (${n})`
        if (!taken(candidate.toLowerCase())) return candidate
    }
}
