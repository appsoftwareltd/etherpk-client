# EtherPK Extension API

This package holds the types an [EtherPK](https://etherpk.com) extension is written against, and
`readExtensionPackage`, which checks an extension's manifest the way the EtherPK Client does. It
holds no code that the Client runs. MIT licensed.

```bash
npm install --save-dev @appsoftwareltd/etherpk-extension-api
```

It is a development dependency, because the Client supplies everything at run time.

## What an extension is

An extension is an npm package. Its `package.json` has an `etherpk` manifest, which says what the
extension is and what it adds, and its main module exports `activate(context)`. The Client calls
`activate` each time a graph opens, with a context for that graph. When the graph closes, the Client
removes everything the extension registered through the context, and calls the function `activate`
returned, if it returned one, for anything else the extension holds.

```json
{
    "name": "etherpk-extension-hello",
    "version": "1.0.0",
    "type": "module",
    "files": ["dist"],
    "etherpk": {
        "id": "hello",
        "displayName": "Hello",
        "publisher": "you",
        "minClientVersion": "0.10.0",
        "main": "./dist/main.js"
    }
}
```

```ts
import type { ExtensionContext } from '@appsoftwareltd/etherpk-extension-api'

export function activate(context: ExtensionContext): void {
    context.commands.register('hello.greet', () => context.notify('Hello from an extension.'))
    context.commandMenu.register({ id: 'hello.greet', title: 'Say hello', command: 'hello.greet' })
}
```

## Stable and Proposed parts

Each declaration in this package, and each member of one, is either Stable or Proposed. Its
documentation says which, with `@public` for Stable and `@beta` for Proposed.

- **A Stable part never breaks.** A change can add to it. Anything a change replaces is marked
  deprecated and kept working.
- **A Proposed part may change in any release.** Only the extensions that come with EtherPK may use
  it. In an extension installed from the Extension Directory, a call to a Proposed member throws an
  error that names it.

Since 0.14.0 every part is Stable but `contributions` and an inline panel's `lineText` (see
*Proposed parts* below). An extension
listed in the Extension Directory uses only the Stable part.
[`etc/etherpk-extension-api.public.api.md`](etc/etherpk-extension-api.public.api.md) lists the
Stable part, and [`etc/etherpk-extension-api.beta.api.md`](etc/etherpk-extension-api.beta.api.md)
lists everything. A Proposed part becomes Stable when an extension from another publisher needs it.
To ask for one, open an issue on
[the EtherPK Client repository](https://github.com/appsoftwareltd/etherpk-client/issues).

## The manifest

| Field | What it is |
| --- | --- |
| `id` | The extension's id: lowercase letters, digits and hyphens, starting with a letter. The ids of everything it registers start with it. An extension in the Extension Directory can't use `app`, `map`, `math`, `mermaid` or `etherpk-cipher`, the words of blocks the Client draws itself. No extension can use a word the Client's own Commands start with, such as `git`, `document`, `plain` or `publish`. |
| `displayName` | The name Settings shows, and the name a dialog it opens gives. |
| `publisher` | Who publishes the extension. |
| `minClientVersion` | The oldest Client version the extension runs on, as `x.y.z`. An extension in the Extension Directory must give one. |
| `main` | The main module, an ES module. |
| `styles` | The extension's stylesheets (see *Styles* below). |
| `isolation` | `"frames"` to run in frames (see *Running in frames* below). An extension in the Extension Directory must run in frames. An extension that comes with EtherPK may say `"shadow"`, the default, or `"page"` instead (see *Styles* below). |
| `hosts` | For an extension in frames: the hosts it connects to, each an https origin such as `"https://api.example.com"` or `"https://*.example.com"`. Its frames reach these and no others. |
| `permissions` | For an extension in frames: what it asks to do. `"documents.read"` for `documents`, `index` and the names of documents, `"documents.write"` for `editor.insertBlock`, `"sign-in"` for `auth.authorize`, `"clipboard.write"` for `clipboard.writeText`. `"location"` may be named, for a member to come. |
| `icons` | Icons by name, each the SVG elements of a 16 by 16 picture. A Command Menu row or a View refers to an icon by its name. |
| `views` | The View kinds the extension supplies (see *Views* below). |
| `settings` | What the person can set (see *Settings* below). |

`readExtensionPackage(packageJson)` checks a manifest as the Client does, and lists every problem
it finds.

## What an extension can do

These are the Stable parts of the context.

### Commands and the `/` menu

`context.commands.register(id, handler)` adds a Command, whose id starts with the extension's id
(`hello.greet`). `context.commandMenu.register(item)` adds a row to the `/` menu that runs a Command.
A row can have a `detail` line, an `icon`, `keywords` that find it, a `group` and an `order`. The
menu lists its rows under three headings, in this order: `Insert`, `Go to` and `Settings`. A row's
`group` names the one it belongs under, and its `order` places it among the other rows there, lower
first. A row with no `group`, or with any other text in it, is listed under `Insert` when it sets
`actsOnText` and under `Go to` otherwise. Its
`when(menu)` says whether it is offered at the caret, from what `menu` reports: `bodyWritable`,
`inTable` and `protectedDocument`. `menu.conceptsAtCaret` names the concepts linked at the caret,
nearest first, and none in a Protected Document. A row that only acts on the text at the caret, inserting or
formatting it, sets `actsOnText: true`; only such rows are offered in an editor that shows part of a
document, such as a Kanban task's description in its dialog.

`context.commands.execute(id, arg)` runs a Command, and `context.commands.has(id)` says whether there
is one. An extension may run three kinds of Command, by `execute` or as the Command of a row or a
button it adds:

- Its own.
- Another running extension's, by its id (`kanban.open`), for an extension in the page. An
  extension in frames runs no other extension's.
- One of the Client's that `CLIENT_COMMANDS` names. Each keeps its id and argument in every release.

The Client's other Commands may change, so `execute` rejects for them, and a row or button naming one
is refused. `CLIENT_COMMANDS` holds `agents.settings` (open Settings at the Agents tab), and more are
added as extensions need them.

### Notices

`context.notify(text)` shows a short notice, as the Client's own notices do. A notice can carry one
button, for what a person may want to do about what it says:

```ts
context.notify('Deleted "Build the shed".', { action: { label: 'Undo', run: () => putItBack() } })
```

The button is greyed while a promise `run` returns is pending. The notice is replaced by the next one,
so say what the action did with a notice of its own, which also takes the button away.

### Settings

A value the person sets, such as a key for a service, is declared in the manifest. The Client draws
it under the extension's entry in Settings, in the Extensions area.

```json
"settings": [
    {
        "id": "api-key",
        "type": "secret",
        "title": "Weather service key",
        "description": "Forecasts come from your own account with the weather service.",
        "placeholder": "wk_…",
        "link": { "title": "Getting a key", "url": "https://weather.example.com/keys" }
    }
]
```

`type` is `text`, `secret` or `boolean`. A secret stays hidden until the person shows it. A
`boolean` is a switch, and `"default": true` starts it on. The person can change settings while the
extension is switched off.

The extension reads a setting with `context.settings.get('api-key')`, which is undefined until the
person sets it, and hears every change with `context.settings.subscribe`. A switch always reads
`'true'` or `'false'`. Settings belong to the person, not to a graph. Once their account syncs a
graph, the settings follow them to their other devices, encrypted so that only those devices can read
them.

`context.settings.set('api-key', value)` sets one of the manifest's settings, as the person would in
Settings, or clears it with `null`. It is for a screen of the extension's own where the person types
the value, such as a setup guide. It throws for a setting the manifest does not declare, and a switch
takes only `'true'` or `'false'`.

### Storage

`context.storage` keeps the extension's own values on the device, as JSON, with `get`, `set` and
`remove`. It is for what the extension works out or caches, not for what the person sets.

### Records kept with the person

`context.personStorage` keeps the extension's own records with the person rather than on one
device, such as what signing in to another service gave it. It has `get`, `set`, `remove` and
`subscribe`, and keeps each record as JSON, at most 64 KB of it, under a key of letters, digits,
`.`, `_` and `-`. Where the person's account syncs a graph, the records follow them to their other
devices in the account's vault, encrypted so that only those devices can read them, and the later
change to a record wins. The person never sees them, and uninstalling the extension clears them on
every device.

A record is no more private than a setting. Any code in EtherPK's page can read it on the device,
and so can an agent the person gave an agent token for their account, so say in the extension what
it keeps.

### Signing in to another service

`context.auth` runs an OAuth 2.0 sign-in in a popup. The service sends the popup back to the
Client's one return page, `context.auth.redirectUri` (the Client's address followed by
`/extension-sign-in`), which the person registers with the service once, for every extension.

```ts
const answer = await context.auth.authorize(`https://accounts.example.com/authorize?client_id=…&redirect_uri=${encodeURIComponent(context.auth.redirectUri)}&state=${state}&…`, { signal })
if (answer.error) throw new Error(answer.error)
// answer.code: exchange it at the service's token endpoint.
```

- The address must carry a `state`: only a return with the same `state` answers the call.
- Call `authorize` inside the click that asked for it, with nothing awaited before it, because a
  browser blocks a popup opened later. Work that takes time, such as a PKCE challenge, is done
  before the click.
- `authorize` resolves with the parameters the service sent back, `error` among them when the
  person refused. It rejects when the browser blocks the popup, when `signal` aborts, or after ten
  minutes. It does not reject when the person closes the popup, which the Client cannot always tell,
  so offer a Cancel that aborts `signal`.
- The extension builds the request and exchanges the code itself: the Client knows no service.

### Journal Panels

A Journal Panel draws beneath a journal entry's text, above its backlinks, about that day, such as
the day's events from a calendar. It is outside the document, so nothing in it is synced with the
graph, searched or published.

```ts
context.journalPanels.register({
    id: 'weather.day',
    mount(element, { day, visibility }) {
        // `day` is YYYY-MM-DD. Load once `visibility.onScreen` is true.
        element.textContent = `Forecast for ${day}`
        return { destroy: () => element.replaceChildren() }
    },
})
```

The Client mounts a panel for each journal tab's own entry, a day with nothing written included, and
never for the older days shown beneath it. A panel is as tall as what it draws, so one that draws
nothing takes no space, and it draws its own heading and spacing. It mounts in a shadow root with the
extension's stylesheets, as a View does.

### Explorer buttons

A button in the Explorer, below Search and today's date, runs a Command:
`context.graphSidebar.register({ id, title, description, icon, order, when, command })`. These rules
keep the buttons readable together:

- **`title`** is short. Two buttons sit side by side in the sidebar at its default width of 304
  pixels, and "Graph Kanban", with its icon, is about the widest that fits.
- **`description`** says what the button does, such as "Open a map of every place and route in this
  graph". The Client shows it as the button's help text. Don't write a keyboard shortcut in it: the
  Client adds the key chords bound to the button's Command itself.
- **`icon`** is clear on its own. On a phone the buttons show their icons only, and the Activity Bar
  shows every button as a shortcut, its icon with `title` as the tooltip.
- **`when`** hides the button where it does not apply. A button for the desktop alone passes
  `when: () => context.layout.isDesktop()`. A `when` that throws hides the button too.
- **`order`** places the button among those of other installed extensions. The buttons of the
  extensions that come with EtherPK (Graph Kanban, Graph Map) are always first.

### Opening documents, the theme and Events

- `context.layout.openDocument(concept)` opens a document as following a wikilink does. A day's
  name, `YYYY-MM-DD`, opens its journal entry.
- `context.layout.activeDocument()` names the document the person is working in, as its tab names
  it, or null.
- `context.layout.openWindow({ title, mount })` draws something over the whole window, with a heading
  and a close button the Client draws. One is open at a time: opening another closes it, even
  another extension's.
- `context.layout.reveal(kind)` brings one of the extension's own Sidebar Views to the front (see
  *Views* below). It does nothing for any other kind.
- `context.theme.isDark()` says whether the dark theme shows, and the `theme:changed` Event reports a
  switch. EtherPK's `--gk-*` colour tokens reach into a shadow root and change with the theme by
  themselves.
- `context.events.on(name, listener)` hears the Client's Events: `document:active-changed`,
  `concept:renamed`, `document:deleted`, `documents:changed` and `theme:changed`.

### Fence widgets

A fence widget draws over a fenced block in a document, in place of its text. The extension
registers one for an info word, which is either its id or `<id>.<name>`:

- **Its id** (```` ```hello ````) makes an ordinary fence. Without the extension it shows as a code
  block, so the document reads well anywhere.
- **`<id>.<name>`** (```` ```hello.board ````) makes an Extension Fence, which holds the extension's
  data. EtherPK never searches its lines and never publishes them as code. The caret passes over it,
  and where the extension is not running, a note says so.

```ts
context.editor.registerFence('hello', {
    height: () => 40,
    mount(host, initial) {
        const line = document.createElement('p')
        const show = (fence: { body: readonly string[] }) => {
            line.textContent = `${fence.body.length} lines`
        }
        show(initial)
        host.append(line)
        return { update: show, destroy: () => line.remove() }
    },
})
```

`height` must answer before the widget is drawn, so the lines below never move as it loads. The
context a widget is given has the fence's lines (`body`), whether the document can be written
(`writable`), and the theme. It can also:

- Change the lines (`edit`), as one change that Mod+Z undoes.
- Show the fence as text (`editAsText`), or delete it (`remove`).
- Open the fence in a tab of its own, or over the whole window.

The third argument to `registerFence` adds options:

- `title`, what the fence is called in its tab.
- `fromPaste`, which turns text pasted on a line of its own into the fence. A line it answers with
  that would end the fence is changed so it can't.
- `publish`, which says how a published site shows the fence, as a picture or a link card. An SVG
  picture is cleaned of scripts, event handlers and links that run code before the site gets it.
- `quote`, which says how the Backlinks panel shows the fence where a reference's block holds it,
  in the same shapes as `publish`, with the theme to draw a picture in. The widget is never mounted
  there. Without `quote`, an ordinary fence shows as code and an Extension Fence as a note. A link's
  picture is loaded from the web as the panel shows it, so give one only where the person agreed.
- `identify`, which finds a fence again by an id in its body, so it can open in a tab.
- `keepsHistory`, which leaves Mod+Z to the widget while it has the keyboard.

### A block at the caret

`context.editor.insertBlock(text, { focus })` puts lines at the caret, as a code block or a table
goes in. A fence put on an empty line or an empty bullet gets a line under it for the caret, in
that bullet where there is one, so the person carries on typing where they were. It returns false
where nothing went in, such as a document that cannot be written, a Protected Document, or a caret
in the frontmatter, in a fence or in a table.

`context.editor.openPanel({ mount, at })` draws a panel of the extension's own in the document,
beneath the caret's line, or beneath the document's last line with `at: 'end'`, without changing
the text. It returns null where no panel can go, by the same rules as `insertBlock`. A panel closes
when the extension stops. The panel's `insertBlock` puts a block at its line: beneath a bullet with
text as the bullet's first child, after its own lines. A block that would rearrange the outline
around it, from `insertBlock` here or at the caret, is refused, and the call returns false.

### Context Menu rows and Command Bar buttons

`context.contextMenu.register({ id, label, command, when })` adds a row to the menu raised on a
document's tab, a Favourite, a Recent, an All Documents row, any other tab, or a wikilink. The row's
Command is given the target, and its `when(target)` says whether it applies. More kinds of target may
be added, and when the Client stops raising a menu on one, the rows for it are no longer shown, so a
`when` answers false for any kind it does not check. A row that deletes or removes something for good
sets `danger: true`, and is drawn in the danger colour.

A row is not offered on a menu raised in the text of a Protected Document: on a line, a link, a
word, a file link or a table. The row's functions are not called for such a menu, so an extension
is never given text from one. A Protected Document's tab is a target like any other document's: it
names the document and holds none of its text.

A menu is also raised on a task: a row of the Tasks View, and a task's line in an editor (a
right-click on its checkbox or its words). `context.contextMenu.taskOf(target)` answers the task a
target stands on, as `{ document, line, label }` (`line` counted in the document's body from 0, as a
task reference counts it), or null for any other target, a task in a Protected Document included. A
row offered on every task asks it in its `when`, and its Command asks it of the target it is given:

```ts
context.contextMenu.register({
    id: 'hello.taskWords',
    label: 'Show the words',
    command: 'hello.taskWords',
    when: (target) => context.contextMenu.taskOf(target) !== null,
})
context.commands.register('hello.taskWords', (target) => {
    const task = context.contextMenu.taskOf(target as MenuTarget)
    if (task) context.notify(task.label)
})
```

`context.commandBar.register({ id, title, icon, command, pinned })` adds a button to the row of
buttons across the bottom of a phone's screen: after the editing buttons that scroll, or with
`pinned`, at the bar's right end, where it never scrolls away. With `files`, it is greyed while a tab
that shows any other type of file is in front, and with `pinned` as well it floats at the bottom right
of that file's tab in the desktop layout, which has no bar. `context.layout.activeFile()` says which
file is in front and what text is selected in it.

### Key chords

`context.keybindings.register({ key, command, label })` binds a chord such as `Alt+M` to one of the
extension's own Commands. `Mod` is Cmd on Apple devices and Ctrl elsewhere. When the Client or another
extension binds the chord already, the chord stays theirs: the call still succeeds, the binding is
left out, and the browser's console says so. So a shortcut the Client adds in a later release never
stops an extension from starting.

### The graph's index and the names of concepts

- `context.index.allConcepts()` lists the graph's concepts, `context.index.linkGraph()` gives every
  concept and the links between them, and `context.index.onUpdated(listener)` hears each change to
  the index.
- `context.concepts.canonicalName(name)` gives the name a concept resolves to: an alias's page, a
  page's own title, or the name itself. `context.concepts.key(name)` gives the key the Client tells
  two names apart by. The way the key is made may change, so compare keys from `key`, and never make
  one another way.

### Reading documents

`context.documents` reads the graph's documents for the person, for example for a language model they
use: `list`, `read`, `links`, `search`, `backlinks` and `tasks`. Every answer leaves out each Protected
Document, its name included, and a document holding an encrypted fence. Answers are bounded. A page
of a listing holds at most 200 documents or tasks, and a page of a search 50 results, and a
document's text is cut after 200,000 characters, saying so. `formatGuide()` describes how the
graph's documents are written, in the words the Client gives agents. Its wording changes as the
format does, so pass it on rather than read meaning into it.

### Records for one graph

`context.records` keeps the extension's records for the open graph on this device alone, such as a
chat the person has not saved: `get`, `set`, `remove` and `keys`. They are never synced, and they go
when the graph's data leaves the device. A record may hold a `Blob`, an `ArrayBuffer`, a `Date` or
plain data, at most 4 MB of it, and a larger one is refused. A write the browser refuses, such as on
a full disk, rejects.

### Images as assets

`context.assets.prepareImage(blob)` makes an image smaller, as a pasted image is.
`context.assets.saveImage(blob, name)` keeps it as one of the graph's assets and answers the markdown
that shows it, such as `![photo](assets/photo.3f9a1c2e.webp)`. The file's name ends in a hash of its
bytes, so two images never take the same name, and the same image kept twice is one file. An asset
is part of the graph: it syncs, and every member of a shared graph can see it.

`context.assets.describe(ref)` names the asset a document's reference points at, such as
`../assets/plan.3f9a1c2e.png`: `name` is the file's name as a person reads it (`plan.png`),
`fileName` the whole name, and `image` says whether a document shows it as an image. It answers null
for a reference that names no asset. `context.assets.imageUrl(ref)` answers an address an `<img>`
shows that image at, read from the graph as the editor reads the images it draws, and decrypted in a
synced graph. The address lasts while the graph is open. It answers null for a file that is not an
image, and for an image that cannot be read just now.

`context.assets.viewImages({ refs, start })` shows the images that `refs` name in the Client's
Lightbox, the dialog a picture's **View larger** opens in a document. Each image is shown as large
as the window allows, under the name `describe` gives it, over whatever is open, a dialog of the
extension's own included. With more than one image, Previous and Next (and the arrow keys) step
through them in the order of `refs` and stop at either end. The Lightbox opens on `start`, or on the
first image when `start` is left out or is not among them. A reference that names no image is left
out, and nothing opens when none does. Esc, the close button or a click outside the picture closes
it, and the keyboard returns to the element that had it. It resolves once the Lightbox closes. One
Lightbox is open at a time.

```ts
thumbnail.addEventListener('click', () => void context.assets.viewImages({ refs: taskAssets, start: ref }))
```

### Icons

`context.icons.svg(name)` draws one of the extension's own icons or one of the Client's, as markup the
Client trusts. The Client's icons, which every `icon` field may name too, are `alias`, `align-center`, `align-left`, `align-right`, `archive`, `arrow-left`, `arrow-right`, `backlinks`, `bold`, `book`, `bookmark`, `bullet`, `calendar`, `calendar-days`, `caret-end`, `caret-start`, `check`, `clock`, `close`, `code`, `compass`, `connector`, `copy`, `cut`, `download`, `duplicate`, `ebook-back`, `ebook-read-aloud`, `ebook-text-size`, `file-audio`, `file-other`, `file-text`, `file-video`, `filter`, `fit`, `flag`, `fold`, `folder`, `folder-open`, `frontmatter`, `git`, `git-commit`, `git-off`, `git-stage`, `git-unstage`, `globe`, `go-to-file`, `graph`, `grid`, `grip`, `headless-client`, `hide`, `highlight`, `hourglass`, `image`, `import`, `indent`, `italic`, `keyboard`, `lasso`, `library`, `line-curved`, `line-dashed`, `list`, `lock`, `lock-off`, `lock-open`, `mindmap`, `more`, `move`, `move-down`, `move-up`, `new-file`, `new-folder`, `new-page`, `node-child`, `node-icon`, `node-sibling`, `open-external`, `outdent`, `page`, `pageless`, `pane-below`, `pane-right`, `paste`, `pdf`, `pdf-eraser`, `pdf-full-screen-exit`, `pdf-hand`, `pdf-highlighter`, `pdf-note`, `pdf-page-next`, `pdf-page-previous`, `pdf-pen`, `pdf-print`, `pdf-save`, `pdf-select`, `pdf-signature`, `pin`, `pin-off`, `plus`, `quick-notes`, `redo`, `refresh`, `rename`, `reset`, `rotate-cw`, `save`, `save-all`, `search`, `select`, `settings`, `share`, `sidebar-left`, `sidebar-right`, `slash`, `spell-check`, `star`, `table`, `table-add-column`, `table-add-row`, `table-format`, `table-remove-column`, `table-remove-row`, `tag`, `task`, `task-reference`, `template`, `text-lines`, `to-back`, `to-front`, `today`, `todays-journal`, `tomorrow`, `trash`, `tree-closed`, `undo`, `versions`, `view-larger`, `wikilink-close`, `wikilink-open`, `yesterday`, `zoom-in`, `zoom-out`. An
icon may be added in a later release, never taken away. An unknown name draws a small dot.

### Settings sections

The main module can export `settingsSections`, for settings that need more than the fields a
manifest declares, such as a list of accounts with a button that connects one. Each section has an
`id`, a `tab` and a `mount(element, context)` that draws it. The context holds the extension's
settings, its records kept with the person, signing in, the theme and `notify`, and nothing from a
graph.

```ts
export const settingsSections: SettingsSection[] = [{ id: 'hello.accounts', tab: 'extension', mount: drawAccounts }]
```

`tab: 'extension'` draws the section under the extension's own entry in Settings and Extensions,
beside its declared settings, and `tab: 'agents'` in the Agents tab. The Client draws an extension's
sections in a graph's settings while the extension runs there. An extension's code is loaded only
once a graph opens, so its sections are not drawn on the Graphs page.

### Dialogs

`context.dialogs.prompt(options)` asks for one line of text in a dialog the Client draws. Its
`validate` function can refuse an answer by returning a message, and the dialog stays open with the
text kept. It resolves to the text, trimmed, or undefined when the person cancels. The dialog names
the extension, and shows every string it is given as text.

`context.dialogs.choose(options)` asks for one of a list of `choices`, picked from a dropdown and
confirmed. `submitLabel` can be a function of the value picked, so the button says what confirming
will do. It resolves to the picked choice's `value`, or undefined when the person cancels.

`context.dialogs.pickDate({ anchor, value, label })` opens the calendar the document editor's Date
Picker shows, beside the element `anchor`, on the day `value` names (`YYYY-MM-DD`) or on today.
Arrow keys move a day or a week and Page Up and Page Down a month. Enter or a click picks a day.
Esc, Tab or a click elsewhere closes the calendar. It resolves to the day as `YYYY-MM-DD`, or
undefined when it was closed without one, and the keyboard returns to `anchor` after Enter or Esc.
`label` is what a screen reader announces for the calendar. One calendar is open at a time, and
asking again with the same `anchor` closes it, so the button that opens it also closes it.

```ts
button.addEventListener('click', async () => {
    const day = await context.dialogs.pickDate({ anchor: button, value: sowing, label: 'Sowing date' })
    if (day) sowing = day
})
```

### Frames

`context.embeds.frame({ src, title })` builds a frame showing a page from a host the Client allows,
and throws for any other host. `context.embeds.frameHosts` lists the hosts: the video players of
YouTube (`www.youtube-nocookie.com`) and Vimeo (`player.vimeo.com`).

### Views

A View is the content of a tab. The manifest declares each View kind, and the extension supplies it
with `context.views.register(kind, view)` as the graph opens.

```json
"views": [
    {
        "kind": "hello.board",
        "title": "Board: {target}",
        "region": "main",
        "address": { "segment": "board", "target": "concept" }
    }
]
```

`kind` starts with the extension's id. `{target}` in the title stands for the View's target, here a
concept. `region` is where the kind opens: `main`, `left-sidebar` or `right-sidebar`. A kind with
one View per graph gives a fixed `target` instead.

An `address` gives the View a URL. For an extension from the Extension Directory, the URL is
`/graph/<where>/<name>/x/<extension id>/<segment>`, followed by the concept when `target` is `concept`. A link
to it opens the View. On a device without the extension, it opens a page that names the extension
and offers to install it, if the directory lists it.

`"favourite": true` lets a person add the View to their Favourites from its tab's menu, and open it
again from the Explorer, where its row shows the tab's title and icon. It needs `region`
`main`, an `address`, and either a fixed `target` or an address whose `target` is `concept`. A
favourite of a View about a concept follows the concept when it is renamed. An older Client ignores
the key.

`context.layout.openView({ kind, target })` opens a View. `context.layout.isDesktop()` says whether
the desktop layout is showing, which it is at 1024 pixels wide and more. `context.layout.isDraft(concept)`
(Proposed) says whether an editor shows the concept as a draft: nothing is written for it until
something is typed there, so a document read of it fails until then, and an extension can say why.
`context.layout.closeView({ kind, target })` (Proposed) closes one of the extension's own Views
where it is open, as its tab's close button does, and does nothing for another extension's kind.

A View kind can live in a Sidebar from the moment a graph opens, beside the Client's own Sidebar
Views, with `"resident": { "sidebar": "primary" }` (or `"secondary"`, and `"desktopOnly": true` for
the desktop alone). The Primary Sidebar's Views are chosen from a column of icons, the Activity Bar,
so give a View that starts there an `icon`: without one the Client draws the first letter of its
title. The Secondary Sidebar's Views are tabs. A person can move the View to the other Sidebar, reorder
it and hide it, and that choice takes precedence over the manifest. `context.layout.reveal(kind)`
brings it to the front of its Sidebar, wherever the person has put it.

Name the Command that does that as `"command"` of the `resident`, and bind a shortcut to it. The Client
asks before it closes or hides a Sidebar View, and names that shortcut as the way to re-open it. With
no shortcut it says where the View is listed. An older Client ignores `command`.

A Client older than `sidebar` reads `"side"` in its place (`"left"` or `"right"`), and a Client that
knows `sidebar` reads `side` only when `sidebar` is absent, `left` as primary and `right` as
secondary. Give both to run on either.

## Running in frames

An extension whose manifest says `"isolation": "frames"` runs in frames of its own. Its code has
no access to the page, and reaches EtherPK only through the `context` it is given, which works by
message. The Graph View runs this way.

```json
"etherpk": {
    "id": "meadow",
    "main": "./dist/main.js",
    "styles": ["./dist/main.css"],
    "isolation": "frames",
    "hosts": ["https://api.example.com"],
    "permissions": ["documents.read"]
}
```

- **One module file.** `main` is one ES module with everything it uses bundled in, and no chunk
  loaded later. EtherPK hands the file's text to each frame.
- **The same module runs in several frames.** A hidden frame runs `activate` for the extension's
  Commands, menu rows and listeners. Each View, fence widget, Journal Panel and settings section is
  drawn in a frame of its own, which runs `activate` too and then the one `mount` it is there for,
  on that frame's `<body>`. What `activate` adds for the whole extension is added once.
  `context.part` says which part the code runs as.
- **The parts share no memory.** A variable a Command sets is not there for a View to read. Use
  `context.shared` for values while the graph is open, or `context.storage` and `context.records`.
- **Declare the hosts you connect to and what you ask to do.** A `fetch` to a host the manifest
  does not name fails, and `auth.authorize` opens only an address at one. A member that needs a
  permission the manifest does not name is refused, with words that name the permission. A host
  that names EtherPK's own site is left out.
- **Names of documents need `documents.read`.** Without it, `layout.activeDocument()` answers
  `null`, `concepts.canonicalName` is refused, and so is a listener of `document:active-changed`,
  `concept:renamed` or `document:deleted`.
- **Only the extension's own Commands.** `commands.execute`, and a row or button's `command`, run
  the extension's own Commands and those `CLIENT_COMMANDS` names, never another extension's.
- **Some things wait for a press.** A question in EtherPK's dialog (`dialogs.prompt`,
  `dialogs.choose`), a new video player, a window, a link and the clipboard happen only straight
  after the person presses something.
- **Calls carry data.** Text, numbers, true and false, lists, plain objects and bytes. A `Date`, a
  `Map`, a `Set` or an object of a class is refused, with words that say so.

Type the context as `FramedExtensionContext`. These differ from an extension in the page:

| In the page | In frames |
| --- | --- |
| `editor.insertBlock`, a fence's `edit`, `remove` and `takeFocus` answer true or false | They answer a promise of it |
| `concepts.canonicalName`, `index.allConcepts` and `documents.formatGuide` answer at once | They answer a promise |
| A menu row's `when`, `label` and `detail` may be functions | They are text (below) |
| A fence's `fromPaste` is a function | It names the links the fence takes (below) |
| `embeds.frame` hands the extension a player's frame | A fence asks EtherPK to show the player (below) |
| A prompt's `validate` is a function | It names the links a right answer is one of: `validate: { links, message }` |
| A fence's `remove()` answers, and the widget carries on | The widget's frame goes with the fence, so `remove({ notice })` names what the person is then told |
| A link opens where its `href` says | A link opens in a new tab, at a host the manifest names (below) |
| `editor.openPanel` takes a `mount` | It names content registered with `inlinePanels.register` (below) |

`settings.get`, `storage.get`, `personStorage.get`, `theme.isDark`, `layout.isDesktop`,
`layout.activeDocument` and `concepts.key` answer at once in frames as they do in the page.

Not available in frames: a fence's `identify`, and the Proposed parts.

**A frame that EtherPK moves starts again.** A browser loads a frame's page again when the frame is
moved in the page, as the editor moves an inline panel to another line. EtherPK then runs the extension's code in it again and calls the part's `mount`
again, with the same props. What must outlast that goes in `context.shared`, `context.storage` or
`context.records`, never in a variable.

### Windows

A frame is only as large as what it draws: a Journal Panel's is as tall as the panel. For a dialog
or an editor, ask EtherPK for a window. Register its content in `activate`, by a name starting with
the extension's id, and open it from any part:

```js
context.windows.register('meadow.bed', {
    mount(host, props) {
        // props.data is what the opener handed over. props.close(result) closes the window.
        return { destroy() {} }
    },
})

const shown = context.layout.openWindow({ title: 'Flower bed', size: 'dialog', window: 'meadow.bed', data: { flower: 'daisy' } })
const result = await shown.closed
```

EtherPK draws the window's heading and close button, and the content runs in a frame of its own,
so it shares no memory with the part that opened it: `data` and `result` are data. A window opens
only straight after a press, and one at a time. Content that must ask before it is closed, as an
editor with changes does, calls `props.onCloseRequest(handler)`: EtherPK's close button, Escape
and Back then call the handler, which closes the window when it may go.

### Inline panels

A panel beneath a line of a document, which is not part of the document's text. Register its
content in `activate`, by a name starting with the extension's id, and open it from a Command:

```js
context.inlinePanels.register('meadow.notes', {
    mount(host, props) {
        // props.data is what the opener handed over, and props.document the panel's document.
        // props.insertBlock(text) and props.outline() answer a promise. props.resize(height), props.close().
        return { destroy() {} }
    },
})

const shown = context.editor.openPanel({ panel: 'meadow.notes', height: 240, at: 'caret-or-end', data: { topic: 'fruit' } })
const reason = await shown.closed
```

`closed` resolves with `unavailable` where the document can hold no panel, such as a Protected
Document, and with `closed` otherwise. `props.insertBlock` needs the permission `documents.write`,
and `props.outline` needs `documents.read`. Putting a block in moves the panel under the block, so
its frame starts again (above).

### The clipboard

`context.clipboard.writeText(text)` puts text on the clipboard, straight after a press, for an
extension whose manifest names `"clipboard.write"`. A frame cannot write to the clipboard itself.

### Links

A frame cannot open a tab or go to another page. EtherPK opens a link for it: an ordinary
`<a href="https://…">`, when pressed, opens in a new browser tab where its site is a host the
manifest names. `context.layout.openLink(href)` does the same from a button's handler, and only
straight after a press. A link to any other site is not opened. EtherPK tells the person so, with a
button that copies the link.

### A fence's pasted links and its video player

A link pasted on a line of its own can become a fence holding it. EtherPK decides at the moment of
the paste, so a fence in frames names the links it takes, and the extension is told of no paste:

```js
context.editor.registerFence('meadow', widget, {
    fromPaste: { links: ['https://video.example.com/watch', 'https://clip.example/'] },
})
```

Each entry is an https address read as a site and the start of a path. The first one above takes
`https://video.example.com/watch?v=…` and leaves `https://video.example.com/about` as a link. A
path may hold `{digits}` where a number goes: `"https://clip.example/{digits}"` takes
`https://clip.example/9` and leaves `https://clip.example/about`. The pasted link is the fence's
one body line.

A frame cannot hold a video player. A fence's widget asks EtherPK to show one above it:

```js
await fence.showPlayer({ src: 'https://www.youtube-nocookie.com/embed/…', title: 'Garden video', height: 405, maxWidth: 720 })
fence.resized() // the widget's `height` now counts the player
await fence.hidePlayer()
```

EtherPK shows a player only for one video at a host `context.embeds.frameHosts` names, and
`showPlayer` rejects for any other address. A new player shows only straight after a press; asking
again for the player already showing sizes it, at any time. The widget keeps drawing what goes under
the player.

### Conditions and words as text

A menu row's `when` is text that EtherPK reads once, when the row is added. Nothing of the
extension runs when a menu opens.

```js
context.contextMenu.register({
    id: 'meadow.show',
    label: 'Show {concept} in the meadow',
    command: 'meadow.show',
    when: "(kind == 'document-tab' || kind == 'wikilink') && concept && meadow.open",
})
context.conditions.set('meadow.open', true)
```

- A name is a fact. `'text'`, a number, `true` and `false` are themselves. `==` and `!=` compare
  them, and `!`, `&&`, `||` and brackets join them. A fact nobody set is not true.
- A Context Menu target's facts are `kind`, `concept`, `vertical`, `task` and `desktop`. The `/`
  menu's are `inTable`, `tableInsertable`, `bodyWritable`, `protectedDocument`, `blockAtCaret`,
  `conceptAtCaret`, `conceptsAtCaret` and `desktop`.
- `context.conditions.set` sets a fact of the extension's own, named under its id.
- Words hold a fact's name in braces.

`declaredCondition` and `declaredText` read a condition and words as EtherPK does, for an
extension's own tests. An extension in the page may declare its rows the same way.

### What a frame is like

- **A stylesheet's `@media` width is the frame's own.** Ask `context.layout.isDesktop()` whether
  the window is a desktop's.
- **The `--gk-*` tokens, the theme and EtherPK's controls are there**, as in a shadow root.
- **A fence's `height` is asked in the fence's own frame.** EtherPK keeps the last answer, so the
  first time a fence is drawn it may change height once.
- **A key chord the extension does not use reaches EtherPK**, so Alt+J works with the keyboard in a
  View. Call `preventDefault` on a chord the extension uses itself.

## Styles

The manifest's `styles` are the extension's stylesheets. In frames, they style the extension's own
frames. The rest of this section is for an extension that comes with EtherPK and runs in the page. By
default, each widget and View such an extension draws is mounted in a shadow root with its styles, so
the extension's styles and the Client's stay apart.

Some libraries can't run in a shadow root. An extension that uses one can set
`"isolation": "page"` to mount in the page instead. Then every rule in its stylesheets must style
only elements with a class that starts with the extension's id, or elements inside one. The Client
refuses any other stylesheet. The colours of the Client's theme are CSS variables (`--gk-*`) that
reach into a shadow root as well, so an extension can follow the light and dark themes either way.
An extension's stylesheet can't register one of them with `@property`.

Either way, the shadow root and the check keep styles apart, and nothing more. They don't limit
what the extension's code can do in the page.

## Controls

The Client draws its own buttons, fields, links and menus with a set of classes, and gives the same
stylesheet to every shadow root an extension draws in, ahead of the extension's own stylesheets. An
extension mounted in the page has it from the Client's own stylesheet. So an element with one of
these classes looks like the Client's control, in the light and dark themes alike, and keeps
looking like it as the Client changes. The classes are Stable, and the Client has them from
EtherPK 0.14.0. The stylesheet is in this package as `controls.css`, for reference and for an
extension's own tests.

| Class | Use it on |
| --- | --- |
| `gk-button` | A `<button>` or `<a>`, as the Client's everyday button: a thin border, filled faintly on hover. |
| `gk-button--primary` | With `gk-button`, the one main action of a form or dialog. |
| `gk-button--danger` | With `gk-button`, an action that removes or ends something. |
| `gk-button--quiet` | With `gk-button`, a button with no border, in a toolbar or beside other text. |
| `gk-button--emphasis` | With `gk-button`, the one action a page most wants taken, in emerald. Use it rarely: a plan to choose on a pricing page. |
| `gk-button--small` | With `gk-button`, a button in a toolbar or on a row of controls, 30px tall, as a small field is. |
| `gk-button--raised` | With `gk-button` or `gk-icon-button`, a button over content such as a map, a picture or code: a solid surface and a small shadow. |
| `gk-icon-button` | A square button holding only an icon. Give it an `aria-label`. |
| `gk-link` | A `<button>` or `<a>` that reads as a link: the accent colour, underlined. |
| `gk-field` | An element holding a field's label, its control and any hint or error, stacked. |
| `gk-label` | A field's `<label>`. |
| `gk-hint` | Help text under a field. |
| `gk-error` | An error under a field. Set `aria-invalid="true"` on the control too. |
| `gk-input` | An `<input>` or `<textarea>`, the full width of its column. A field and a select have the same fill, border and height. |
| `gk-select` | A `<select>`. Where the browser can, it draws the option list in the menu's colours, with `<optgroup>` labels and a tick on the chosen option. Elsewhere it shows the browser's own list. |
| `gk-input--small`, `gk-select--small` | With `gk-input` or `gk-select`, a field or a select in a toolbar or on a row of controls, 30px tall. |
| `gk-checkbox` | An `<input type="checkbox">`. |
| `gk-menu` | A list of actions, such as a menu a button opens. |
| `gk-menu-item` | A row of a `gk-menu`. |
| `gk-menu-item--danger` | With `gk-menu-item`, a row that removes something. |
| `gk-menu-separator` | A rule between groups of rows in a `gk-menu`. |

A disabled control (`disabled`, or `aria-disabled="true"`) recedes by colour. A toggle button with
`aria-pressed="true"` is drawn as the primary button while it is on. On a touch screen buttons,
fields and menu rows are at least 44px tall.

```ts
const save = document.createElement('button')
save.className = 'gk-button gk-button--primary'
save.textContent = 'Save'
```

The rules are in the `components` cascade layer, after the layer order Tailwind v4 uses
(`properties`, `theme`, `base`, `components`, `utilities`). So Tailwind's utilities can adjust a control
(`gk-button w-full`), and Tailwind's preflight doesn't undo one. A rule of yours outside any layer
wins over every layered rule, so keep element resets such as `button { color: inherit }` in
`@layer base`, or they will override the controls.

## Writing to the page

The Client enforces
[Trusted Types](https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API), and extension
code runs under them.

- **Write no HTML.** Build elements with the DOM (`createElement`, `createElementNS`,
  `textContent`). A string written to an HTML sink such as `innerHTML` is sanitized by the Client's
  default policy, which may remove what you wrote.
- **An extension can't create a Trusted Types policy.** The Client's Content Security Policy names
  the policies it allows, and each one belongs to the Client or to a library it ships.
- **Icons come from the manifest.** The Client sanitizes the icons a manifest declares as SVG, so
  they can hold only SVG.

## Proposed parts

`contributions` reaches the Client's own registries by kind. Only the extensions that come with
EtherPK may use it, and it stays Proposed for good: its kinds and their values are the Client's
internals, which change between releases, and through it one extension could take another's
entries. Where an extension from another Publisher needs what a registry gives, the Client adds a
checked part for it, as it did for fences and Journal Panels.

An inline panel's `lineText()`, the text of the bullet the panel opened on, is Proposed while
Agent Chat is its only user, and becomes Stable when an extension from another Publisher needs it.

## Trying an extension

To try an extension, build it, and start a development copy of the EtherPK Client with the
extension's folder named in `ETHERPK_DEV_EXTENSIONS`. Separate several folders with commas. The
Client loads each one as it loads the extensions it comes with, and one with the same id replaces
it. An extension loaded this way gets what a Directory release gets, unless it stands in for one that
comes with EtherPK: it must run in frames, and it has the Stable part alone, so a Proposed part it
calls fails while you test.

```bash
ETHERPK_DEV_EXTENSIONS=/path/to/my-extension pnpm dev
```

[The EtherPK Client repository](https://github.com/appsoftwareltd/etherpk-client) says how to run
the Client.

## Listing an extension

The [Extension Directory](https://github.com/appsoftwareltd/etherpk-extension-directory) lists the
extensions people can install from inside EtherPK. Each release is a pull request there. It is
rebuilt from its tagged source and compared with its npm package, and a person reviews it before it
is listed. Installed extensions update by themselves to the newest listed release the person's
EtherPK can run. The directory's contributing guide says what a release needs, including the size
limits. Publish the tarball `npm pack` makes: `pnpm publish` rewrites `package.json` as it packs,
and then the published package no longer matches the rebuild.

## Licence

MIT.
