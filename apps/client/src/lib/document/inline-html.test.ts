import { describe, expect, it } from 'vitest'

import { cleanStyle, inlineHtmlInSource, pairInlineHtml, parseInlineTag, printInlineTag, withoutInlineHtml } from './inline-html'

/** The elements of `text` as `name[inner text]{style}`, for reading at a glance. */
function drawn(text: string): string[] {
    return inlineHtmlInSource(text).map((e) => `${e.name}[${e.close ? text.slice(e.open.to, e.close.from) : ''}]${e.style ? `{${e.style}}` : ''}`)
}

describe('Inline HTML: which elements are drawn (Editor Content Rules → Inline HTML; Logseq)', () => {
    it('draws a styled element written in a line, as Logseq does', () => {
        expect(drawn('- <strong style="color: red; background-color: orange; padding: 5px 8px;">!! check the list !!</strong>')).toEqual([
            'strong[!! check the list !!]{color: red; background-color: orange; padding: 5px 8px}',
        ])
    })

    it('draws each text-level element, nested ones too', () => {
        expect(drawn('a <b>bold <i>both</i></b> and <u>under</u>, <kbd>Ctrl</kbd>, H<sub>2</sub>O')).toEqual(['b[bold <i>both</i>]', 'i[both]', 'u[under]', 'kbd[Ctrl]', 'sub[2]'])
    })

    it('draws a <br> on its own', () => {
        expect(drawn('one<br>two<br/>three')).toEqual(['br[]', 'br[]'])
    })

    it('leaves an unclosed tag, a tag outside the set and a stray closing tag as text', () => {
        expect(drawn('<b>never closed')).toEqual([])
        expect(drawn('<abbr title="x">HTML</abbr>')).toEqual([])
        expect(drawn('a </b> b')).toEqual([])
    })

    it('a closing tag closes the nearest element of its name; one opened inside and not closed stays text', () => {
        expect(drawn('<b>x <i>y</b> z')).toEqual(['b[x <i>y]'])
    })

    it('leaves a tag in inline code or a fence alone', () => {
        expect(drawn('`<b>x</b>`')).toEqual([])
        expect(drawn('```\n<b>x</b>\n```')).toEqual([])
    })

    it('leaves a line that is only HTML as text: an HTML block', () => {
        expect(drawn('<div style="color: red">x</div>')).toEqual([])
        expect(drawn('<span>\n\nx')).toEqual([])
    })

    it('does not pair across a mark it does not hold whole', () => {
        expect(drawn('<span>**x</span>**')).toEqual([])
        expect(drawn('**<span>x</span>**')).toEqual(['span[x]'])
    })

    it('pairs across a soft line break inside one paragraph', () => {
        expect(drawn('<b>a\nb</b>')).toEqual(['b[a\nb]'])
    })
})

describe('Inline HTML: the style kept', () => {
    it('keeps how the text looks', () => {
        expect(cleanStyle('color: #c00; font-weight: 700; border: 1px solid rgb(0, 0, 0); border-radius: 4px')).toBe(
            'color: #c00; font-weight: 700; border: 1px solid rgb(0, 0, 0); border-radius: 4px',
        )
        expect(cleanStyle("font-family: 'Comic Sans MS', sans-serif")).toBe("font-family: 'Comic Sans MS', sans-serif")
    })

    it('drops what would place the text elsewhere, load something, or reach outside the declaration', () => {
        expect(cleanStyle('position: fixed; inset: 0; color: red')).toBe('color: red')
        expect(cleanStyle('background: url(https://example.com/track.png)')).toBe('')
        expect(cleanStyle('background-color: red; display: block')).toBe('background-color: red')
        expect(cleanStyle('margin-left: -400px; padding: 2px')).toBe('padding: 2px')
        expect(cleanStyle('color: red !important')).toBe('')
        expect(cleanStyle('font-family: "a')).toBe('')
        expect(cleanStyle('color: expression(alert(1))')).toBe('')
        expect(cleanStyle('color: r\\65 d')).toBe('')
    })

    it('keeps no length that would reach over the lines around the text', () => {
        expect(cleanStyle('padding: 5px 8px; border-radius: 4px; font-size: 2em')).toBe('padding: 5px 8px; border-radius: 4px; font-size: 2em')
        expect(cleanStyle('padding: 3000px; background: white')).toBe('background: white')
        expect(cleanStyle('font-size: 900px; letter-spacing: 90px; border-width: 2000px')).toBe('')
        expect(cleanStyle('margin: 10vh; padding: calc(1px * 1000)')).toBe('')
        expect(cleanStyle('color: hsl(30 100% 50%); background: #1e90ff')).toBe('color: hsl(30 100% 50%); background: #1e90ff')
    })

    it('reads property names in any case and tidies the spacing', () => {
        expect(cleanStyle('  COLOR :  red  ;;')).toBe('color: red')
    })
})

describe('Inline HTML: tags read and written', () => {
    it('reads the style and drops every other attribute', () => {
        expect(parseInlineTag('<span class="x" onclick="steal()" style="color: red" data-a=1>')).toEqual({ name: 'span', kind: 'open', style: 'color: red' })
        expect(parseInlineTag("<SPAN style='color: blue'>")).toEqual({ name: 'span', kind: 'open', style: 'color: blue' })
        expect(parseInlineTag('</span >')).toEqual({ name: 'span', kind: 'close', style: '' })
        expect(parseInlineTag('<br />')).toEqual({ name: 'br', kind: 'void', style: '' })
    })

    it('reads no tag that is not one, or not one drawn', () => {
        expect(parseInlineTag('<span')).toBeNull()
        expect(parseInlineTag('<script>')).toBeNull()
        expect(parseInlineTag('<span/>')).toBeNull()
        expect(parseInlineTag('</br>')).toBeNull()
    })

    it('writes a tag back as the print and the published page carry it', () => {
        expect(printInlineTag({ name: 'span', kind: 'open', style: "font-family: \"A\", 'B'" })).toBe('<span style="font-family: &quot;A&quot;, \'B\'">')
        expect(printInlineTag({ name: 'b', kind: 'open', style: '' })).toBe('<b>')
        expect(printInlineTag({ name: 'b', kind: 'close', style: '' })).toBe('</b>')
    })

    it('pairs tags given by position', () => {
        const tags = [
            { from: 0, to: 3, source: '<b>' },
            { from: 4, to: 8, source: '</b>' },
        ]
        expect(pairInlineHtml(tags)).toEqual([{ name: 'b', style: '', open: { from: 0, to: 3 }, close: { from: 4, to: 8 } }])
    })
})

describe('Inline HTML: what search reads', () => {
    it('keeps the words between the tags, and leaves out the tags', () => {
        expect(withoutInlineHtml('- <strong style="color: red">check</strong> the list')).toBe('- check the list')
    })

    it('leaves HTML that is shown as text alone', () => {
        expect(withoutInlineHtml('<abbr>HTML</abbr> and `<b>code</b>`')).toBe('<abbr>HTML</abbr> and `<b>code</b>`')
    })

    // Frontmatter is one opaque block to the parser search uses, as it is to the editor's: a tag in
    // the metadata is YAML text, and the body below it is read as usual. Search reads it with no
    // YAML grammar loaded (the Headless Client has none), and these hold either way.
    it('leaves a tag in Frontmatter as written, and takes the tags out of the body below it', () => {
        expect(withoutInlineHtml('---\ntitle: <b>Garden</b>\n---\n- <b>water</b> the beans')).toBe('---\ntitle: <b>Garden</b>\n---\n- water the beans')
        expect(inlineHtmlInSource('---\ntags: [<i>a</i>]\n---\n')).toEqual([])
    })

    it('reads an opener with no closer as the start of the body, not as Frontmatter', () => {
        expect(withoutInlineHtml('---\n- <b>water</b> the beans')).toBe('---\n- water the beans')
    })

    it('reads a --- further down as markdown, not as Frontmatter', () => {
        expect(withoutInlineHtml('- Kitchen\n\n---\n<i>Garden</i> notes\n---\n')).toBe('- Kitchen\n\n---\nGarden notes\n---\n')
    })
})
