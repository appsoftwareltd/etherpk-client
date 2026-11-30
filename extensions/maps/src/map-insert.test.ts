import { describe, expect, it } from 'vitest'

import { planMapInsert } from './map-insert'

// Where `/map` puts a new, empty Map Block (ADR 0118): where a code block would go, on an empty
// bullet's line beside its dot, and the caret outside it, where the map stays drawn and its search
// box can take the keyboard: in the bullet or line the map took, on a line added under it, as any
// block put in by `insertBlock` leaves it (block-insert.ts).

function insert(lines: string[], caretLine: number): { text: string; caret: number } {
    const text = lines.join('\n')
    const from = lines.slice(0, caretLine).reduce((sum, line) => sum + line.length + 1, 0)
    const plan = planMapInsert({ from, to: from + lines[caretLine].length, text: lines[caretLine] }, lines[caretLine + 1] ?? null)
    return { text: text.slice(0, plan.from) + plan.insert + text.slice(plan.to), caret: plan.caret }
}

/** The document with `|` where the caret waits. */
const withCaret = (lines: string[], caretLine: number) => {
    const { text, caret } = insert(lines, caretLine)
    return `${text.slice(0, caret)}|${text.slice(caret)}`
}

describe('/map', () => {
    it("takes an empty prose line's place, the caret on a line added under it", () => {
        expect(withCaret(['Intro', '', 'After'], 1)).toBe('Intro\n```map\n```\n|\nAfter')
        expect(withCaret(['Intro', ''], 1)).toBe('Intro\n```map\n```\n|')
        expect(withCaret([''], 0)).toBe('```map\n```\n|')
    })

    it('goes beneath a line of prose, which keeps the caret', () => {
        expect(withCaret(['Places near [[Campsites]]', 'After'], 0)).toBe('Places near [[Campsites]]|\n```map\n```\nAfter')
    })

    it("goes beneath a bullet at its content column, as the bullet's own lines, adding nothing after it", () => {
        expect(withCaret(['- Shortlist', '  - Pebble Cove', 'After'], 1)).toBe('- Shortlist\n  - Pebble Cove|\n    ```map\n    ```\nAfter')
        expect(insert(['- Shortlist', '  - Pebble Cove'], 1).text).toBe('- Shortlist\n  - Pebble Cove\n    ```map\n    ```')
    })

    it("opens on an empty bullet's line, beside its dot, the caret in the bullet under the map", () => {
        expect(withCaret(['- Garden', '- ', '- After'], 1)).toBe('- Garden\n- ```map\n  ```\n  |\n- After')
    })

    it("keeps the caret in a last child's bullet, never on its parent's next sibling or a map in it", () => {
        expect(withCaret(['- Garden', '  - ', '- Trip', '  - ```map', '    ```'], 1)).toBe('- Garden\n  - ```map\n    ```\n    |\n- Trip\n  - ```map\n    ```')
    })

    it("sends the caret to the bullet's own text under the line, adding no line, but never onto a block of the bullet's own", () => {
        expect(withCaret(['- ', '  notes', '- After'], 0)).toBe('- ```map\n  ```\n  |notes\n- After')
        expect(withCaret(['- ', '  ```js', '  x', '  ```'], 0)).toBe('- ```map\n  ```\n  |\n  ```js\n  x\n  ```')
    })

    it('goes beneath an empty task rather than on its line, where a fence never opens', () => {
        expect(insert(['- [ ] ', 'After'], 0).text).toBe('- [ ] \n  ```map\n  ```\nAfter')
    })

    it("keeps an empty line's indentation, for the map and the caret's line", () => {
        expect(withCaret(['- Shortlist', '  ', 'After'], 1)).toBe('- Shortlist\n  ```map\n  ```\n  |\nAfter')
    })

    it('keeps the caret between a new map and a block below it, on neither', () => {
        for (const below of [['```map', '```'], ['```mermaid', 'graph TD', '```'], ['| Day | Place |', '| --- | --- |', '| 1 | Harbour |'], ['![Plan](plan.png)']]) {
            expect(withCaret(['Intro', '', ...below], 1)).toBe(['Intro', '```map', '```', '|', ...below].join('\n'))
        }
    })

    it('adds no line between a map put beneath a line and a map below that line', () => {
        expect(insert(['Intro', '```map', '```'], 0).text).toBe('Intro\n```map\n```\n```map\n```')
        expect(insert(['- Shortlist', '  ```map', '  ```'], 0).text).toBe('- Shortlist\n  ```map\n  ```\n  ```map\n  ```')
    })
})
