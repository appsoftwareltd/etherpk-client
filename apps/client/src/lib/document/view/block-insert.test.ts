import { EditorState } from '@codemirror/state'
import { afterEach, describe, expect, it } from 'vitest'

import { type ProtectionStatus, setActiveProtectionStatus } from '../protection/active-protection'
import { editorAnalysis } from './analysis/editor-analysis'
import { isProtectedDocumentFacet } from './augmentations/protected-document'
import { blockInsertable, blockInsertPlan, placeBlock, planBlockInsert } from './block-insert'

// Where `context.editor.insertBlock` puts a block: where a code block, a table or a map goes, on an
// empty bullet's line beside its dot, and a fence with the caret outside it, in the bullet or line it
// took.

function lineAt(lines: string[], caretLine: number) {
    const from = lines.slice(0, caretLine).reduce((sum, line) => sum + line.length + 1, 0)
    return { from, to: from + lines[caretLine].length, text: lines[caretLine] }
}

function insert(lines: string[], caretLine: number, block: string[]): { text: string; caret: number; blockStart: number } {
    const text = lines.join('\n')
    const plan = planBlockInsert(lineAt(lines, caretLine), block, lines[caretLine + 1] ?? null)
    return { text: text.slice(0, plan.from) + plan.insert + text.slice(plan.to), caret: plan.caret, blockStart: plan.blockStart }
}

/** The document with `|` where the caret waits. */
const withCaret = (result: { text: string; caret: number }) => `${result.text.slice(0, result.caret)}|${result.text.slice(result.caret)}`

const video = ['```video', 'https://youtu.be/abcdefghijk', '```']

describe('insertBlock', () => {
    it("takes an empty prose line's place, the caret waiting on a line added under the fence", () => {
        const result = insert(['Intro', '', 'After'], 1, video)
        expect(withCaret(result)).toBe('Intro\n```video\nhttps://youtu.be/abcdefghijk\n```\n|\nAfter')
        expect(result.blockStart).toBe('Intro\n'.length)
        expect(withCaret(insert([''], 0, video))).toBe('```video\nhttps://youtu.be/abcdefghijk\n```\n|')
    })

    it("opens a fence on an empty bullet's line, its other lines at the bullet's content column, the caret in the bullet under it", () => {
        const result = insert(['- Garden', '- ', '- After'], 1, video)
        expect(withCaret(result)).toBe('- Garden\n- ```video\n  https://youtu.be/abcdefghijk\n  ```\n  |\n- After')
        expect(result.blockStart).toBe('- Garden\n'.length)
    })

    it("keeps the caret in a last child's bullet, never on its parent's next sibling or a block there", () => {
        const result = insert(['- Talk', '  - ', '- Trip', '  - ```map', '    ```'], 1, video)
        expect(withCaret(result)).toBe('- Talk\n  - ```video\n    https://youtu.be/abcdefghijk\n    ```\n    |\n- Trip\n  - ```map\n    ```')
    })

    it("sends the caret to the bullet's own text under the line, adding no line, but never onto a block of the bullet's own", () => {
        expect(withCaret(insert(['- ', '  notes', '- After'], 0, video))).toBe('- ```video\n  https://youtu.be/abcdefghijk\n  ```\n  |notes\n- After')
        expect(withCaret(insert(['- Garden', '  ', '    indented notes'], 1, video))).toBe('- Garden\n  ```video\n  https://youtu.be/abcdefghijk\n  ```\n    |indented notes')
        for (const block of ['  ```js', '  | Day |', '  ![Plan](plan.png)']) {
            expect(withCaret(insert(['- ', block], 0, video))).toBe(`- \`\`\`video\n  https://youtu.be/abcdefghijk\n  \`\`\`\n  |\n${block}`)
        }
        // A child bullet and prose after a prose line are no text of the bullet's own.
        expect(withCaret(insert(['- ', '  - child'], 0, video))).toBe('- ```video\n  https://youtu.be/abcdefghijk\n  ```\n  |\n  - child')
        expect(withCaret(insert(['', 'After'], 0, video))).toBe('```video\nhttps://youtu.be/abcdefghijk\n```\n|\nAfter')
    })

    it("keeps the indentation of an empty line in a bullet, for the fence and the caret's line", () => {
        expect(withCaret(insert(['- Shortlist', '  ', 'After'], 1, ['```map', '```']))).toBe('- Shortlist\n  ```map\n  ```\n  |\nAfter')
    })

    it("never opens a fence on an empty task's line, which goes beneath it as the bullet's own", () => {
        const result = insert(['- [ ] '], 0, video)
        expect(result.text).toBe('- [ ] \n  ```video\n  https://youtu.be/abcdefghijk\n  ```')
    })

    it('goes beneath a line with text, at its content column, the caret staying on the line', () => {
        const result = insert(['- Kitchen ideas', '- After'], 0, video)
        expect(result.text).toBe('- Kitchen ideas\n  ```video\n  https://youtu.be/abcdefghijk\n  ```\n- After')
        expect(result.caret).toBe('- Kitchen ideas'.length)
        expect(result.blockStart).toBe('- Kitchen ideas\n'.length)
    })

    it('gives a blank line inside the block the indentation of the line after it, so the block stays one branch', () => {
        const result = insert(['- Garden', '  - Kitchen', '  - Shed'], 1, ['- Agent Chat', '  - 1. Dig', '', '    Then rake.'])
        expect(result.text).toBe('- Garden\n  - Kitchen\n    - Agent Chat\n      - 1. Dig\n        \n        Then rake.\n  - Shed')
    })

    it('leaves a blank line inside a fence bare, as the fence is opaque to the outline', () => {
        const result = insert(['- Kitchen', '- After'], 0, ['```sh', 'water', '', 'mulch', '```'])
        expect(result.text).toBe('- Kitchen\n  ```sh\n  water\n\n  mulch\n  ```\n- After')
    })

    it('places a block with nothing added for a caret, for an inline panel, which keeps its own', () => {
        const placed = placeBlock(lineAt(['- Garden', '- ', '- After'], 1), video)
        expect(placed.insert).toBe('- ```video\n  https://youtu.be/abcdefghijk\n  ```')
    })

    it('leaves the caret at the end of a block that is not a fence', () => {
        const result = insert(['Intro', ''], 1, ['Garden notes'])
        expect(result.text).toBe('Intro\nGarden notes')
        expect(result.caret).toBe(result.text.length)
    })
})

describe('a block that would break the outline', () => {
    const at = (doc: string, line: number) => {
        const s = EditorState.create({ doc, extensions: [editorAnalysis()] })
        return s.update({ selection: { anchor: s.doc.line(line + 1).to } }).state
    }

    it('is refused when a line of it would end the branch it sits in, or move a later line to another parent', () => {
        // A heading below the block's first line ends every branch, and so does a bare blank line in
        // a fence the editor does not pair.
        expect(blockInsertPlan(at('- Garden\n  - Kitchen\n  - Shed', 1), '- Agent Chat\n  # Heading\n  - Q')).toBeNull()
        expect(blockInsertPlan(at('- Garden\n  - Kitchen\n  - Shed', 1), '- Agent Chat\n  ~~~\n\n  # water\n  ~~~')).toBeNull()
    })

    it('goes in when it keeps the outline around it', () => {
        expect(blockInsertPlan(at('- Garden\n  - Kitchen\n  - Shed', 1), '- Agent Chat\n  - Q')).not.toBeNull()
    })
})

describe('where a block may go', () => {
    const state = (protectedDocument: boolean) =>
        EditorState.create({ doc: 'Intro\n\nAfter', selection: { anchor: 'Intro\n'.length }, extensions: [editorAnalysis(), isProtectedDocumentFacet.of(() => protectedDocument)] })

    it('is an empty line of an ordinary document', () => {
        expect(blockInsertable(state(false))).toBe(true)
    })

    // As a pasted link never becomes a fence there: a Protected Document draws no widget.
    afterEach(() => setActiveProtectionStatus(null))

    it('is nowhere in a Protected Document, unlocked or not', () => {
        expect(blockInsertable(state(true))).toBe(false)
        const unlocked: ProtectionStatus = { reasonAt: () => 'locked', isReadable: () => true, requestUnlock() {}, lockNow() {} }
        setActiveProtectionStatus(unlocked)
        expect(blockInsertable(state(true))).toBe(false)
    })
})
