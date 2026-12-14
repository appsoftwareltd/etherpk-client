<!-- BEGIN ETHERPK - DO NOT EDIT THIS SECTION. It is managed by EtherPK and rewritten on every open; put your own notes above or below it. -->
## EtherPK knowledge graph

This folder is a **Folder Graph** kept by [EtherPK](https://etherpk.com), a personal
knowledge management app: daily journal entries, titled pages and the files they embed, all as
plain GitHub-flavoured markdown. The files here *are* the notes. EtherPK has no copy of them
anywhere else, so an edit made here is the edit, and a corrupted file is corrupted for good.
The user documentation is at <https://docs.etherpk.com> - the pages that matter for editing
these files are linked at the end of this section.

The files are in the **EtherPK Format**, version 4. This section describes it in full for an
agent working here, and its specification, with an example folder to check a program against, is
at <https://docs.etherpk.com/etherpk-format>.

EtherPK may have this folder open in a browser while you work. It notices files that change
on disk (on window focus and on a light poll) and reloads them - if the user also had unsaved
edits to the same file, EtherPK stops and asks them which version to keep rather than merging.
Write each file once, whole, rather than in several passes, so what it sees is finished.

This section is rewritten by EtherPK every time the graph is opened. Put your own
instructions **outside this section**, above or below it - they are kept as written. The
`CLAUDE.md` beside this file is EtherPK's too: Claude Code reads that name rather than this
one, so it only imports this file. If this folder sits inside a larger project, add a line to
that project's own `AGENTS.md` / `CLAUDE.md` pointing here, since an agent started above this
folder will not find this file on its own.

### Folder layout

```text
journals/   2026-06-02.md                     one entry per calendar day, ISO-dated
pages/      Quantum Mechanics.md              a page, named by its concept
            [[Physics]] Quantum Mechanics.md  a scoped concept keeps its inner brackets
assets/     diagram.a1b2c3d4.png              embedded images and files
etherpk/    settings.json, quick-notes.json,  app-managed graph settings, quick notes,
            bookmarks.json, dictionary.txt,   bookmarks, the graph dictionary,
            protection.json,                  key material,
            theme-<id>.jsonc,                 website themes
            pdf-<hash>.json,                  a PDF's annotations
            pdf-bookmarks.json,               and PDF bookmarks
            ebook-<hash>.json,                an EBook's highlights
            ebook-bookmarks.json,             and EBook bookmarks,
            records.<ext>.<name>.json         an extension's records, such as Flashcard reviews
AGENTS.md                                     this file
```

- Only `journals/` and `pages/` are read for documents, and only `.md` files in them. Nothing
  is nested below these four directories - a subfolder inside one is ignored.
- Keep both `journals/` and `pages/`, even when one is empty. Git does not keep an empty folder,
  so an empty one holds a `.gitkeep` file when the graph is in a git repository. Leave it there.
- `etherpk/` is app-internal. `settings.json` holds graph settings (default image size, code
  language, favourites). `quick-notes.json` holds quick notes waiting to be written into the
  journal. EtherPK writes them there itself and rewrites the file whole, so do not edit it. `bookmarks.json` holds the user's
  bookmarks, the lines they marked to come back to. EtherPK writes it, so do not edit it. `pdf-<hash>.json` holds the
  user's annotations and form values on one PDF, under the hash of its bytes, and `pdf-bookmarks.json`
  the pages they marked across every PDF. EtherPK writes both, so do not edit them, and do not change
  a PDF in `assets/`: a changed file has a new hash and loses them. `ebook-<hash>.json` and
  `ebook-bookmarks.json` hold the same for EBooks, and the same rules apply. Each
  `records.<extension>.<name>.json` holds an extension's records for the user, such as the review
  history and schedule of their Flashcards. EtherPK writes them, so do not edit them. `dictionary.txt` is the graph dictionary:
  words spell check accepts in this graph, one per line, sorted. You may add a word to it (one
  per line, keeping the order) - EtherPK merges the file before it next writes it. `theme-<id>.jsonc` holds a website theme
  the user copied into the graph (templates, stylesheet and script as JSON strings, under a
  comment header saying as much) - edit it through EtherPK's Theme editor rather than here. `protection.json` holds the user's **wrapped
  protection key**: never edit, move or delete it, or every protected document in the graph
  becomes unreadable with no way back.
- A folder whose `etherpk/` holds `mirror.json` is not a graph to edit. It is a **Local Mirror**: a
  one-way copy of a synced graph that EtherPK rewrites each time the mirror runs, so a change made
  here is lost. Treat it as read only, and change the synced graph through its EtherPK MCP server
  instead.
- Do not add files elsewhere in the folder. EtherPK ignores them, but a stray `.md` at the root
  or in `assets/` will be imported as a page if the folder is ever imported into another graph.

### Documents and identity

- A **journal entry** is `journals/YYYY-MM-DD.md`. The date is its whole identity: the file name
  must be a real calendar day, there is at most one file per day, and it needs no frontmatter.
  A `title:` in one is kept but ignored, while `aliases`, `public`, `publications` and `slug`
  work as they do on a page. Journal entries cannot be renamed.
- **A page is never named after a day.** Write a day's content to `journals/YYYY-MM-DD.md`,
  never to `pages/YYYY-MM-DD.md` or a page whose `title:` is a date: EtherPK refuses to create
  or rename a page to a day, and a page file that has one answers to the day in place of its
  journal entry.
- A **page** is `pages/<name>.md` and its identity is the `title:` in its frontmatter, **not**
  the file name. The file name is a convenience derived from the title with characters
  illegal on some filesystems replaced (`/?<>\:*|"` become `_`) - when two titles derive the
  same file name the second gets a ` (2)` suffix. Read the title from the frontmatter - when
  a page has none, the file name without `.md` is the title.
- **Concept names are case-insensitive.** `[[Physics]]` and `[[physics]]` are one concept.
  Two pages whose titles differ only in case are a collision: one silently shadows the other.
  Check for an existing page (or alias) before creating one.
- To **create a page**, write `pages/<title>.md` with a frontmatter block:

  ```markdown
  ---
  title: Quantum Mechanics
  aliases:
    - QM
  ---
  - first block
  ```

- To **rename a page**, change `title:` (renaming the file alone does nothing). EtherPK does not
  rewrite links to the old name when the change is made on disk, so update `[[Old Name]]`
  links across the folder yourself, or leave the old name as an alias.
- A page whose title contains a wikilink is a **scoped concept**: `[[Physics]] Quantum Mechanics`
  is "Quantum Mechanics within Physics". It is linked as `[[[[Physics]] Quantum Mechanics]]` and
  its file is `pages/[[Physics]] Quantum Mechanics.md`. Nesting can go as deep as needed. The
  page counts as a reference to its scope: it appears under the backlinks of `Physics`, and
  `Physics` exists as a concept (linkable, searchable) from the file alone, before it has a page.

### Frontmatter

- Only at the very start of the file, opened and closed by a line that is exactly `---`. A
  `---` anywhere else is ordinary markdown: a horizontal rule, or, directly under a line of
  text, that text's heading underline. Leave a blank line above a `---` meant as a rule.
- Keys EtherPK reads: `title` (identity, pages only), `aliases` (a YAML list of other names
  a page answers to - a wikilink to an alias resolves to the page), and the publishing keys
  below. Any other key is kept, so you may add your own - EtherPK gives it no meaning, and the
  user can find documents by it in Search (`status:draft`).
- **Write the block the way EtherPK does**, so a later EtherPK write changes nothing but the key
  it is setting: two-space indentation, a list under its key with one item per line
  (`aliases:` then `  - Board`), a list of one written the same way, an empty list on a key
  EtherPK reads written as the bare key (`publications:`, not `[]`), quotes only where a value
  needs them, no blank lines inside the block. Never indent with a tab: YAML forbids it, and a block that does not parse is
  ignored whole. Comments are kept.
- **An empty value means the key is not set.** `slug:`, `date:`, `publications:` or a bare
  `publication:` with nothing after the colon change nothing, so leave a key empty rather than
  inventing a value.
- **Publishing.** EtherPK can render a set of documents into a website. A document is published
  only when its frontmatter says `public: true` **and** it belongs to a publication:
  a `publications:` list names the publications by id, one per line (`  - docs`), unless a
  publication takes every public document. `publications:` left empty on a public document is
  EtherPK's prompt that it is in none yet. A list of one is still a list, never a bare value.
  A protected document is never published whatever its frontmatter says, and EtherPK
  removes both keys before protecting a public document. A
  **publication** is defined by a page whose frontmatter carries a `publication:` mapping
  (`id`, and optionally `kind` of `docs` or `blog`, `selection` of `named` or `all-public`,
  `home`, `url`, `theme`, `recent` for how many posts a blog's front page lists, `includes`)
  and whose outline of wikilinks is the site's navigation - that page is itself never published.
  A page named under `includes` (a footer, a head snippet) needs the same two keys as any
  published document and is then a snippet: it fills its slot and is never published as a page
  of its own. A `slug: privacy-policy` key
  chooses the document's address on the site instead of one derived from its name, and a page's
  `date: 2026-09-28` dates it on a blog. Each alias of a published document is an address on the
  site that redirects to the document (the alias `Shed` gives `shed.html`), so when you rename a
  published page or merge it into another, keep the old name as an alias and links to the old
  address still work. `public` is the boolean `true`, never the quoted text
  `"true"`. To publish a document,
  add the two keys to its block. To make a publication, write such a page. The user runs the
  publish from EtherPK.
- **Mind maps.** A page whose frontmatter says `mindmap: true` is a Mind Map, which EtherPK draws
  from the page's outline. See Mind maps under Document syntax before you edit one.
- **Templates.** A page whose frontmatter says `template: true` (the boolean, never `"true"`)
  is a Template: the user copies its body into any document with `/Template`, and a new day
  opens holding the graph's Journal Template (`journalTemplate` in `etherpk/settings.json`,
  the page's name). Only the body is copied, never the frontmatter. In the body, `{{date}}`
  (or `{{today}}`), `{{yesterday}}` and `{{tomorrow}}` become a link to that day's journal
  entry (`[[2026-06-02]]`), or the bare day when the variable is already inside a wikilink
  (`[[{{date}}]]`). `{{time}}` (`HH:mm`), `{{datetime}}` and `{{title}}` (the name of the document
  it is copied into) are filled in as plain text, so a link to the title is written
  `[[{{title}}]]`. `{{date:DD/MM/YYYY}}` formats with the tokens
  `YYYY YY MM DD HH mm ss`, `{{cursor}}` marks where the caret lands, `\{{` is a literal `{{`,
  and any other name is copied as written. Keep a Template's variables as they are: its tasks
  and links count for nothing in the graph. When you write a document from a Template
  yourself, copy the body and fill the variables in.
- Keep the block intact: never join body text onto the closing `---` and never delete the
  block from a protected document (see below).

### Document syntax

Everything is valid GFM. EtherPK adds nothing proprietary - it derives structure from the text.

**Wikilinks.** `[[Concept Name]]` links to the page (or journal day, `[[2026-06-02]]`) of that
concept and creates the concept if no page exists yet. Whitespace inside the brackets is part
of the name. There is **no** `[[target|label]]` and **no** `[[target#anchor]]` - the link text is
the concept. Nested links make scoped concepts (above). Wikilinks inside code or inline maths are
plain text.

**Outliner blocks.** A block is a line that starts with `- ` (hyphen, space). Nesting is indentation, **two spaces per
level**, and a child sits exactly one level under its parent: a block indented more than one
level deeper than the block above it is an orphan and is healed or misread. A group of blocks
runs until a heading, a paragraph or a flush-left blank line - a blank line that is indented to
a block's content column is a paragraph break *inside* that block and must keep its indent.
Lines that continue a block (a second paragraph, a code fence) are indented to the block's
content column, two characters right of the block's own indent:

```markdown
- a parent block
  a second line of the parent block, at its content column
  - a child, two spaces in
    - a grandchild
  
  a second paragraph of the parent block (the blank line above is indented too)
- a sibling of the parent

A flush-left blank line ends the group - this is prose.
```

Put a blank line before a line that follows a block but is not part of it: flush-left before a
paragraph after the list, and indented to the parent's content column before a paragraph that
continues a parent after its children. EtherPK reads such a line as its own either way, but other
markdown readers take it into the block above unless the blank line is there.

Headings (`#`, `##`, ...) and plain paragraphs are ordinary markdown and also nest blocks by
heading level. A heading nests by its level, not by indentation, so the blocks under a heading at
the top level start at column 0, never indented with no block above them. Numbered lists and list items written with `*` or `+` are not outliner blocks.

**Inline marks.** Standard Markdown: `**bold**`, `*italic*` or `_italic_`, `~~strikethrough~~`,
`\`inline code\``, plus `==highlight==` (the Obsidian and Logseq spelling - Logseq's `^^text^^` is not
recognised). A mark stays on one line in practice and is never recognised inside a code block.

**Inline HTML.** A text-level element written inside a line is drawn as the element, as Logseq draws
it: `<span style="color: red">text</span>`, and likewise `strong`, `b`, `em`, `i`, `u`, `s`, `del`,
`mark`, `kbd`, `sub`, `sup`, `small` and `<br>`. Of its attributes only `style` is kept, and of that
only how the text looks (colour, background, border, padding, margin, font weight, style, size and
family, text decoration), with lengths no larger than 24px or 1.5em (a font size 48px or 3em): no
`position`, `display`, `url(…)`, `calc()` or negative length. Close every element
on the same line or paragraph. An unclosed tag, any other element, and a line that is only HTML
(`<div>…</div>`) are shown as the text written.

**Hyperlinks.** Standard Markdown, `[text](https://…)` or a bare url, opened in the browser. A
`file:///path` url (spaces as `%20`) is rendered as a file link that copies its path when clicked,
since a browser page cannot open a local file - nothing checks that the file exists.

**Tasks.** A block with a checkbox: `- [ ] open` or `- [x] done`. Task metadata is carried by
**task tags**, written in the run of tokens immediately after the checkbox:

- priority: `#P1` `#P2` `#P3`
- state: `#W` (waiting), `#D` (doing), `#T` (test), `#C` (cancelled), `#A` (archived)
- dates: `#D-YYYY-MM-DD` (due), `#S-YYYY-MM-DD` (scheduled), `#C-YYYY-MM-DD` (completed)

Write them in upper case; EtherPK reads them in any case, so `#p1` is `#P1`. A bare letter is a
state, a dated letter is a date. `#W`, `#D` and `#T` go on an unticked task
and `#C` and `#A` on a ticked one; a state the checkbox contradicts means nothing. An archived task
(`- [x] #A`) is finished and kept off Kanban boards. A **free tag** is the user's own label, such as
`#bug` or `#needs-review`: letters, digits and single hyphens with at least one letter, anywhere
in a task's text but not in code, links or inline maths. EtherPK shows free tags as labels and groups a Kanban
board's cards by the first one; they carry no state. Write task tags first: a free tag in the run
does not end it. A task tag written later in the task's line, as a word of its own, counts too, and
EtherPK moves it into the run when the task is next edited, so put a `#P1` that is part of the
task's words in backticks. Any other `#` text in the line is plain text.
Example: `- [ ] #P1 #D-2026-07-01 Ship the release [[Acme]] #launch`. A task is *about* every
concept linked on its own line, on any ancestor block or heading, and the document it is in,
the scopes in that document's name included: the tasks on `[[Acme]] Website` are about Acme too.
Ticking a task in EtherPK ticks every task nested under it, archiving it archives them, and
unticking it unticks them except a cancelled (`#C`) or archived (`#A`) one. When you mark a parent task done by editing the file, tick its nested
tasks too, so the file reads as EtherPK would leave it.

**Subtasks.** A task nested under another, at any depth and through plain blocks, is a subtask of
the nearest task above it. It is still a task, with its own checkbox and tags, so tick it or change
its tags on its own line as you work through it. A Kanban board shows no card for a subtask whose
parent task is on the same board: the parent's card counts its subtasks, and EtherPK's task editor
shows them in the description. Write a checklist as tasks nested under a task, and write the tasks
of a project under a plain block (`- [[Acme]]`), because under a task (`- [ ] [[Acme]]`) they would
all become its subtasks.

**Task comments.** A block whose words are exactly `Comments`, nested directly under a task, holds
the task's comments: each block under it is one comment, in the order written, and carries no
author or date unless its words do. The lines nested under the task above the `- Comments` block
are its description, and any below the Comments block are its additional context. A task with no
`- Comments` block is all description. EtherPK's task editor shows the three apart. To comment on
a task, add a block at the end of its Comments block, or start a `- Comments` block as the task's
last child when it has none:

```markdown
- [ ] #P2 Build the shed
  - measure the floor
  - Comments
    - ordered the timber
```

**Flashcards.** A block (or paragraph) with `[[Flashcard]]` anywhere on its first line is a
Flashcard, which EtherPK brings back to the user for review: the first line is the question and
the blocks nested under it are the answer. A Flashcard with a `==highlight==` in its question is a
Cloze: EtherPK hides each highlight in turn, and shows the blocks nested under it with the hidden
words. A short name such as `[[fc]]` works too when the page `Flashcard` has it as an alias. A heading or a task with the marker is not a Flashcard.
EtherPK keeps each person's reviews and schedule outside the documents, so never write review
dates, intervals or scores into a document:

```markdown
- What does the TCP handshake send first? [[Flashcard]]
  - A SYN segment, with the client's initial sequence number
- The default port for HTTPS is ==443== [[Flashcard]]
  - Plain HTTP uses port 80
```

**Fenced code.** Three or more backticks (tildes are not recognised), closed by a bare fence of
**the same length at the same column**. Inside a block the fence and every line of it sit at
the block's content column. The info-string picks the rendering: any language name is
highlighted, ` ```mermaid ` is drawn as a diagram, ` ```math ` is typeset as LaTeX (`latex`
and `tex` are not), and ` ```etherpk-cipher ` is a protected document (below). To put backticks
inside a block, open it with four. Inline maths is `$...$` on one line - there is no `$$`
block form. The opening `$` has a character other than a space after it, and the closing `$` has
one before it and no digit after it, so `costs $5 and $10` is two prices, not maths. A `$`
touching another `$`, an escaped `\$` and a `$` in inline code are text. Inline maths is opaque, as
code is: a task tag, a free tag or a wikilink inside it is part of the formula, not a tag or a link.

**Apps.** A ` ```app ` block holds an HTML document that EtherPK runs as a small app, where the
block is, while the cursor is outside it. Use one for a calculator, a quiz, a chart or a diagram
that moves. The full rules are at <https://docs.etherpk.com/interactive-apps>. These are the ones
an app breaks without saying so:

- The block is the body of the document: markup, `<style>` and `<script>`, as a browser reads them.
  EtherPK writes the doctype and `<head>` around it, with 12 pixels of padding and a 16 pixel system
  font that the app's own styles can change. Give it a `<title>`, which names it.
- The app runs in a frame with no network, no storage and no way to read the graph. It loads
  nothing from a web address (no stylesheet, font, picture or script), so styles and scripts go in
  the block and pictures and fonts in it as `data:` addresses. Using `localStorage` throws, and
  nothing the app holds survives it starting again. Keep data a person wants kept as text in the
  block, for example a `<script type="application/json">` the app reads when it starts, with a
  line the app shows for the person to paste there.
- `<meta name="etherpk:height" content="480">` sets the frame's height, from 80 to 2000 pixels.
  Without it the frame follows the height of the app's content, but stops after 8 changes in 10
  seconds, so give a height to an app that is tall or that changes height as it is used. An app
  taller than its frame scrolls inside it.
- The CSS variables `--app-background`, `--app-text`, `--app-muted`, `--app-border` and
  `--app-accent` are the colours of the page around the app. They are set when the app starts, and
  the app starts again when the theme changes. Use them, or `light-dark()`, rather than
  `prefers-color-scheme`, which follows the device and not the page.
- Typing in a block's code slows down past about 500 KB. Put large data or code in an ES module in
  `assets/` and import it.
- Before handing an app over, run `npx @appsoftwareltd/etherpk-mcp app check <file>` on the page
  or on the block's HTML. It runs each app as EtherPK does, in both themes at a desktop's and a
  phone's width, and says what failed or was refused.

To import a library, put a single-file ES module build of it in `assets/` and name it in an import
map inside the block:

```html
<script type="importmap">
  { "imports": { "seeds": "../assets/seeds-1-2-3.0f0f0f0f.js" } }
</script>
```

An `https` address in the import map is never fetched when the document opens: the app waits
until a person keeps a copy in EtherPK. Nothing in the block is a link, a task or a concept. A
published site shows the app in the same kind of frame.

**Maps.** A ` ```map ` block is a map EtherPK draws in place. It holds one line for each place
or route, and a size line once the map has been resized:

````markdown
```map
size 640x380
Pebble Cove Campsite @ 50.74860, -4.07890
Coast walk @ 50.74860, -4.07890 > 50.75112, -4.08240 > 50.75300, -4.09000
Ridge walk @ 54.60120, -3.13410 > 54.60500, -3.14000 (../assets/ridge-walk.a1b2c3d4.gpx)
```
````

- A line is a name, then ` @ `, then a latitude and a longitude in decimal degrees, latitude
  first, separated by a comma. Write five decimal places. Points joined by ` > ` make a route.
- A route imported from a GPX file ends with the file's asset path in brackets. Keep it, since
  the file is the full recording.
- The name is plain text. A wikilink in a map is not a link: a place belongs to the concepts of
  the line or block its map sits under, as a task does.
- `size 640x380` is the map's width and height in pixels, and `size x500` a map that fills its
  column at that height. Leave it out unless the map should have a size of its own. EtherPK writes
  it as the first line when a person resizes the map, and a published picture follows it.
- Open the fence on a line of its own, at the block's content column inside a block, or on the
  block's own line (`- ```map`), where the map is drawn beside the block's dot.
- A line EtherPK cannot read is kept as written and reported on the map, never rewritten.

**Extension fences.** A fence whose info-string is an extension's id, a dot and a name (such as
`excalidraw.drawing`) holds that extension's own data, such as a drawing's elements as one JSON
object per line. EtherPK draws it through the extension, never searches it, and never publishes it
as text. Leave such a fence exactly as it is: do not edit, reformat, re-indent or sort its lines,
and do not add one by hand, because the extension that wrote it reads every line. A drawing is the
one exception, as set out below. A fence whose info-string is an extension's id alone (such as
`video`, holding a link) is ordinary text that you may read and edit. A `mindmap.map` fence is
EtherPK's own and no extension's: see Mind maps below.

**Drawings.** You may start an `excalidraw.drawing` fence and add lines to one, to draw shapes or to
place an image and draw over it. Never edit, re-indent or reorder the lines already there. The first
line names the drawing, and each line after it is one thing it draws, as one JSON object:

````markdown
```excalidraw.drawing
{"type":"excalidraw.drawing","version":1,"id":"k3v9q2m8xa","background":"#ffffff"}
{"type":"image","customData":{"asset":"../assets/garden-plan.a1b2c3d4.png"},"x":0,"y":0,"width":640,"height":400}
{"id":"beds","type":"rectangle","x":40,"y":40,"width":160,"height":80,"label":{"text":"Beds"}}
{"type":"arrow","x":200,"y":80,"width":120,"height":60}
```
````

- The `id` on the first line is ten letters and digits of your choosing. Keep it when adding to a
  drawing.
- An image names its file in `assets/` as a reference, in `customData.asset`. Its `width` and `height`
  are required: without them the line stays as you wrote it and nothing is drawn for it. Add the file
  as under Assets below. `upload_asset` and `read_asset` report an image's size in pixels.
- A line added later draws above the ones before it, so place the image first and the marks after it.
- EtherPK rewrites a line you add as a full element, with more fields, the next time the drawing is
  shown. A line it has rewritten has a `version` field: leave those as they are.

**Mind maps.** A page whose frontmatter says `mindmap: true` is a Mind Map: EtherPK draws its
outline as a map, each block a node and the blocks nested under it its child nodes, with the first
top-level block at the centre. Read and write the page as any outline. A block you add is placed by
the map's own layout.

````markdown
---
mindmap: true
---
- Garden plan
  - Beds ^b2n6d
    - Beans ^k3j9a
  - Water ^w9x3f

```mindmap.map
- {map: 1, layout: right}
- {link: e4h8s, v: 1, from: w9x3f, to: b2n6d, label: "waters, daily"}
- {fill: k3j9a, v: 1, colour: "#6ee7b7"}
- {icon: w9x3f, v: 1, name: droplet}
```
````

- A block's first line may end with a **written id**: a space, `^` and five lowercase letters or
  digits, which the records name the block by. Keep it at the end of that line when you edit the
  words, move it with its block, and never copy it onto another block.
- The ` ```mindmap.map ` fence at the end of the page, with no indent, holds one record a line:
  positions, connectors, pen lines, colours and icons. Never edit, reorder or delete a line that is
  there, and write new blocks above the fence, never below it.
- You may colour a block (`fill`), give it an icon (`icon`) or join two blocks with a connector
  (`link`), by adding a line just above the fence's closing line, as in the example, with `v: 1`.
  `colour` is `"#rrggbb"` in double quotes. `name` is a node icon name, such as `database`,
  `server`, `user` or `brand-github`. A `link` has an id of its own, and an optional `label` in double quotes.
- A block that a line names needs a written id. Where it has none, write one of your own: five
  lowercase letters or digits, the first a letter, that appear nowhere else on the page. A page
  with no fence gets one at its end, after a blank line and with no indent, with
  `- {map: 1, layout: right}` first.
- Write no other kind of line: a position or a pen line depends on the size of each node as the
  map draws it.
- Every record and field, and the icon names: <https://docs.etherpk.com/mind-map-format>.

**Tables.** GFM pipe tables. Leave a blank line between two tables or they read as one. A
table cannot sit inside a code block or the frontmatter.

**Assets.** Files are stored flat in `assets/` and are referenced by relative path from the document:

```markdown
![Quarterly chart|300](../assets/quarterly-chart.a1b2c3d4.png)
![Planting the beans](../assets/planting-the-beans.9c8d7e6f.webm)
[Q3 report](../assets/q3-report.5e6f7a8b.pdf)
```

- An image is `![alt](...)`, and so is a video (`.webm`, `.mp4`) or an audio file (`.mp3`, `.m4a`,
  `.wav`, `.ogg`, `.opus`, `.flac`): EtherPK draws a player under the line. Anything else is
  `[label](...)`. A picture or a player shows only when the line holds nothing else, or is a
  block's only content, so give each a line of its own. HTML such as `<video>` is shown as text.
- An optional display-size hint after a `|` in an image's alt caps the rendered size: `|300` is a maximum width, `|640x480` a
  maximum width and height. It never enlarges. A video fills the text column, and a hint caps its
  width alone. A hint does nothing on an audio file.
- EtherPK names the files it stores `<kebab-name>.<8 hex chars of content hash>.<ext>` and
  de-duplicates by content. To add an asset yourself, copy the file into `assets/` under any
  name and reference it - the hash is optional. If this folder is served to you over MCP
  (`etherpk-mcp serve --folder`), prefer its `upload_asset` tool: it names, de-duplicates and
  returns the markdown to paste. Never rename or delete a file in `assets/`
  without updating or removing every reference to it across `journals/` and `pages/`.
- A web image (`![alt](https://...)`) is fetched from that site each time it is shown.

### Protected documents: do not touch the ciphertext

A page whose entire body is a single fence with the info-string `etherpk-cipher` is a
**protected document**. Its body is encrypted under a key EtherPK never writes to disk in
usable form, and the fence content is base64url ciphertext, one envelope per line:

````markdown
---
title: Passwords
---
```etherpk-cipher
AQQAAAGY...
```
````

- **Never edit, reformat, re-wrap, re-indent, trim, sort or re-encode the fence or anything
  inside it.** The envelope is authenticated - a single changed byte makes the whole document
  unreadable and there is no recovery. Treat the fence and its lines as opaque bytes.
- Do not add text before or after the fence inside the body: a document whose body is not one
  whole fence stops being protected, and the ciphertext is then stranded as ordinary text.
- The frontmatter above the fence is cleartext and may be edited (`title`, `aliases`), but the
  block must stay: without it the title would be sealed into the ciphertext at the next save.
- You cannot read the content and should not try. If a task needs it, tell the user - they can
  unlock the document in EtherPK.
- `etherpk/protection.json` is the wrapped key. Leave it alone.

### Keeping files editable by EtherPK

- **UTF-8, `LF` line endings, no byte-order mark.** End every file with a single newline.
- **Spaces, not tabs**, for indentation. A tab reads as one character to the editor and four
  columns to the importer, so a tab-indented outline is misread as soon as it is touched.
- **Do not strip trailing whitespace or blank lines by formatter.** A whitespace-only line
  indented to a block's content column is part of that block - flattening it to an empty line
  splits the block and its children lose their parent. Only tidy a line you are editing.
- **Do not run a markdown formatter** over these files (Prettier, `mdformat`, an editor's
  format-on-save). They re-indent nested blocks to four spaces, renumber, re-wrap paragraphs
  and rewrite fences, every one of which changes the meaning above.
- Keep fences balanced: the closer must match the opener's length and column. An
  unterminated fence turns everything below it into plain text.
- Never leave two pages with the same title or alias (case-insensitively), a page titled with
  a calendar day, or a journal file not named after a real day.
- Write files atomically and one at a time where you can. Do not hold a file open in another
  editor with unsaved changes while EtherPK is autosaving it.
- Do not create, rename or delete anything under `etherpk/` (adding a word to
  `dictionary.txt` is the one edit you may make there), and do not edit inside the
  EtherPK section of this file.

### Giving the user a link to a page

EtherPK opens a document of this folder at an address made from the folder's name and the
document's name:

```text
<EtherPK address>/graph/folder/<folder name>/d/<document name>
https://app.etherpk.com/graph/folder/reports/d/Garden%20Notes
```

- `<EtherPK address>` is where the user runs EtherPK: `https://app.etherpk.com`, unless they have
  given you another address.
- `<folder name>` is the name of the folder this file is in, never its path.
- `<document name>` is a page's `title:`, or a journal entry's day (`2026-06-02`).
- Percent-encode the folder name and the document name (a space is `%20`). A `/` in a page's
  title stays a `/`.
- The link opens in Chrome or Edge on a device that has this folder. The first time, EtherPK asks
  the user to choose the folder, then opens the document.
- When you finish work the user will want to read, such as a page you wrote, end your message
  with its link.

### Further reading

- Agents and these files: <https://docs.etherpk.com/using-ai-agents-with-your-notes>
- Folder graphs and this folder: <https://docs.etherpk.com/folder-graphs>
- This layout, as a reference: <https://docs.etherpk.com/graph-folder-layout>
- Titles, aliases and frontmatter: <https://docs.etherpk.com/titles-aliases-and-frontmatter>
- Images and files: <https://docs.etherpk.com/images-and-files>
- Code, maths and diagram blocks: <https://docs.etherpk.com/code-maths-and-diagrams>
- Tables: <https://docs.etherpk.com/tables>
- Apps in a document: <https://docs.etherpk.com/interactive-apps>
- Protected documents: <https://docs.etherpk.com/protected-documents>
- Mind maps: <https://docs.etherpk.com/mind-maps>
- Every construct on one page: <https://docs.etherpk.com/document-syntax>
- The format's specification: <https://docs.etherpk.com/etherpk-format>
- A mind map's records: <https://docs.etherpk.com/mind-map-format>
- Everything else: <https://docs.etherpk.com>
<!-- END ETHERPK -->
