/**
 * markdown-it inline rule for `[[wikilinks]]`, the publish counterpart of the editor's
 * decoration: one `<a>` per segment (chained sibling anchors, `DESIGN.md` → Publishing), built
 * from the same `parseWikilinks` + `wikilinkSegments` model, so a scoped concept renders the same
 * way here, in a heading and in a menu. Running as an inline rule rather than a pre-pass means
 * code is suppressed by markdown-it itself: a fence never reaches the inline parser and a code
 * span is consumed whole before this rule sees its `[[`.
 */

import type { MarkdownIt, StateCore, StateInline, Token } from 'markdown-it'

import { wikilinkSegments } from '../../wikilink/model'
import { parseWikilinks } from '../../wikilink/parser'
import type { ResolvedTarget } from '../../wikilink/resolver'

export type WikilinkResolve = (concept: string) => ResolvedTarget

/** Offset of the last `]` of the `]]` that closes the `[[` at `pos`, at the same depth, or -1. */
function outermostClose(src: string, pos: number, max: number): number {
    let depth = 0
    let i = pos
    while (i < max) {
        if (src.startsWith('[[', i)) {
            depth++
            i += 2
        } else if (src.startsWith(']]', i)) {
            depth--
            if (depth === 0) return i + 1
            i += 2
        } else if (src[i] === '\n') {
            return -1 // a wikilink never spans lines
        } else {
            i++
        }
    }
    return -1
}

function stripBrackets(text: string): string {
    return text.replace(/^\[+/, '').replace(/\]+$/, '')
}

/** `asText` writes each link as its words alone, for a print, where no link into the graph leads anywhere. */
export function wikilinkRule(md: MarkdownIt, resolve: WikilinkResolve, asText = false): void {
    md.inline.ruler.before('link', 'etherpk_wikilink', (state: StateInline, silent: boolean): boolean => {
        const { src, pos, posMax } = state
        if (pos + 4 >= posMax || !src.startsWith('[[', pos)) return false
        const close = outermostClose(src, pos, posMax)
        if (close === -1) return false
        const run = src.slice(pos, close + 1)
        const segments = wikilinkSegments(parseWikilinks(run))
        if (segments.length === 0) return false
        if (silent) {
            // Skipped over, not written: markdown-it looks ahead this way, and refuses a rule that stays put.
            state.pos = close + 1
            return true
        }
        if (asText) pushWords(state, run, segments)
        else pushAnchors(state, run, segments, resolve)
        state.pos = close + 1
        return true
    })
    if (!asText) md.core.ruler.push('etherpk_wikilink_whole', keepLinksWhole)
}

type Segments = ReturnType<typeof wikilinkSegments>

/** Each segment's words, for a print. */
function pushWords(state: StateInline, run: string, segments: Segments): void {
    for (const seg of segments) {
        const display = stripBrackets(run.slice(seg.start, seg.end))
        if (display.length > 0) state.push('text', '', 0).content = display
    }
}

/** An anchor for each segment, all in one box that keeps the link whole on a row ({@link keepLinksWhole}). */
function pushAnchors(state: StateInline, run: string, segments: Segments, resolve: WikilinkResolve): void {
    state.push(WHOLE_OPEN, 'span', 1).attrs = [['class', 'wikilink-whole']]
    for (const seg of segments) {
        const display = stripBrackets(run.slice(seg.start, seg.end))
        if (display.length === 0) continue
        const target = resolve(seg.wikilink.concept)
        const open = state.push('link_open', 'a', 1)
        open.attrs = [
            ['href', target.href],
            ['class', target.missing ? 'wikilink-missing' : 'wikilink'],
        ]
        open.markup = '[['
        open.info = 'wikilink'
        state.push('text', '', 0).content = display
        state.push('link_close', 'a', -1).markup = ']]'
    }
    state.push(WHOLE_CLOSE, 'span', -1)
}

/** The box around a link's anchors: a `<span class="wikilink-whole">`, drawn by markdown-it's own token renderer. */
const WHOLE_OPEN = 'wikilink_whole_open'
const WHOLE_CLOSE = 'wikilink_whole_close'

/**
 * Widen each link's box over the text written against it, up to the white space either side, as
 * the editor does (wikilink-whole.ts): a bracket, a quote, a comma or another link. A theme draws
 * the box as an inline-block that keeps the link whole on a row, and a row may break either side
 * of an inline-block, so `(` left outside would end the row above the link. Only text at the box's
 * own level is taken in, so the markup stays nested as it was; a box that comes to touch the next
 * one is joined with it.
 */
function keepLinksWhole(state: StateCore): void {
    for (const block of state.tokens) {
        if (block.type !== 'inline' || !block.children) continue
        const tokens = block.children
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i].type === WHOLE_OPEN) i += takeInBefore(state, tokens, i)
            else if (tokens[i].type === WHOLE_CLOSE) i += takeInAfter(state, tokens, i)
        }
        block.children = joinTouching(tokens)
    }
}

/** Move the word of the text before the box at `open` into the box; how far the box moved along. */
function takeInBefore(state: StateCore, tokens: Token[], open: number): number {
    const before = tokens[open - 1]
    const word = before?.type === 'text' ? (/\S+$/.exec(before.content)?.[0] ?? '') : ''
    if (word === '') return 0
    before.content = before.content.slice(0, -word.length)
    tokens.splice(open + 1, 0, textToken(state, word))
    if (before.content !== '') return 0
    tokens.splice(open - 1, 1)
    return -1
}

/** Move the word of the text after the box at `close` into the box; how far the box moved along. */
function takeInAfter(state: StateCore, tokens: Token[], close: number): number {
    const after = tokens[close + 1]
    const word = after?.type === 'text' ? (/^\S+/.exec(after.content)?.[0] ?? '') : ''
    if (word === '') return 0
    after.content = after.content.slice(word.length)
    tokens.splice(close, 0, textToken(state, word))
    if (after.content === '') tokens.splice(close + 2, 1)
    return 1
}

/** The tokens with two boxes that now touch made one. */
function joinTouching(tokens: Token[]): Token[] {
    return tokens.filter((token, i) => !(token.type === WHOLE_CLOSE && tokens[i + 1]?.type === WHOLE_OPEN) && !(token.type === WHOLE_OPEN && tokens[i - 1]?.type === WHOLE_CLOSE))
}

function textToken(state: StateCore, content: string): Token {
    const token = new state.Token('text', '', 0)
    token.content = content
    return token
}
