import { describe, expect, it } from 'vitest'

import { codeLineCount, codeLineNumber, codeNumberDigits, codeOfBlock, codeOfLine } from './code-lines'

// Editor Content Rules → Fenced Code Blocks → Line numbers.
describe('the number beside a line of code', () => {
    const block = { start: 3, end: 7 } // fences on lines 3 and 7, code on 4, 5 and 6

    it('starts at 1 on the first line of code and counts every line, a blank one included', () => {
        expect([4, 5, 6].map((line) => codeLineNumber(block, line))).toEqual([1, 2, 3])
    })

    it('is absent on a fence line and outside the block', () => {
        expect([2, 3, 7, 8].map((line) => codeLineNumber(block, line))).toEqual([null, null, null, null])
    })

    it('counts the lines between the fences', () => {
        expect(codeLineCount(block)).toBe(3)
        expect(codeLineCount({ start: 0, end: 1 })).toBe(0)
    })
})

describe('the width of the number column', () => {
    const blockOf = (lines: number) => ({ start: 0, end: lines + 1 })

    it('is two digits for a block of up to 99 lines, an empty one included', () => {
        expect([0, 1, 9, 10, 99].map((lines) => codeNumberDigits(blockOf(lines)))).toEqual([2, 2, 2, 2, 2])
    })

    it('grows with the largest number', () => {
        expect([100, 999, 1000].map((lines) => codeNumberDigits(blockOf(lines)))).toEqual([3, 3, 4])
    })
})

// Editor Content Rules → Fenced Code Blocks → Copying code.
describe('the code a copy takes', () => {
    it('is the lines between the fences, with no fence line and no line break at the end', () => {
        const lines = ['```js', 'const beans = 3', '', 'water(beans)', '```']
        expect(codeOfBlock(lines, { start: 0, end: 4, fenceColumn: 0 })).toBe('const beans = 3\n\nwater(beans)')
    })

    it("loses the fence column's indentation and keeps the code's own", () => {
        const lines = ['- item', '  ```py', '  def water():', '      return 1', '  ```']
        expect(codeOfBlock(lines, { start: 1, end: 4, fenceColumn: 2 })).toBe('def water():\n    return 1')
    })

    it('takes a line written short of the fence column from its first character', () => {
        const lines = ['  ```', '', ' x', '  ```']
        expect(codeOfBlock(lines, { start: 0, end: 3, fenceColumn: 2 })).toBe('\nx')
    })

    it('is empty for a block with no code', () => {
        expect(codeOfBlock(['```', '```'], { start: 0, end: 1, fenceColumn: 0 })).toBe('')
    })

    it("copies one line with its own indentation and without the fence column's", () => {
        expect(codeOfLine('      return 1', 2)).toBe('    return 1')
        expect(codeOfLine('\treturn 1', 0)).toBe('\treturn 1')
    })
})
