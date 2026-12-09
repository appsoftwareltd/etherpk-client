/**
 * The `info` of an `html_inline` token a rule of the publisher wrote (inline maths, a task's box),
 * as against one the document's own text holds. A print writes the document's HTML as text unless it
 * is [[Inline HTML]] (inline-html-rule.ts), and must never do that to the publisher's own markup.
 */
export const OWN_MARKUP = 'etherpk-own-markup'
