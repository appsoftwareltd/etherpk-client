/**
 * A condition an extension in frames declares as text (ADR 0236), in place of a function the Client
 * would have to call and be answered by at once: when a menu row shows, what a row says.
 *
 * The Client reads the text once, as the row is added, and answers it from **facts**: what the Client
 * knows of the thing the menu was raised on (`kind`, `task`), and the keys the extension set itself
 * (`<extension id>.<name>`). Nothing of the extension runs when a menu opens.
 *
 * ```
 * kind == 'wikilink' && !garden.hidden
 * (task || kind == 'document-tab') && garden.beds != 0
 * ```
 *
 * - A name is a fact: letters, digits, `_` and `-`, with `.` between its parts. A fact nobody set is
 *   missing, which is not true and equals nothing.
 * - `'text'` or `"text"`, a number, `true` and `false` are themselves.
 * - `==` and `!=` compare two of those, as they are: text with text, a number with a number.
 * - `!`, `&&`, `||` and brackets are as in JavaScript. A name by itself is true when its fact is
 *   `true`, a number other than zero, or text that is not empty.
 */

/**
 * What a fact can be.
 *
 * @public
 */
export type Fact = string | number | boolean | undefined

/**
 * Facts by name, as a declared condition reads them.
 *
 * @public
 */
export type Facts = Readonly<Record<string, Fact>>

/**
 * The longest a declared condition or declared words may be.
 *
 * @public
 */
export const CONDITION_MAX = 500

type Node =
    | { type: 'value'; value: Fact }
    | { type: 'fact'; name: string }
    | { type: 'not'; of: Node }
    | { type: 'and' | 'or' | 'equal' | 'unequal'; left: Node; right: Node }

type Token = { type: 'name' | 'text' | 'number'; value: string } | { type: 'op'; value: '(' | ')' | '!' | '&&' | '||' | '==' | '!=' }

const NAME = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*/
const NUMBER = /^-?\d+(?:\.\d+)?/
const OPERATORS = ['&&', '||', '==', '!=', '(', ')', '!'] as const

function tokens(text: string): Token[] {
    const found: Token[] = []
    let rest = text
    const at = () => text.length - rest.length + 1
    while ((rest = rest.trimStart()) !== '') {
        const operator = OPERATORS.find((candidate) => rest.startsWith(candidate))
        if (operator) {
            found.push({ type: 'op', value: operator })
            rest = rest.slice(operator.length)
            continue
        }
        const quote = rest[0]
        if (quote === "'" || quote === '"') {
            const end = rest.indexOf(quote, 1)
            if (end === -1) throw new Error(`the text that starts at character ${at()} is not closed`)
            found.push({ type: 'text', value: rest.slice(1, end) })
            rest = rest.slice(end + 1)
            continue
        }
        const number = NUMBER.exec(rest)
        if (number) {
            found.push({ type: 'number', value: number[0] })
            rest = rest.slice(number[0].length)
            continue
        }
        const name = NAME.exec(rest)
        if (!name) throw new Error(`"${rest[0]}" at character ${at()} is not part of a condition`)
        found.push({ type: 'name', value: name[0] })
        rest = rest.slice(name[0].length)
    }
    return found
}

function parse(text: string): Node {
    const list = tokens(text)
    let position = 0
    const peek = () => list[position]
    const isOp = (value: string) => peek()?.type === 'op' && peek().value === value
    const operand = (): Node => {
        const token = list[position++]
        if (!token) throw new Error('it ends where a name or a value should be')
        if (token.type === 'op') {
            if (token.value === '(') {
                const inner = or()
                if (!isOp(')')) throw new Error('a bracket is not closed')
                position++
                return inner
            }
            if (token.value === '!') return { type: 'not', of: operand() }
            throw new Error(`"${token.value}" is where a name or a value should be`)
        }
        if (token.type === 'text') return { type: 'value', value: token.value }
        if (token.type === 'number') return { type: 'value', value: Number(token.value) }
        if (token.value === 'true' || token.value === 'false') return { type: 'value', value: token.value === 'true' }
        return { type: 'fact', name: token.value }
    }
    const comparison = (): Node => {
        const left = operand()
        if (isOp('==') || isOp('!=')) {
            const type = list[position++].value === '==' ? 'equal' : 'unequal'
            return { type, left, right: operand() }
        }
        return left
    }
    const and = (): Node => {
        let left = comparison()
        while (isOp('&&')) {
            position++
            left = { type: 'and', left, right: comparison() }
        }
        return left
    }
    function or(): Node {
        let left = and()
        while (isOp('||')) {
            position++
            left = { type: 'or', left, right: and() }
        }
        return left
    }
    const whole = or()
    if (position < list.length) throw new Error(`"${list[position].value}" is where "&&", "||" or the end should be`)
    return whole
}

const truthy = (value: Fact): boolean => value === true || (typeof value === 'number' && value !== 0 && !Number.isNaN(value)) || (typeof value === 'string' && value !== '')

function valueOf(node: Node, facts: Facts): Fact {
    switch (node.type) {
        case 'value':
            return node.value
        case 'fact':
            return Object.hasOwn(facts, node.name) ? facts[node.name] : undefined
        case 'not':
            return !truthy(valueOf(node.of, facts))
        case 'and':
            return truthy(valueOf(node.left, facts)) && truthy(valueOf(node.right, facts))
        case 'or':
            return truthy(valueOf(node.left, facts)) || truthy(valueOf(node.right, facts))
        case 'equal':
            return valueOf(node.left, facts) === valueOf(node.right, facts)
        case 'unequal':
            return valueOf(node.left, facts) !== valueOf(node.right, facts)
    }
}

/**
 * Read a declared condition, once, as the Client does. Throws with why when the text is not one, so
 * the extension is told as it adds the row, and never when a menu opens. An extension's own tests
 * use it to answer a condition from facts.
 *
 * @public
 */
export function declaredCondition(text: string): (facts: Facts) => boolean {
    if (typeof text !== 'string') throw new Error('A declared condition is text.')
    if (text.length > CONDITION_MAX) throw new Error(`A declared condition is at most ${CONDITION_MAX} characters.`)
    if (text.trim() === '') throw new Error('A declared condition is empty.')
    let node: Node
    try {
        node = parse(text)
    } catch (error) {
        throw new Error(`The condition "${text}" cannot be read: ${(error as Error).message}.`, { cause: error })
    }
    return (facts) => truthy(valueOf(node, facts))
}

/**
 * Read words with facts in them, once, as the Client does. A fact's name in braces is replaced by
 * the fact as text, or by nothing when the fact is missing. A brace that opens no name stays as it is.
 *
 * @public
 */
export function declaredText(text: string): (facts: Facts) => string {
    if (typeof text !== 'string') throw new Error('Declared words are text.')
    if (text.length > CONDITION_MAX) throw new Error(`Declared words are at most ${CONDITION_MAX} characters.`)
    const parts = text.split(/\{([A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)*)\}/)
    if (parts.length === 1) return () => text
    return (facts) => parts.map((part, n) => (n % 2 === 0 ? part : Object.hasOwn(facts, part) && facts[part] !== undefined ? String(facts[part]) : '')).join('')
}
