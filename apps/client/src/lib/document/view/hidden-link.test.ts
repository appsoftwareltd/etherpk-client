import { describe, expect, it } from 'vitest'

import { blockPartNames, blockPartRange } from './block-part-range'
import { hiddenLinkSpans, hiddenLinksToEnd, linksMovedToEnd } from './hidden-link'
import { anchorLine, lineAnchor } from './line-anchor'
import { shownRange } from './shown-range'
import { editorFixture } from './testing/editor-state-fixture'

// A link a Block Editor's field keeps in the document but does not show (`hidden-link.ts`, ADR 0224
// amendment of 2026-12-08): Flashcards' marker in the Flashcard Editor's Question. The spans it hides,
// and the line it writes when the dialog closes, with each hidden link moved to the end.

const isMarker = (concept: string) => ['flashcard', 'fc'].includes(concept.toLowerCase())

/** The words of `line` the spans leave shown. */
function shown(line: string): string {
    const spans = hiddenLinkSpans(line, 2, isMarker)
    let out = ''
    let at = 0
    for (const span of spans) {
        out += line.slice(at, span.from)
        at = span.to
    }
    return out + line.slice(at)
}

describe('the spans a hidden link takes', () => {
    it('take the link with the space before it, so the words either side keep one space', () => {
        expect(shown('- What do beans [[Flashcard]] climb?')).toBe('- What do beans climb?')
        expect(shown('- What do beans climb? [[Flashcard]]')).toBe('- What do beans climb?')
    })

    it('take the space after a link that starts the words', () => {
        expect(shown('- [[Flashcard]] What do beans climb?')).toBe('- What do beans climb?')
    })

    it('take a link alone on the line, and leave the bullet', () => {
        expect(hiddenLinkSpans('- [[Flashcard]]', 2, isMarker)).toEqual([{ from: 2, to: 15 }])
    })

    it('take an alias of the page as written, and leave other links', () => {
        expect(shown('- Which [[Garden]] bed gets the beans? [[fc]]')).toBe('- Which [[Garden]] bed gets the beans?')
    })

    it('leave a link inside code, and a scoped link that holds the concept', () => {
        expect(hiddenLinkSpans('- Is `[[Flashcard]]` code? [[[[Flashcard]] Tips]]', 2, isMarker)).toEqual([])
    })
})

describe('moving hidden links to the end of the line', () => {
    it('moves a link from the middle to the end, with one space before it', () => {
        expect(linksMovedToEnd('- What do beans [[Flashcard]] climb?', 2, isMarker)).toBe('- What do beans climb? [[Flashcard]]')
    })

    it('moves a link from the start of the words', () => {
        expect(linksMovedToEnd('  - [[Flashcard]] What do beans climb?', 4, isMarker)).toBe('  - What do beans climb? [[Flashcard]]')
    })

    it('keeps the name the person wrote', () => {
        expect(linksMovedToEnd('- When do [[fc]] tomatoes go out?', 2, isMarker)).toBe('- When do tomatoes go out? [[fc]]')
    })

    it('puts the link after a link to a PDF page, which Create a Flashcard writes before it', () => {
        expect(linksMovedToEnd('- Which row? [[Flashcard]] [Guide p.3](../assets/guide.pdf#page=3)', 2, isMarker)).toBe('- Which row? [Guide p.3](../assets/guide.pdf#page=3) [[Flashcard]]')
    })

    it('leaves a line whose links are already at the end, spaces after them included', () => {
        expect(linksMovedToEnd('- What do beans climb? [[Flashcard]]', 2, isMarker)).toBeNull()
        expect(linksMovedToEnd('- What do beans climb? [[Flashcard]]  ', 2, isMarker)).toBeNull()
        expect(linksMovedToEnd('- What do beans climb?[[Flashcard]]', 2, isMarker)).toBeNull()
    })

    it('leaves a line with no hidden link, or nothing but the link', () => {
        expect(linksMovedToEnd('- What do beans climb?', 2, isMarker)).toBeNull()
        expect(linksMovedToEnd('- [[Flashcard]]', 2, isMarker)).toBeNull()
    })

    it('takes away the spaces an emptied question left before the link', () => {
        expect(linksMovedToEnd('-  [[Flashcard]]', 2, isMarker)).toBe('- [[Flashcard]]')
    })

    it('moves two links to the end in the order they were written', () => {
        expect(linksMovedToEnd('- [[fc]] Why do [[Flashcard]] beans climb?', 2, isMarker)).toBe('- Why do beans climb? [[fc]] [[Flashcard]]')
    })
})

describe('the change a closing field writes', () => {
    /** An editor showing the Question of the Flashcard on line 2, its marker hidden. */
    function question(text: string) {
        const editor = editorFixture(text.replace('\n', '|\n'), { extensions: [lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own, isMarker))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        return editor
    }

    it('moves the marker to the end of the Block\'s first line, and changes nothing else', () => {
        const editor = question('- Kitchen\n  - What do [[Flashcard]] beans climb?\n    and why?\n    - poles')
        const spec = hiddenLinksToEnd(editor.state, isMarker)!
        editor.dispatch(editor.state.update(spec))
        expect(editor.text()).toBe('- Kitchen\n  - What do beans climb? [[Flashcard]]\n    and why?\n    - poles')
    })

    it('is nothing when the marker ends the line already', () => {
        expect(hiddenLinksToEnd(question('- Kitchen\n  - What do beans climb? [[Flashcard]]\n    - poles').state, isMarker)).toBeNull()
    })
})
