import { describe, expect, it } from 'vitest'

import { createDocumentRenderer, excerptOf } from './render'

const resolve = (concept: string) => {
    const known: Record<string, string> = { physics: 'physics.html', 'quantum mechanics': 'quantum-mechanics.html', '[[physics]] waves': 'physics-waves.html' }
    const href = known[concept.toLowerCase()]
    return href ? { href, missing: false } : { href: '404.html', missing: true }
}

function renderer(extra: Partial<Parameters<typeof createDocumentRenderer>[0]> = {}) {
    return createDocumentRenderer({
        resolve,
        assetHref: (name) => `assets/${encodeURIComponent(name)}`,
        ...extra,
    })
}

describe('createDocumentRenderer', () => {
    it('renders outliner bullets as nested lists', () => {
        const { html } = renderer().render('- parent\n  - child\n    - grandchild\n- sibling\n')
        expect(html.replace(/\n/g, '')).toBe('<ul><li>parent<ul><li>child<ul><li>grandchild</li></ul></li></ul></li><li>sibling</li></ul>')
    })

    it('ends a bullet at a line short of its content column, which the editor reads as prose, where CommonMark would continue it', () => {
        const html = (body: string) => renderer().render(body).html.replace(/\n/g, '')
        // A margin line under a bullet is a paragraph of its own, not the bullet's lazy continuation.
        expect(html('- a\nb\n')).toBe('<ul><li>a</li></ul><p>b</p>')
        expect(html('- [ ] task\nprose\n')).toBe('<ul><li class="task"><input type="checkbox" disabled> task</li></ul><p>prose</p>')
        // One space short of the column is prose too, and it splits the list around it.
        expect(html('- a\n b\n- c\n')).toBe('<ul><li>a</li></ul><p>b</p><ul><li>c</li></ul>')
        // At a parent's content column after its child, the line continues the parent, not the child.
        expect(html('- a\n  - b\n  c\n')).toBe('<ul><li>a<ul><li>b</li></ul>c</li></ul>')
        // A quote inside a bullet ends at the margin line the same way.
        expect(html('- > q\nb\n')).toBe('<ul><li><blockquote><p>q</p></blockquote></li></ul><p>b</p>')
    })

    it("measures a bullet's content column as the editor does, two columns past the dash, whatever follows it", () => {
        const { render } = renderer()
        // The editor's Shift+Enter under a bullet typed with two spaces, or a tab, after the dash.
        expect(render('-  a\n  b\n').html).toBe('<ul>\n<li>a\nb</li>\n</ul>\n')
        expect(render('-\ta\n  b\n').html).toBe('<ul>\n<li>a\nb</li>\n</ul>\n')
        expect(render('-  [ ] task\n  more\n').html).toContain('task\nmore</li>')
        // Never an indented code block out of a line the editor keeps in the bullet.
        expect(render('-    a\n    b\n').html).toBe('<ul>\n<li>a\nb</li>\n</ul>\n')
    })

    it("leaves CommonMark's reading where the editor reads no outline: numbered and * items, and lists in a quote", () => {
        const html = (body: string) => renderer().render(body).html.replace(/\n/g, ' ').trim()
        expect(html('1. a\nb\n')).toBe('<ol> <li>a b</li> </ol>')
        expect(html('* a\nb\n')).toBe('<ul> <li>a b</li> </ul>')
        expect(html('> - a\n> b\n')).toBe('<blockquote> <ul> <li>a b</li> </ul> </blockquote>')
        expect(html('- > - a\n  > b\n')).toBe('<ul> <li> <blockquote> <ul> <li>a b</li> </ul> </blockquote> </li> </ul>')
    })

    it('leaves a line indented with anything but spaces to CommonMark, as the indentation checks own it', () => {
        // A no-break space is indentation to the editor, and text to CommonMark.
        expect(renderer().render('- a\n\u{a0}\u{a0}b\n').html).toBe('<ul>\n<li>a\n\u{a0}\u{a0}b</li>\n</ul>\n')
    })

    it('starts a block at that line, which is never a setext heading, as the editor draws it', () => {
        // The editor's parser still reads the line as the bullet's lazy continuation, which cannot
        // take an underline: a `---` under it is a rule and a `===` is text.
        expect(renderer().render('- a\nb\n---\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p>b</p>\n<hr>\n')
        expect(renderer().render('- a\nb\n===\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p>b\n===</p>\n')
        // A table there is a table, as the editor draws it.
        expect(renderer().render('- a\nb | c\n--|--\n').html).toMatch(/^<ul>\n<li>a<\/li>\n<\/ul>\n<div class="table-scroll"[^>]*>\n<table>/)
        // After a blank line the text above an underline is a heading, in both.
        expect(renderer().render('- a\n\nb\n---\n').html).toMatch(/<h2[^>]*>b<\/h2>/)
        // Nor a link reference definition, which would hide a line the editor shows as text.
        expect(renderer().render('- a\n[x]: /url\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p>[x]: /url</p>\n')
        // An underline indented to the bullet's text is a rule after the line. The editor's parser
        // takes it as the underline of the bullet's own text, lazy line included, and styles both
        // as a heading: one of the places the two still differ.
        expect(renderer().render('- a\nb\n  ---\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p>b</p>\n<hr>\n')
    })

    it('starts a paragraph at that line where a block there would swallow what the editor shows after it', () => {
        const { render } = renderer()
        // A lone tag would start an HTML block running to the next blank line, the next bullet and its link included.
        const html = render('- a\n<img src="x">\n- b [[Physics]]\n').html
        expect(html).toBe('<ul>\n<li>a</li>\n</ul>\n<p><img src="x"></p>\n<ul>\n<li>b <span class="wikilink-whole"><a href="physics.html" class="wikilink">Physics</a></span></li>\n</ul>\n')
        expect(render('- a\n</span>\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p></span></p>\n')
        // Four columns past the margin would be an indented code block.
        expect(render('   - a\n    p\n').html).toBe('<ul>\n<li>a</li>\n</ul>\n<p>p</p>\n')
        // A link definition's address on the next line is that line, not part of a hidden definition.
        expect(render('- [ref]:\n/url\n').html).toBe('<ul>\n<li>[ref]:</li>\n</ul>\n<p>/url</p>\n')
    })

    it('ends the paragraph a margin line starts at an empty bullet, as the editor reads one there', () => {
        const html = renderer().render('- a\nb\n- \n  - c\n').html.replace(/\n/g, '')
        expect(html).toBe('<ul><li>a</li></ul><p>b</p><ul><li><ul><li>c</li></ul></li></ul>')
    })

    it('keeps a line at or past a bullet content column in the bullet, as the editor does', () => {
        const { html } = renderer().render('- a\n  b\n    c\n')
        expect(html).toBe('<ul>\n<li>a\nb\nc</li>\n</ul>\n')
    })

    it('renders wikilinks as anchors, nested ones as chained siblings, missing ones to the 404 page', () => {
        const { html } = renderer().render('see [[Physics]] and [[[[Physics]] Waves]] and [[Nowhere]]')
        expect(html).toContain('<a href="physics.html" class="wikilink">Physics</a>')
        expect(html).toContain('<a href="physics.html" class="wikilink">Physics</a><a href="physics-waves.html" class="wikilink"> Waves</a>')
        expect(html).toContain('<a href="404.html" class="wikilink-missing">Nowhere</a>')
    })

    it('keeps each link whole on a row: its anchors, and what is written against it, in one box', () => {
        const whole = (inner: string) => `<span class="wikilink-whole">${inner}</span>`
        const physics = '<a href="physics.html" class="wikilink">Physics</a>'
        const waves = '<a href="physics-waves.html" class="wikilink"> Waves</a>'
        // A scoped concept is one box, so the space inside it is never at the start of a box of its own.
        expect(renderer().renderInline('see [[[[Physics]] Waves]] now')).toBe(`see ${whole(`${physics}${waves}`)} now`)
        // A bracket, a quote and a comma against a link stay on its row.
        expect(renderer().renderInline('water ("[[Physics]]"), then rest')).toBe(`water ${whole(`(&quot;${physics}&quot;),`)} then rest`)
        expect(renderer().renderInline('[[Physics]]/[[Physics]] x')).toBe(`${whole(`${physics}/${physics}`)} x`)
        // A strike over a link is outside its box, so a theme carries it in (bundled-themes.test.ts).
        expect(renderer().renderInline('~~cut [[Physics]]~~')).toBe(`<s>cut ${whole(physics)}</s>`)
    })

    it('renders a line with maths or a wikilink inside an open bracket, which markdown-it looks ahead through', () => {
        expect(renderer().render('[[$x^2$').html).toContain('math-inline')
        expect(renderer().render('[see [[Physics]] first](https://example.com)').html).toContain('physics.html')
        expect(renderer().render('[cost $x$](https://example.com)').html).toContain('math-inline')
    })

    it('writes wikilinks as words, and HTML as text, where it is asked to', () => {
        const { html } = renderer({ wikilinksAsText: true, rawHtml: false }).render('- [ ] #P1 see [[Physics]] and <b>this</b> in $x$\n')
        expect(html).not.toContain('<a ')
        expect(html).toContain('see Physics and &lt;b&gt;this&lt;/b&gt; in ')
        expect(html).toContain('<input type="checkbox" disabled>')
        expect(html).toContain('Priority 1')
        expect(html).toContain('math-inline')
    })

    it('leaves a wikilink inside code alone', () => {
        const { html } = renderer().render('`[[Physics]]`\n\n```text\n[[Physics]]\n```\n')
        expect(html).not.toContain('<a')
        expect(html).toContain('<code>[[Physics]]</code>')
    })

    it('leaves a free tag as text where it is written, and badges the task tags after one', () => {
        const { html } = renderer().render('- [ ] #bug #P1 Fix the gate #paint\n')
        expect(html).toContain('<span class="task-tag priority-1">Priority 1</span> #bug Fix the gate #paint')
    })

    it('badges a task tag written in lower case', () => {
        const { html } = renderer().render('- [ ] #p1 #d-2026-07-01 Fix the gate\n')
        expect(html).toContain('<span class="task-tag priority-1">Priority 1</span>')
        expect(html).toContain('<span class="task-tag due-date">Due 2026-07-01</span>')
        expect(html).not.toContain('#p1')
    })

    it('renders a task as a disabled checkbox with badges for every tag the editor knows', () => {
        const { html } = renderer().render('- [ ] #P1 #D #D-2026-07-01 #S-2026-06-30 Ship it [[Physics]]\n- [x] #C done\n')
        expect(html).toContain('<li class="task"><input type="checkbox" disabled> ')
        expect(html).toContain('<span class="task-tag priority-1">Priority 1</span>')
        expect(html).toContain('<span class="task-tag doing">Doing</span>')
        expect(html).toContain('<span class="task-tag due-date">Due 2026-07-01</span>')
        expect(html).toContain('<span class="task-tag scheduled-date">Scheduled 2026-06-30</span>')
        expect(html).toContain('Ship it <span class="wikilink-whole"><a href="physics.html" class="wikilink">Physics</a></span>')
        expect(html).toContain('<li class="task done"><input type="checkbox" disabled checked> <span class="task-tag cancelled">Cancelled</span> done')
    })

    it('renders the Test and Archived states as badges', () => {
        const { html } = renderer().render('- [ ] #T Check the gate\n- [x] #A Water the beans\n')
        expect(html).toContain('<li class="task"><input type="checkbox" disabled> <span class="task-tag test">Test</span> Check the gate')
        expect(html).toContain('<li class="task done"><input type="checkbox" disabled checked> <span class="task-tag archived">Archived</span> Water the beans')
    })

    it('reads a Task Tag written after the task\'s words, as the editor does', () => {
        const { html } = renderer().render('- [ ] Ship later #P1\n')
        expect(html).toContain('<span class="task-tag priority-1">Priority 1</span> Ship later')
        expect(html).not.toContain('#P1')
    })

    it('a `#` mid-sentence that is no Task Tag is text', () => {
        const { html } = renderer().render('- [ ] Ship item#1 and #P4 later, see `#P1`\n')
        expect(html).toContain('Ship item#1 and #P4 later, see <code>#P1</code>')
        expect(html).not.toContain('task-tag')
    })

    it('renders ==highlight== as <mark>', () => {
        expect(renderer().render('a ==highlighted== word').html).toContain('a <mark>highlighted</mark> word')
    })

    it('renders inline maths with KaTeX and reports it, leaving `$$` and `\\$` as text', () => {
        const r = renderer().render('cost $E = mc^2$ and \\$5 and $$ empty')
        expect(r.hasMath).toBe(true)
        expect(r.html).toContain('<span class="math math-inline"><span class="katex">')
        expect(r.html).toContain('$5')
        expect(r.html).toContain('$$ empty')
    })

    it('renders a math fence in display mode', () => {
        const r = renderer().render('```math\n\\sum_i x_i\n```\n')
        expect(r.hasMath).toBe(true)
        expect(r.html).toContain('<div class="math math-block"><span class="katex-display">')
    })

    it('uses the pre-rendered SVG for a Mermaid fence, and falls back to a pre block when there is none', () => {
        const withSvg = renderer({ mermaidSvg: (src) => (src.includes('A-->B') ? '<svg>diagram</svg>' : undefined) })
        const r = withSvg.render('```mermaid\ngraph TD; A-->B;\n```\n')
        expect(r.html).toContain('<figure class="diagram diagram-mermaid"><svg>diagram</svg></figure>')
        expect(r).toMatchObject({ hasMermaid: true, mermaidFallback: false })
        const without = renderer().render('```mermaid\ngraph TD; A-->B;\n```\n')
        expect(without.html).toContain('<pre class="mermaid">graph TD; A--&gt;B;\n</pre>')
        expect(without).toMatchObject({ hasMermaid: true, mermaidFallback: true })
    })

    it('uses pre-highlighted code when the host has it, else escaped code with the language class', () => {
        const r = renderer({ highlighted: (lang, code) => (lang === 'js' ? `<span class="tok-keyword">${code.trim()}</span>` : undefined) })
        expect(r.render('```js\nlet\n```\n').html).toContain('<pre><code class="language-js"><span class="tok-keyword">let</span></code></pre>')
        expect(r.render('```rust\nlet <x>\n```\n').html).toContain('<pre><code class="language-rust">let &lt;x&gt;\n</code></pre>')
    })

    it('rewrites asset references, applies the display-size hint as a cap, and lists the assets', () => {
        const r = renderer().render('![Chart|300x200](../assets/chart.a1b2c3d4.png)\n\n[Report](../assets/q3%20report.5e6f.pdf)\n')
        expect(r.html).toContain('<img src="assets/chart.a1b2c3d4.png" alt="Chart" style="max-width:min(300px, 100%);max-height:200px">')
        expect(r.html).toContain('<a href="assets/q3%20report.5e6f.pdf">Report</a>')
        expect(r.assets).toEqual(['chart.a1b2c3d4.png', 'q3 report.5e6f.pdf'])
        const paged = renderer().render('[Guide](../assets/garden-guide.5e6f.pdf#page=12)')
        expect(paged.html).toContain('<a href="assets/garden-guide.5e6f.pdf#page=12">Guide</a>')
        expect(paged.assets).toEqual(['garden-guide.5e6f.pdf'])
    })

    it("draws a recording in the graph's files with the browser's own player, and lists it as an asset", () => {
        const r = renderer().render('![Adding a clip](../assets/add-a-clip.a1b2c3d4.webm)\n\n![A voice note](../assets/voice%20note.5e6f.mp3)\n')
        expect(r.html).toContain('<video controls preload="metadata" src="assets/add-a-clip.a1b2c3d4.webm" aria-label="Adding a clip" style="width:100%;aspect-ratio:16/9"></video>')
        expect(r.html).toContain('<audio controls preload="metadata" src="assets/voice%20note.5e6f.mp3" aria-label="A voice note"></audio>')
        expect(r.html).not.toContain('<img')
        expect(r.assets).toEqual(['add-a-clip.a1b2c3d4.webm', 'voice note.5e6f.mp3'])
    })

    it("a video's display-size hint is its width, never past its column, and says nothing about an audio file", () => {
        const r = renderer().render('![Adding a clip|480](../assets/add-a-clip.a1b2c3d4.webm)\n\n![Tall|640x480](../assets/tall.a1b2c3d4.mp4)\n\n![A voice note|480](../assets/voice%20note.5e6f.mp3)\n')
        expect(r.html).toContain('aria-label="Adding a clip" style="width:min(480px, 100%);aspect-ratio:16/9"></video>')
        expect(r.html).toContain('aria-label="Tall" style="width:min(640px, 100%);aspect-ratio:16/9"></video>')
        expect(r.html).toContain('aria-label="A voice note"></audio>')
    })

    it('leaves a recording on another site as the image syntax it was written as', () => {
        const r = renderer().render('![clip](https://example.com/clip.mp4)\n')
        expect(r.html).not.toContain('<video')
        expect(r.assets).toEqual([])
    })

    it('never lets the display-size hint widen an image past its column', () => {
        // An inline style outranks the theme's `img { max-width: 100% }`, so a bare
        // `max-width:1000px` pushed a wide screenshot out of a narrower column in every theme.
        const r = renderer().render('![Board|1000](../assets/board.a1b2c3d4.webp)\n')
        expect(r.html).toContain('style="max-width:min(1000px, 100%)"')
        expect(r.html).not.toMatch(/max-width:\d+px/)
    })

    it('leaves a web image and a file link alone', () => {
        const r = renderer().render('![x](https://example.com/x.png) [f](file:///home/me/a.txt)')
        expect(r.html).toContain('src="https://example.com/x.png"')
        expect(r.html).toContain('href="file:///home/me/a.txt"')
        expect(r.assets).toEqual([])
    })

    it('gives headings ids and collects a table of contents from h2 to h4', () => {
        const r = renderer().render('# Title\n\n## Getting Started\n\n### Install\n\n## Getting Started\n\n##### Deep\n')
        expect(r.toc).toEqual([
            { level: 2, id: 'getting-started', text: 'Getting Started' },
            { level: 3, id: 'install', text: 'Install' },
            { level: 2, id: 'getting-started-2', text: 'Getting Started' },
        ])
        expect(r.html).toContain('<h1 id="title">Title</h1>')
    })

    it('reads a --- the way the editor draws it: a rule on its own, a heading underline under text', () => {
        // Editor Content Rules → Standard prose: the parser decides in both places. A `- ---`
        // bullet is a rule in both, but here it is a full-width <hr> that ends the list, where the
        // editor keeps the bullet's dot.
        const { html } = renderer().render('a\n\n---\n\n- b\n- ---\n\nTitle\n---\n')
        expect(html.match(/<hr>/g)).toHaveLength(2)
        expect(html).toMatch(/<h2[^>]*>Title<\/h2>/)
    })

    it('ends a table at a --- under it and draws the rule, as the editor does', () => {
        const { html } = renderer().render('| a | b |\n| - | - |\n| 1 | 2 |\n---\n')
        expect(html).toMatch(/<\/table>\s*<\/div>\s*<hr>/)
        expect(html).not.toContain('<h2')
    })

    it('puts each table in a box that scrolls sideways, so a wide one never widens the page', () => {
        const { html } = renderer().render('| a | b |\n| - | - |\n| 1 | 2 |\n')
        expect(html).toMatch(/^<div class="table-scroll" tabindex="0" style="overflow-x:auto">\n<table>[\s\S]*<\/table>\n<\/div>\n$/)
    })

    it('renders GFM tables, strikethrough and autolinks', () => {
        const r = renderer().render('| a | b |\n| --- | --- |\n| 1 | 2 |\n\n~~gone~~ https://example.com\n')
        expect(r.html).toContain('<table>')
        expect(r.html).toContain('<s>gone</s>')
        expect(r.html).toContain('<a href="https://example.com">https://example.com</a>')
    })

    it('extracts plain text and an excerpt for search, skipping diagrams and maths', () => {
        const r = renderer().render('- Hello **world** [[Physics]]\n\n```mermaid\ngraph TD\n```\n\n```js\nlet x\n```\n')
        expect(r.text).toBe('Hello world Physics\nlet x')
        expect(r.excerpt).toBe('Hello world Physics let x')
    })

    it('lists the fences of a body for the pre-render pass', () => {
        expect(renderer().fences('```mermaid\nA\n```\n\n```js\nb\n```\n')).toEqual([
            { lang: 'mermaid', code: 'A\n' },
            { lang: 'js', code: 'b\n' },
        ])
    })

    it('renders one line inline, for a backlink context', () => {
        expect(renderer().renderInline('see [[Physics]] and *it*')).toBe('see <span class="wikilink-whole"><a href="physics.html" class="wikilink">Physics</a></span> and <em>it</em>')
    })
})

// A Map Block is published as a picture of the map, never as its data (ADR 0118).
describe('a Map Block', () => {
    const map = '```map\nPebble Cove @ 50.74860, -4.07890\nCoast walk @ 50.7, -1.3 > 50.71, -1.31 (../assets/walk.gpx)\n```\n'
    const picture = { src: 'maps/0123456789abcdef.webp', alt: 'Map of Pebble Cove and Coast walk', width: 800, height: 450 }

    it('is drawn as the picture the host made of it, named by its places and routes', () => {
        const r = renderer({ mapPicture: (source) => (source.includes('Pebble Cove') ? picture : undefined) }).render(map)
        expect(r.html).toBe(
            '<figure class="map"><img src="maps/0123456789abcdef.webp" alt="Map of Pebble Cove and Coast walk" width="800" height="450" loading="lazy"></figure>\n',
        )
    })

    it('never puts a coordinate or a recording in the page, its text or its assets', () => {
        for (const options of [{ mapPicture: () => picture }, {}]) {
            const r = renderer(options).render(`Before\n\n${map}\nAfter\n`)
            expect(r.html).not.toMatch(/50\.7|walk\.gpx/)
            expect(r.text).not.toMatch(/50\.7|walk\.gpx/)
            expect(r.assets).toEqual([])
        }
    })

    it('gives the search index the names on the map', () => {
        expect(renderer({ mapPicture: () => picture }).render(map).text).toBe('Pebble Cove, Coast walk')
    })

    it('is left out of the page when the host drew no picture of it', () => {
        expect(renderer().render(`Before\n\n${map}\nAfter\n`).html).toBe('<p>Before</p>\n<p>After</p>\n')
    })

    it("is drawn the same where it opens on a bullet's line, as /map writes one on an empty bullet", () => {
        const body = 'Pebble Cove @ 50.74860, -4.07890\nCoast walk @ 50.7, -1.3 > 50.71, -1.31 (../assets/walk.gpx)\n'
        const bullet = `- \`\`\`map\n${body.replace(/^/gm, '  ').trimEnd()}\n  \`\`\`\n`
        // The publisher draws a picture for each fence the probe lists, keyed by its body.
        const r = renderer({ mapPicture: (source) => (source === body ? picture : undefined) })
        expect(r.fences(bullet)).toEqual([{ lang: 'map', code: body }])
        const html = r.render(bullet).html
        expect(html).toContain('<figure class="map"><img src="maps/0123456789abcdef.webp" alt="Map of Pebble Cove and Coast walk"')
        expect(html).not.toMatch(/50\.7|walk\.gpx/)
    })
})

describe('excerptOf', () => {
    it('cuts on a word boundary with an ellipsis', () => {
        const long = 'word '.repeat(60)
        const e = excerptOf(long)
        expect(e.length).toBeLessThanOrEqual(201)
        expect(e.endsWith('…')).toBe(true)
        expect(e).not.toContain('  ')
    })
})

// An App Block is published as the frame the publisher made of it (ADR 0219), never as markup of
// the page's own and never as its code.
describe('an App Block', () => {
    const app = '```app\n<title>Bean counter</title>\n<p id="count">0</p>\n<script>const sown = 1</script>\n```\n'
    const frame = (follows: 'content' | 'fixed') => `<figure class="app"><iframe class="app-frame" data-app-height="${follows}" srcdoc="x"></iframe></figure>\n`

    it('is written as the frame it was given, with the script that sets its height once on the page', () => {
        const r = renderer({ appFrame: () => frame('content'), appFramesScript: 'app-frames.js' }).render(`${app}\nBetween\n\n${app}`)
        expect(r.html).toBe(`${frame('content')}<script src="app-frames.js" defer></script>\n<p>Between</p>\n${frame('content')}`)
        expect(r.hasApps).toBe(true)
    })

    it('needs no script where the app names its own height', () => {
        const r = renderer({ appFrame: () => frame('fixed'), appFramesScript: 'app-frames.js' }).render(app)
        expect(r.html).toBe(frame('fixed'))
        expect(r.hasApps).toBe(false)
    })

    it('is asked for by its body, as written', () => {
        const asked: string[] = []
        renderer({ appFrame: (code) => (asked.push(code), frame('fixed')) }).render(app)
        expect(asked).toEqual(['<title>Bean counter</title>\n<p id="count">0</p>\n<script>const sown = 1</script>\n'])
    })

    it('is left out where no frame was made, and never written as markup or as code', () => {
        const r = renderer().render(`Before\n\n${app}\nAfter\n`)
        expect(r.html).toBe('<p>Before</p>\n<p>After</p>\n')
    })

    it('is read as its name alone by the search index and the excerpt', () => {
        for (const options of [{ appFrame: () => frame('content') }, {}]) {
            const r = renderer(options).render(`Before\n\n${app}\nAfter\n`)
            expect(r.text).toBe('Before\nBean counter\nAfter')
            expect(r.excerpt).not.toContain('sown')
        }
    })

    it('is found by the pass that reads a body’s fences, beneath a bullet too', () => {
        expect(renderer().fences(`- Tools\n  ${app.replaceAll('\n', '\n  ')}`)).toEqual([{ lang: 'app', code: '<title>Bean counter</title>\n<p id="count">0</p>\n<script>const sown = 1</script>\n' }])
    })
})
