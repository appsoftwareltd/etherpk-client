/**
 * The few pieces of EtherPK Format a [[Flashcard]] is read from: inline code, fenced code,
 * `==highlight==`s and `[[wikilinks]]` in a [[Block]]'s text. The extension may not import the
 * Client's parsers, so this module reads them again by the same rules:
 *
 * - A fenced block opens with three or more backticks and closes with a bare run of exactly as many
 *   at the same column (`fenced-code.ts`, ADR 0020). An opener with no closer is no fence.
 * - A code span runs from a run of backticks to the next run of exactly as many (CommonMark). Nothing
 *   inside a code span or a fence is a link or a highlight (EtherPK Format, Links).
 * - A [[Highlight]] is `==text==` with the flanking rule the editor's parser and the publisher share
 *   (`highlight-mark.ts`, `mark-rule.ts`): no space just inside the `==`, and punctuation just inside
 *   only when space or punctuation sits outside.
 * - A wikilink is `[[…]]` matched with a stack, so a scoped name yields its outer and inner links
 *   (`wikilink/parser.ts`).
 *
 * Inline constructs never cross a blank line or a fence line, so the text is read in segments: the
 * runs of lines with words between them.
 *
 * Pure: strings in, offsets out.
 */

/** A half-open range of character offsets, `[from, to)`. */
export interface Span {
    from: number
    to: number
}

/** A `==highlight==`: `from`/`to` cover the marks, `innerFrom`/`innerTo` the text between them. */
export interface HighlightSpan extends Span {
    innerFrom: number
    innerTo: number
}

/** A `[[wikilink]]` at any nesting level. */
export interface WikilinkSpan extends Span {
    /** The name between the outer brackets, inner brackets kept: `[[Garden]] Tools`. */
    concept: string
    /** Whether no other link holds it, as `[[Garden]]` in `[[[[Garden]] Tools]]` is held. */
    topLevel: boolean
}

/** What one read of a text finds outside its code. */
export interface InlineMarks {
    highlights: HighlightSpan[]
    wikilinks: WikilinkSpan[]
}

/** CommonMark's ASCII punctuation, the characters a backslash escapes. */
const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/

/**
 * CommonMark's punctuation class as the editor's highlight parser tests it (`highlight-mark.ts`),
 * which decides whether a `==` beside it can open or close a highlight.
 */
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\xA1‐-‧]/

/** A fence line: indentation, a run of three or more backticks, and an info string with no backtick. */
const FENCE_LINE = /^(\s*)(`{3,})([^`]*)$/

/**
 * Which of `lines` belong to a complete fenced block, opener and closer included. A closer is a
 * bare run of exactly the opener's length at the opener's column; an opener with none is plain
 * text, as the editor reads it.
 */
export function fencedLineFlags(lines: readonly string[]): boolean[] {
    const flags = lines.map(() => false)
    for (let i = 0; i < lines.length; i++) {
        const open = FENCE_LINE.exec(lines[i])
        if (!open) continue
        const [, indent, run] = open
        for (let j = i + 1; j < lines.length; j++) {
            const close = FENCE_LINE.exec(lines[j])
            if (close && close[1].length === indent.length && close[2] === run && close[3].trim() === '') {
                for (let k = i; k <= j; k++) flags[k] = true
                i = j
                break
            }
        }
    }
    return flags
}

/**
 * The inline-text segments of `text`: each maximal run of lines that are neither blank nor part of
 * a fenced block, as offsets into `text`. Code spans, highlights and links are read inside one
 * segment, never across two.
 */
export function inlineSegments(text: string): Span[] {
    const lines = text.split('\n')
    const fenced = fencedLineFlags(lines)
    const segments: Span[] = []
    let offset = 0
    let open: Span | null = null
    lines.forEach((line, i) => {
        const inline = !fenced[i] && line.trim() !== ''
        if (inline) {
            if (open) open.to = offset + line.length
            else segments.push((open = { from: offset, to: offset + line.length }))
        } else {
            open = null
        }
        offset += line.length + 1
    })
    return segments
}

/**
 * The code spans of `segment` (one segment's text), as offsets into it: a run of backticks to the
 * next run of exactly as many. A backslash before a backtick outside code keeps it from opening one,
 * and a run with no partner is plain backticks.
 */
export function codeSpans(segment: string): Span[] {
    const spans: Span[] = []
    let i = 0
    while (i < segment.length) {
        const ch = segment[i]
        if (ch === '\\' && i + 1 < segment.length && ESCAPABLE.test(segment[i + 1])) {
            i += 2
            continue
        }
        if (ch !== '`') {
            i++
            continue
        }
        const runEnd = endOfRun(segment, i, '`')
        const close = closingRun(segment, runEnd, runEnd - i)
        if (close !== -1) spans.push({ from: i, to: close })
        i = close === -1 ? runEnd : close
    }
    return spans
}

/** The end of the first run of exactly `length` backticks at or after `from`, or -1 when there is none. */
function closingRun(segment: string, from: number, length: number): number {
    for (let k = segment.indexOf('`', from); k !== -1; k = segment.indexOf('`', k)) {
        const end = endOfRun(segment, k, '`')
        if (end - k === length) return end
        k = end
    }
    return -1
}

/** The offset just past the run of `ch` that starts at `from`. */
function endOfRun(text: string, from: number, ch: string): number {
    let end = from
    while (text[end] === ch) end++
    return end
}

/** Whether the half-open range `[from, to)` overlaps any of `spans`. */
function overlaps(spans: readonly Span[], from: number, to: number): boolean {
    return spans.some((span) => from < span.to && to > span.from)
}

/** One `==` that may open or close a highlight. */
interface Delimiter {
    at: number
    canOpen: boolean
    canClose: boolean
}

/**
 * The highlights of one segment, outermost only, in order. A `==` counts only as a run of exactly
 * two (`===` is text), outside code and not escaped. Pairing is CommonMark's for a two-character
 * delimiter: a closer takes the nearest opener before it.
 */
function segmentHighlights(segment: string, code: readonly Span[]): HighlightSpan[] {
    const pairs: HighlightSpan[] = []
    const openers: Delimiter[] = []
    for (const delimiter of delimitersOf(segment, code)) {
        const opener = delimiter.canClose ? openers.pop() : undefined
        if (opener) pairs.push({ from: opener.at, to: delimiter.at + 2, innerFrom: opener.at + 2, innerTo: delimiter.at })
        else if (delimiter.canOpen) openers.push(delimiter)
    }
    // A highlight inside another (`==a ==b== c==`) is part of the outer one's text.
    return pairs.filter((pair) => !pairs.some((other) => other !== pair && other.from <= pair.from && pair.to <= other.to)).sort((a, b) => a.from - b.from)
}

/** Every `==` of a segment that is a run of exactly two, outside code and not escaped, in order. */
function delimitersOf(segment: string, code: readonly Span[]): Delimiter[] {
    const delimiters: Delimiter[] = []
    let i = 0
    while (i < segment.length) {
        const inCode = code.find((span) => i >= span.from && i < span.to)
        if (inCode) {
            i = inCode.to
        } else if (segment[i] === '\\' && ESCAPABLE.test(segment[i + 1] ?? '')) {
            i += 2
        } else if (segment[i] === '=') {
            const end = endOfRun(segment, i, '=')
            if (end - i === 2) delimiters.push(flanking(segment, i))
            i = end
        } else {
            i++
        }
    }
    return delimiters
}

/** Whether the `==` at `at` can open or close a highlight, by what sits either side of it. */
function flanking(segment: string, at: number): Delimiter {
    const before = segment.slice(at - 1, at)
    const after = segment.slice(at + 2, at + 3)
    const spaceBefore = before === '' || /\s/.test(before)
    const spaceAfter = after === '' || /\s/.test(after)
    const punctBefore = PUNCTUATION.test(before)
    const punctAfter = PUNCTUATION.test(after)
    return {
        at,
        canOpen: !spaceAfter && (!punctAfter || spaceBefore || punctBefore),
        canClose: !spaceBefore && (!punctBefore || spaceAfter || punctAfter),
    }
}

/** The wikilinks of one segment outside its code, every nesting level, in order. */
function segmentWikilinks(segment: string, code: readonly Span[]): WikilinkSpan[] {
    const found: Span[] = []
    const opens: number[] = []
    let i = 0
    while (i < segment.length) {
        if (segment[i] === '[' && segment[i + 1] === '[') {
            opens.push(i)
            i += 2
            continue
        }
        if (segment[i] === ']' && segment[i + 1] === ']') {
            const start = opens.pop()
            if (start !== undefined) found.push({ from: start, to: i + 2 })
            i += 2
            continue
        }
        i++
    }
    const links = found.filter((link) => !overlaps(code, link.from, link.to))
    return links
        .map((link) => ({
            ...link,
            concept: segment.slice(link.from + 2, link.to - 2),
            topLevel: !links.some((other) => other !== link && other.from <= link.from && link.to <= other.to),
        }))
        .sort((a, b) => a.from - b.from || b.to - a.to)
}

/** The highlights and wikilinks of `text` outside its code, as offsets into `text`. */
export function inlineMarks(text: string): InlineMarks {
    const highlights: HighlightSpan[] = []
    const wikilinks: WikilinkSpan[] = []
    for (const segment of inlineSegments(text)) {
        const source = text.slice(segment.from, segment.to)
        const code = codeSpans(source)
        const by = segment.from
        for (const h of segmentHighlights(source, code)) {
            highlights.push({ from: h.from + by, to: h.to + by, innerFrom: h.innerFrom + by, innerTo: h.innerTo + by })
        }
        for (const link of segmentWikilinks(source, code)) wikilinks.push({ ...link, from: link.from + by, to: link.to + by })
    }
    return { highlights, wikilinks }
}

/** Characters a marker's removal may leave a space in front of: `Ripe? [[Flashcard]]` reads `Ripe?`. */
const CLOSING_PUNCTUATION = /^[.,;:!?)\]}]/

/**
 * `text` without the top-level wikilinks `isMarker` accepts, each taken with the space beside it so
 * the text keeps single spaces and no space at either end of a line: `[[Flashcard]] Why?`,
 * `Why [[Flashcard]] now?` and `Why? [[Flashcard]]` read `Why?`, `Why now?` and `Why?`. A link inside
 * code is text and stays. A scoped link that holds the marker (`[[[[Flashcard]] Tips]]`) names
 * another concept and stays whole.
 */
export function removeMarkers(text: string, isMarker: (concept: string) => boolean): string {
    const markers = inlineMarks(text).wikilinks.filter((link) => link.topLevel && isMarker(link.concept))
    let out = text
    // From the last, so the offsets of those before it still hold.
    for (const marker of markers.reverse()) out = cut(out, marker.from, marker.to)
    return out
}

/** `text` without `[from, to)`, joined so no double space or space at a line's end or start is left. */
function cut(text: string, from: number, to: number): string {
    const lineStart = text.lastIndexOf('\n', from - 1) + 1
    const lineEndAt = text.indexOf('\n', to)
    const lineEnd = lineEndAt === -1 ? text.length : lineEndAt
    const left = text.slice(lineStart, from)
    const right = text.slice(to, lineEnd)
    const leftBare = left.replace(/[ \t]+$/, '')
    const rightBare = right.replace(/^[ \t]+/, '')
    let joined: string
    if (rightBare === '') {
        // At the end of the line: no space is left behind it, and a line that held only the marker is empty.
        joined = leftBare
    } else if (leftBare === '') {
        // At the start of the line's words: its indentation stays, the space after the marker goes.
        joined = left + rightBare
    } else if (left !== leftBare && right === rightBare && CLOSING_PUNCTUATION.test(rightBare)) {
        // `Ripe [[Flashcard]]?` reads `Ripe?`.
        joined = leftBare + rightBare
    } else if (left !== leftBare || right !== rightBare) {
        // A space on either side: one space between the words left and right.
        joined = `${leftBare} ${rightBare}`
    } else {
        joined = leftBare + rightBare
    }
    return text.slice(0, lineStart) + joined + text.slice(lineEnd)
}

/**
 * The words of a piece of markdown, for telling one text from another however it is formatted: link
 * and picture syntax reduced to their text and target, wikilink brackets, emphasis, strikethrough,
 * highlight and code marks taken off, whitespace collapsed to single spaces, Unicode NFC, lower-case.
 * `**Water** the ==beans==` and `water the beans` have the same words.
 */
export function normaliseWords(markdown: string): string {
    return markdown
        // A written id a Mind Map gives a bullet (` ^k3j9a`, ADR 0238) is no part of its words.
        .replace(/ \^[a-z0-9]{5}[ \t]*$/m, '')
        .normalize('NFC')
        .replace(/!?\[([^\]\n]*)\]\(([^)\n]*)\)/g, '$1 $2')
        .replace(/\[\[|\]\]/g, '')
        .replace(/={2,}|~{2,}|[*_`]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
}

/**
 * Whether `needle` (words) appears in `haystack` (words) as whole words: `bean` is not in `beans`.
 * An empty needle appears everywhere.
 */
export function containsWords(haystack: string, needle: string): boolean {
    if (needle === '') return true
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + 1)) {
        const before = haystack.slice(at - 1, at)
        const after = haystack.slice(at + needle.length, at + needle.length + 1)
        if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true
    }
    return false
}
