/**
 * The app's icon vocabulary: 16×16 line drawings on a `0 0 16 16` viewBox, stroked in
 * `currentColor` so they take the colour of whatever they sit in.
 *
 * One table, because there were two — the [[Command Bar]]'s and the slash menu's, drifting
 * apart with `image` defined identically in both and nothing keeping them that way. A third
 * consumer (the [[Asset Reference]] action icons) is what made that worth fixing rather than
 * copying again.
 *
 * Icons are **inline SVG rather than Unicode glyphs**. The bin character has no text
 * presentation at all, so it renders as a colour emoji at a size and weight nothing else on
 * the row shares — and only where an emoji font is installed; the arrows default to emoji
 * presentation on most platforms too. A glyph would also inherit the editor's font metrics,
 * which is precisely what an icon beside a content column must not do.
 *
 * The markup here is in-repo constant text, never user or document content, which is what
 * makes rendering it with `{@html}` (and `innerHTML` in the CodeMirror widgets) safe. Under the
 * Client's Trusted Types policy (ADR 0130) this module alone makes it trusted markup, through
 * `etherpk-icons`, which passes it as it is. The icons extensions add (`registerIcons`) are not
 * text in this repository, so DOMPurify cleans each of those instead.
 *
 * A few icons are Heroicons (MIT) instead, kept on their own 24-unit grid with their paths copied
 * verbatim from the package's `24/outline/<name>.svg` (`HEROICON_PATHS`), so either can be
 * checked against the other.
 */

import { sanitizedIconMarkup, trustedIconMarkup, type TrustedMarkup } from '#lib/security/trusted-types.js'

/**
 * The Sidebar toggle's glyph: a panel with a filled rail on one side, on a 20-unit grid. One
 * drawing for the toggles themselves (`SidebarToggleIcon.svelte`) and for the table's
 * `sidebar-left` and `sidebar-right`, so a menu row that moves a Sidebar shows the toggle's picture.
 */
export const SIDEBAR_GLYPH = {
    left: 'M3 4.5A1.5 1.5 0 0 1 4.5 3h11A1.5 1.5 0 0 1 17 4.5v11A1.5 1.5 0 0 1 15.5 17h-11A1.5 1.5 0 0 1 3 15.5v-11ZM8 4.5v11H15.5v-11H8Z',
    right: 'M17 4.5A1.5 1.5 0 0 0 15.5 3h-11A1.5 1.5 0 0 0 3 4.5v11A1.5 1.5 0 0 0 4.5 17h11A1.5 1.5 0 0 0 17 15.5v-11ZM12 4.5v11H4.5v-11H12Z',
} as const

/** The toggle's glyph on the table's 16-unit grid: filled, as the toggle draws it. */
const sidebarGlyph = (side: 'left' | 'right') => `<g transform="scale(0.8)" fill="currentColor" stroke="none"><path d="${SIDEBAR_GLYPH[side]}"/></g>`

/** Inner markup for each named icon; `default` is the fallback for an unknown name. */
export const ICON_PATHS: Record<string, string> = {
    // Command Bar
    slash: '<path d="M10 3 6 13"/>',
    'wikilink-open':
        '<text x="8" y="11.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="ui-monospace, monospace" font-size="10" font-weight="700">[[</text>',
    'wikilink-close':
        '<text x="8" y="11.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="ui-monospace, monospace" font-size="10" font-weight="700">]]</text>',
    indent: '<path d="M2.5 4h11M7 8h6.5M7 12h6.5M2.5 7.2 4.8 8 2.5 8.8z" fill="currentColor" stroke="none"/><path d="M2.5 4h11"/><path d="M7 8h6.5M7 12h6.5"/>',
    outdent: '<path d="M2.5 4h11M2.5 8h6.5M2.5 12h6.5M6.3 7.2 4 8l2.3 0.8z" fill="currentColor" stroke="none"/><path d="M2.5 4h11"/><path d="M2.5 8h6.5M2.5 12h6.5"/>',
    'move-up': '<path d="M8 12.5V3.5M4.5 7 8 3.5 11.5 7"/>',
    'move-down': '<path d="M8 3.5v9M4.5 9 8 12.5 11.5 9"/>',
    /** An arrow pointing left: back one step through the window's history (the toolbar's Back). */
    'arrow-left': '<path d="M12.5 8h-9M7 4.5 3.5 8 7 11.5"/>',
    /** The same arrow pointing right: forward one step (the toolbar's Forward). */
    'arrow-right': '<path d="M3.5 8h9M9 4.5 12.5 8 9 11.5"/>',
    /** A filled dot, as the editor draws a bullet: the bullet toggle. Larger than the `default` dot. */
    bullet: '<circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/>',
    task: '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><path d="M5.5 8 7.3 10 10.5 5.8"/>',
    /** Two arrows chasing round a circle: put it back the way it started (Reset workspace). */
    reset: '<path d="M13 8a5 5 0 0 1-8.7 3.4M3 8a5 5 0 0 1 8.7-3.4"/><path d="M11.7 2v2.6H9.1M4.3 14v-2.6h2.6"/>',
    /** "abc" over a tick: the spell check preference (its Command Menu rows). */
    'spell-check': '<text x="8" y="7.5" text-anchor="middle" fill="currentColor" stroke="none" font-family="ui-sans-serif, system-ui, sans-serif" font-size="7" font-weight="700">abc</text><path d="M4.5 11.5 7 14l4.5-4.5"/>',
    /** Two branches, one parting from the other: the Git View. */
    git: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 2.5-2.5 2.5-5 3.2"/>',
    /** The same with a line through it: the folder is not a Git repository. */
    'git-off': '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 2.5-2.5 2.5-5 3.2"/><path d="M2 14 14 2"/>',
    /** A dot on a line: a commit, and the Commit History. */
    'git-commit': '<circle cx="8" cy="8" r="2.5"/><path d="M1.5 8h4M10.5 8h4"/>',
    /** Stage, and take it back. */
    'git-stage': '<path d="M8 3.5v9M3.5 8h9"/>',
    'git-unstage': '<path d="M3.5 8h9"/>',
    fold: '<path d="M4 6 8 10 12 6"/>',
    /** An arrow curling back to the left: take the last step back. */
    undo: '<path d="M3.5 6.5h6.5a3 3 0 0 1 0 6H7"/><path d="M6 4 3.5 6.5 6 9"/>',
    /** The same arrow curling forward to the right: put the undone step back. */
    redo: '<path d="M12.5 6.5H6a3 3 0 0 0 0 6h3"/><path d="M10 4l2.5 2.5L10 9"/>',
    'zoom-in': '<circle cx="7" cy="7" r="4"/><path d="M10 10 14 14M5 7h4M7 5v4"/>',
    'zoom-out': '<circle cx="7" cy="7" r="4"/><path d="M10 10 14 14M5 7h4"/>',

    // Slash menu
    /**
     * A calendar with today's dot. The Client's own Today row draws `todays-journal` now, the page
     * its link opens; this one stays for an extension that names it (ADR 0120: none is taken away).
     */
    today: '<rect x="2.5" y="3" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v2M10.5 2v2"/><circle cx="8" cy="10" r="1.3" fill="currentColor" stroke="none"/>',
    calendar: '<rect x="2.5" y="3" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v2M10.5 2v2"/>',
    /** The calendar with a chevron pointing back a day: the Yesterday row. */
    yesterday: '<rect x="2.5" y="3" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v2M10.5 2v2"/><path d="M9 8.4 7.1 10.25 9 12.1"/>',
    /** The calendar with a chevron pointing on a day: the Tomorrow row. */
    tomorrow: '<rect x="2.5" y="3" width="11" height="11" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v2M10.5 2v2"/><path d="M7 8.4l1.9 1.85L7 12.1"/>',

    // The `#` menu: a task's priority, and its waiting, doing and cancelled states.
    flag: '<path d="M4 14V3h7l-1.5 2.5L11 8H4"/>',
    /** A clock face: time. A task's state in the `#` menu, and what was open recently (Recents). */
    clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.2"/>',
    /**
     * An egg timer with its sand run down: waiting on someone else (the unlock dialog, until another
     * device answers). Heroicons has no hourglass, so it is drawn here.
     */
    hourglass:
        '<path d="M3.5 2.5h9M3.5 13.5h9"/><path d="M4.5 2.5V4c0 2 2.9 2.6 2.9 4 0 1.4-2.9 2-2.9 4v1.5M11.5 2.5V4c0 2-2.9 2.6-2.9 4 0 1.4 2.9 2 2.9 4v1.5"/><path d="M6 12.6c.6-1.2 1.4-1.8 2-1.8s1.4.6 2 1.8z" fill="currentColor" stroke="none"/>',
    /** A label on a string: a Free Tag, a person's own word on a task. */
    tag: '<path d="M2.5 3.5a1 1 0 0 1 1-1h4.1a1 1 0 0 1 .7.3l5 5a1 1 0 0 1 0 1.4l-4.1 4.1a1 1 0 0 1-1.4 0l-5-5a1 1 0 0 1-.3-.7z"/><circle cx="5.5" cy="5.5" r="1" fill="currentColor" stroke="none"/>',

    /** An EBook, and the two tools only an EBook's tab has. */
    book: '<path d="M3 3.5c1.5-.7 3.500-.7 5 .5 1.500-1.200 3.500-1.200 5-.5v9.500c-1.500-.7-3.500-.7-5 .5-1.500-1.200-3.500-1.200-5-.5zM8 4v9.500"/>',
    'ebook-text-size': '<path d="M1.500 13 5 4l3.500 9M2.700 10h4.600M10 13l2.250-5.500L14.500 13M10.800 11h2.900"/>',
    'ebook-read-aloud': '<path d="M2.500 6v4h2.500l3.500 3V3L5 6zM11 5.500a3.500 3.500 0 0 1 0 5M12.500 3.500a6 6 0 0 1 0 9"/>',
    'ebook-back': '<path d="M6 3.500 2.500 7 6 10.500M2.500 7H10a3.500 3.500 0 0 1 0 7H8"/>',
    // A PDF, and the tools in its tab.
    pdf: '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4"/><path d="M5.5 12.5v-2.5h1a.75.75 0 0 1 0 1.5h-1M8.5 12.5V10h.5a1.25 1.25 0 0 1 0 2.5zM11.5 12.5V10h-.01"/>',
    /** A text caret, the shape a pointer takes over text: select text in a PDF. */
    /** A disk: keep what is here as a file (Save a copy). */
    'pdf-save': '<path d="M3 3.5a1 1 0 0 1 1-1h6.5l2.5 2.5v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M5.5 2.5V6h4V2.5M5 13.5V9.5h6v4"/>',
    /** A disk: save the file in front (ADR 0235). */
    save: '<path d="M3 3.5a1 1 0 0 1 1-1h6.5l2.5 2.5v7.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M5.5 2.5V6h4V2.5M5 13.5V9.5h6v4"/>',
    /** Two disks, one behind the other: save every file. */
    'save-all': '<path d="M5 5.5a1 1 0 0 1 1-1h5l2.5 2.5v6a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z"/><path d="M7.5 4.5v2.500h3.500V4.500M7 14.500v-3h5v3M3 11.500v-8a1 1 0 0 1 1-1h6"/>',
    /** Corners pointing in: come back from full screen. */
    'pdf-full-screen-exit': '<path d="M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5"/>',
    'pdf-select': '<path d="M5.5 2.5c1.5 0 2.5.6 2.5 2v7c0 1.400-1 2-2.500 2M10.500 2.500c-1.500 0-2.500.6-2.500 2v7c0 1.400 1 2 2.500 2M6 8h4"/>',
    'pdf-hand': '<path d="M12 7.33V4a1.33 1.33 0 0 0-2.67 0M9.33 6.67V2.67a1.33 1.33 0 0 0-2.67 0v1.33M6.67 7V4a1.33 1.33 0 0 0-2.67 0v5.33M12 5.33a1.33 1.33 0 1 1 2.67 0v4a5.33 5.33 0 0 1-5.33 5.33H8c-1.87 0-3-.57-3.99-1.56l-2.4-2.4a1.33 1.33 0 0 1 1.89-1.88L4.67 10"/>',
    'pdf-page-previous': '<path d="M10 3.5L5.5 8l4.5 4.5"/>',
    'pdf-page-next': '<path d="M6 3.5L10.5 8 6 12.5"/>',
    'pdf-pen': '<path d="M11 2.5l2.5 2.5-8 8L2.5 13.5 3 10.5z"/><path d="M9.5 4l2.5 2.5"/>',
    'pdf-highlighter': '<path d="M9.5 3l3.5 3.5-5.5 5.5H4v-3.5z"/><path d="M2.5 14h11"/>',
    'pdf-note': '<path d="M3 3h10v7.5L10 13.5H3z"/><path d="M10 13.5v-3h3M5.5 6h5M5.5 8.5h3"/>',
    'pdf-eraser': '<path d="M6 13.5h7.5M3 10.5l6.5-7 4 3.5-6 6.5H5.5z"/><path d="M6.5 7l4 3.5"/>',
    'pdf-signature': '<path d="M2.5 11c2-5 3.5-7.5 4.5-7.5s.5 4-1 7c1.5-2 2.5-2.5 3-2s0 2 1 2 1.5-1 2.5-1"/><path d="M2.5 13.5h11"/>',
    'pdf-print': '<path d="M4.5 6V2.5h7V6M4.5 11.5H3A1 1 0 0 1 2 10.5V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3.5a1 1 0 0 1-1 1h-1.5"/><path d="M4.5 9.5h7v4h-7z"/>',

    // The `[[` menu, a row per kind of name (a journal day is `calendar`).
    page: '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4"/>',
    alias: '<path d="M5 4v3.5a2 2 0 0 0 2 2h5"/><path d="M9.5 6.5l3 3-3 3"/>',
    /** A dashed page: a name things link to that has no page yet. */
    pageless: '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z" stroke-dasharray="2 1.5"/><path d="M8 8.5v3M6.5 10h3"/>',
    /** A circled plus: make a page by the name typed. */
    'new-page': '<circle cx="8" cy="8" r="6"/><path d="M8 5.5v5M5.5 8h5"/>',
    /** A page holding a pair of braces: a [[Template]], whose `{{variables}}` are filled in on a copy. */
    template:
        '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4"/><path d="M6.5 8.5c-.7 0-1 .3-1 1v.4c0 .4-.3.6-.7.6.4 0 .7.2.7.6v.4c0 .7.3 1 1 1M9.5 8.5c.7 0 1 .3 1 1v.4c0 .4.3.6.7.6-.4 0-.7.2-.7.6v.4c0 .7-.3 1-1 1"/>',

    table: '<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M2.5 6.5h11M2.5 9.5h11M6.5 6.5v6.5"/>',
    // Row and column edits, drawn so the four read differently at 18px on the Command Bar: a
    // two-row grid with a plus or a minus, the plus/minus beside the axis it acts on.
    'table-add-row': '<rect x="2.5" y="3" width="11" height="5.5" rx="1"/><path d="M2.5 6.5h11M6.5 3v5"/><path d="M6.5 12.5h3M8 11v3"/>',
    'table-remove-row': '<rect x="2.5" y="3" width="11" height="5.5" rx="1"/><path d="M2.5 6.5h11M6.5 3v5"/><path d="M6.5 12.5h3"/>',
    'table-add-column': '<rect x="2.5" y="3" width="6" height="10" rx="1"/><path d="M2.5 6.5h6M2.5 9.5h6"/><path d="M11 8h3M12.5 6.5v3"/>',
    'table-remove-column': '<rect x="2.5" y="3" width="6" height="10" rx="1"/><path d="M2.5 6.5h6M2.5 9.5h6"/><path d="M11 8h3"/>',
    'table-format': '<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M2.5 6.5h11M2.5 9.5h11"/>',
    /** A plain plus: add one more of what the control sits on (a row or a column of a table's grid). */
    plus: '<path d="M8 3.5v9M3.5 8h9"/>',
    // A column's alignment: three lines of text, flush left, centred or flush right.
    'align-left': '<path d="M3 4h10M3 8h6M3 12h8"/>',
    'align-center': '<path d="M3 4h10M5 8h6M4 12h8"/>',
    'align-right': '<path d="M3 4h10M7 8h6M5 12h8"/>',
    code: '<path d="M6 5.5 3 8l3 2.5M10 5.5 13 8l-3 2.5"/>',
    // A page with its header band: the block of keys at the top of a document.
    frontmatter: '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M3 6.5h10M5.2 4.5h3.3M5.2 9h5.6M5.2 11.3h3.6"/>',
    // Format Toggles (Command Menu → Format): a heavy B, a slanted I, and a marker pen's wash.
    bold: '<text x="8" y="12" text-anchor="middle" fill="currentColor" stroke="none" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11" font-weight="800">B</text>',
    italic: '<text x="8" y="12" text-anchor="middle" fill="currentColor" stroke="none" font-family="ui-serif, Georgia, serif" font-size="12" font-style="italic" font-weight="600">I</text>',
    highlight: '<path d="M3 13h10" stroke-width="2.5" opacity="0.5"/><path d="m5.5 10.5 5-6 1.5 1.5-5 6z"/><path d="m5.5 10.5-1 2 2.5-0.5"/>',
    image: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><circle cx="6" cy="6.5" r="1.2"/><path d="M3 11.5 6.5 8l2 2 2.5-2.5L13.5 11"/>',

    // Protection
    /** A closed padlock: this content is protected, and the key is not held. */
    lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V4.8a2.5 2.5 0 0 1 5 0V7"/>',
    /**
     * The same body with the shackle swung open: protected, and currently readable. Only the left
     * leg reaches the body and the arc lifts away to the right, so at 13px it reads as a different
     * shape from `lock` rather than the same one with a hairline gap — which is what the first
     * drawing was, and it was not telling anyone anything.
     */
    'lock-open': '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V4.6a2.6 2.6 0 0 1 5.1-.7"/>',

    /** The padlock struck through: take protection off this document for good (Remove protection). */
    'lock-off': '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V4.8a2.5 2.5 0 0 1 5 0V7"/><path d="M2.5 2.5l11 11"/>',
    /** A bar with an arrow running up to it: put the caret at the start of this line, or at its end. */
    'caret-start': '<path d="M3 3v10"/><path d="M13 8H6M8.5 5.5 6 8l2.5 2.5"/>',
    'caret-end': '<path d="M13 3v10"/><path d="M3 8h7M7.5 5.5 10 8l-2.5 2.5"/>',

    // Publishing
    /**
     * A globe: this document's text is on a website. On the tab of a document a published site
     * includes, on the Publish row, and on the row that goes to a page's web address.
     */
    globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c-2 2-2 9 0 11M8 2.5c2 2 2 9 0 11"/>',

    // Tabs
    /**
     * A drawing pin, seen from the side and tilted the way one sits in a board: this tab stays
     * put. Filled head so it still reads as a pin at 12px, where an outline collapses to a blob.
     */
    pin: '<path d="M6 2.5h4.5l-.8 3.2 2.3 2.3-.9.9H4.4l-.9-.9 2.3-2.3z" fill="currentColor" stroke="none"/><path d="M8 9v4.5"/>',
    /** The drawing pin struck through: let this tab go back among the others (Unpin tab). */
    'pin-off':
        '<path d="M6 2.5h4.5l-.8 3.2 2.3 2.3-.9.9H4.4l-.9-.9 2.3-2.3z" fill="currentColor" stroke="none"/><path d="M8 9v4.5"/><path d="M2.5 2.5l11 11"/>',
    /** A ribbon with a notched foot: a [[Bookmark]], which marks a line. */
    bookmark: '<path d="M4.5 2.5h7v11L8 10.6l-3.5 2.9z"/>',

    // Navigate
    /** A magnifying glass: search. */
    search: '<circle cx="6.8" cy="6.8" r="4"/><path d="M9.8 9.8 13.5 13.5"/>',

    // Asset Reference actions
    /** Arrow into a tray: save this file. */
    download: '<path d="M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10"/>',
    /**
     * A box with its lid on: put this away. Archive, on a task's menus and the Task Editor's button:
     * the task is kept, out of sight, where a bin would say it is gone.
     */
    archive: '<rect x="2" y="3" width="12" height="3" rx="0.8"/><path d="M3 6v6.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6M6.5 8.75h3"/>',
    /** A bin with a lid: destroy this. */
    trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .8h3.8a1 1 0 0 0 1-.8l.6-8.2M6.8 7v4M9.2 7v4"/>',
    /** A square in front of two others' corners: draw this in front of the rest. */
    'to-front': '<rect x="5.5" y="5.5" width="5" height="5" rx="1"/><path d="M3 6.5a1.2 1.2 0 0 1-1.2-1.2V3A1.2 1.2 0 0 1 3 1.8h2.3A1.2 1.2 0 0 1 6.5 3M9.5 13a1.2 1.2 0 0 0 1.2 1.2H13a1.2 1.2 0 0 0 1.2-1.2v-2.3A1.2 1.2 0 0 0 13 9.5"/>',
    /** Two squares with the corners of one behind them: draw this behind the rest. */
    'to-back': '<rect x="9.2" y="9.2" width="5" height="5" rx="1"/><rect x="1.8" y="1.8" width="5" height="5" rx="1"/><path d="M4.8 9.2v.8A1.2 1.2 0 0 0 6 11.2h.8M9.2 4.8h.8A1.2 1.2 0 0 1 11.2 6v.8"/>',
    /** A cross: close this. */
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',

    // A Plain Folder's file tree (ADR 0194).
    /** A closed folder: a directory of files, or a Plain Folder itself. */
    folder: '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
    /** A folder with its front tilted down: a directory shown open. */
    'folder-open': '<path d="M2 12V4.5a1 1 0 0 1 1-1h3l1.5 1.5H12a1 1 0 0 1 1 1V7"/><path d="M2 12l1.6-4.3A1 1 0 0 1 4.5 7H14l-1.7 5.3a1 1 0 0 1-1 .7H3a1 1 0 0 1-1-1z"/>',
    /** A folder holding a plus: create a directory here. */
    'new-folder': '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/><path d="M8 7.2v3.6M6.2 9h3.6"/>',
    /** A page holding a plus: create a file here. */
    'new-file': '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4M8 8.2v3.6M6.2 10h3.6"/>',
    /** A page with lines of text: a markdown or text file. */
    'file-text': '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4M6 9h4M6 11.5h4"/>',
    /** One arrow round a circle: read this again from where it is kept. */
    refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.560"/><path d="M13 2.5v3h-3"/>',
    /** A chevron pointing right: a directory, closed. */
    'tree-closed': '<path d="M6 4l4 4-4 4"/>',
    /** A page with a tick: go to a file by its name. */
    'go-to-file': '<path d="M4 2h5l4 4v8.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-12a.5.5 0 0 1 .5-.5z"/><path d="M9 2v4h4M6 10.2 7.5 11.7 10.2 8.7"/>',
    /** A frame split down the middle, an arrow in its right half: open this in the Pane to the right. */
    'pane-right': '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M8 3v10"/><path d="M9.6 8h2.6M10.9 6.7 12.2 8l-1.3 1.3"/>',
    /** A frame split across the middle, an arrow in its lower half: open this in the Pane below. */
    'pane-below': '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/><path d="M2.5 8h11"/><path d="M8 9.3v2.6M6.7 10.6 8 11.9l1.3-1.3"/>',
    /** Arrow leaving a frame: open this somewhere else. */
    'open-external': '<path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3"/>',
    /** Two sheets, one behind the other: put a copy of this on the clipboard. */
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>',
    /** A bare tick: that just happened. Swapped in for an action's own icon as its confirmation. */
    check: '<path d="M3.5 8.5 6.5 11.5 12.5 5"/>',
    /** A frame with an arrow curling clockwise over its corner: turn this picture a quarter turn. */
    'rotate-cw': '<rect x="2.5" y="6.5" width="7" height="7" rx="1"/><path d="M7 2.5h1.5a4 4 0 0 1 4 4v2"/><path d="M10.5 6.5l2 2 2-2"/>',

    // Sidebar
    /**
     * Three linked nodes: a knowledge graph. After the name of what is open on the workspace
     * toolbar, and after a graph's name on its Graphs page card (`KindIcons.svelte`), where it
     * says "this is a graph" beside the icon that says where the graph is kept.
     */
    graph: '<circle cx="4" cy="4.5" r="1.8"/><circle cx="12" cy="5.5" r="1.8"/><circle cx="7.5" cy="12" r="1.8"/><path d="M5.8 4.7 10.2 5.3M5 6.1l1.7 4.3M8.6 10.6l2.6-3.6"/>',
    /**
     * A compass: the Explorer, the View a person finds their way round a graph from (its calendar,
     * favourites and recent documents). On the Explorer's icon in the Activity Bar.
     */
    compass: '<circle cx="8" cy="8" r="5.6"/><path d="M10.4 5.6 9.2 9.2 5.6 10.4 6.8 6.8z"/>',
    /** A panel with its rail on the left, as the left Sidebar's toggle draws it: a Sidebar on the left. */
    'sidebar-left': sidebarGlyph('left'),
    /** The same panel with its rail on the right: a Sidebar on the right. */
    'sidebar-right': sidebarGlyph('right'),
    /**
     * A keyboard: the Keyboard shortcuts card. The picture the workspace toolbar's button had, on
     * this grid.
     */
    keyboard:
        '<rect x="1.5" y="3.5" width="13" height="9" rx="1.35"/><path d="M4 6h.01M6.33 6h.01M8.67 6h.01M11 6h.01M4 8h.01M6.33 8h.01M8.67 8h.01M11 8h.01M12 6h.01M12 8h.01M5.33 10h5.34"/>',
    /** Three dots in a row: a menu of further actions. */
    more: [3.5, 8, 12.5].map((x) => `<circle cx="${x}" cy="8" r="1.15" fill="currentColor" stroke="none"/>`).join(''),
    /** A pencil: rename. */
    rename: '<path d="M10.6 2.9 13.1 5.4 6 12.5l-3.1.6.6-3.1z"/><path d="M9.3 4.2 11.8 6.7"/>',
    /** Four arrows from the middle: move something to another place. */
    move: '<path d="M8 2.2v11.6M2.2 8h11.6M6.4 3.8 8 2.2l1.6 1.6M6.4 12.2 8 13.8l1.6-1.6M3.8 6.4 2.2 8l1.6 1.6M12.2 6.4 13.8 8l-1.6 1.6"/>',
    /** An arrow rising out of a tray: bring a file in. */
    import: '<path d="M8 10.5V2.8M5.2 5.6 8 2.8l2.8 2.8"/><path d="M2.8 10.2v3h10.4v-3"/>',
    /** Three lines: a list. */
    list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8"/><circle cx="2.8" cy="4" r=".9" fill="currentColor" stroke="none"/><circle cx="2.8" cy="8" r=".9" fill="currentColor" stroke="none"/><circle cx="2.8" cy="12" r=".9" fill="currentColor" stroke="none"/>',
    /**
     * Books on a shelf, two upright and one leaning on them: the Library, the View that lists
     * everything a graph holds. On its tab, its Explorer button and its Activity Bar shortcut.
     */
    library: '<rect x="2" y="2.5" width="2.8" height="11" rx=".6"/><rect x="5.8" y="2.5" width="2.8" height="11" rx=".6"/><path d="m9.9 4.5 2.4-.7 2.2 9.1-2.4.7z"/>',
    /** A box with two lines to two smaller boxes: a Mind Map, on its tab and its menu rows. */
    mindmap: '<rect x="1.5" y="6" width="5" height="4" rx="1"/><rect x="10.5" y="2" width="4" height="3.5" rx="1"/><rect x="10.5" y="10.5" width="4" height="3.5" rx="1"/><path d="M6.5 8c2 0 2-4.25 4-4.25M6.5 8c2 0 2 4.25 4 4.25"/>',
    /** An arrow pointer: the tool that picks and moves things on a canvas. */
    select: '<path d="M3.5 2.5 12.5 6.6 8.7 8.2 7.4 12.2z"/><path d="m9 8.6 3.6 3.6"/>',
    /** A loop with a trailing end: the lasso that picks pen lines by drawing round them. */
    lasso: '<path d="M8 2.5c3.2 0 5.5 1.5 5.5 3.5S11.200 9.500 8 9.500 2.500 8 2.500 6 4.800 2.500 8 2.500z"/><path d="M5.2 9.1c-1 .7-.9 2 .1 2.300.9.200 1.500-.6 1.200-1.300M5.300 11.400c.400.900.200 1.700-.500 2.300"/>',
    /** A dot joined by a curve to an arrow head: a Connector between two Nodes. */
    connector: '<circle cx="3.6" cy="12.2" r="1.5"/><path d="M5.1 11.600c3-.6 5.300-2.700 6.600-6.300"/><path d="m9.100 5.200 2.700-.400.900 2.600"/>',
    /** A line in dashes: a line drawn dashed, not solid. */
    'line-dashed': '<path d="M2 8h2.500M6.750 8h2.500M11.500 8H14"/>',
    /** A line that bows: a line drawn curved, not straight. */
    'line-curved': '<path d="M2.500 12.500C4 5 12 5 13.500 12.500"/>',
    /** A box with a plus to its right: a new Node under this one, which a map draws to its right. */
    'node-child': '<rect x="1.5" y="5.25" width="6.5" height="5.5" rx="1.2"/><path d="M10.500 8h4M12.500 6v4"/>',
    /** A triangle, a circle and a square: the icons a Node can carry. */
    'node-icon': '<path d="M8 2 10.9 6.900H5.100z"/><circle cx="4.5" cy="11.5" r="2.5"/><rect x="9" y="9" width="5" height="5" rx="1"/>',
    /** A box with a plus below it: a new Node after this one. */
    'node-sibling': '<rect x="3" y="1.5" width="10" height="5.500" rx="1.2"/><path d="M8 9.500v4.500M5.750 11.750h4.500"/>',
    /** Four squares: a grid of pictures. */
    grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
    /** Four corners: fit the whole picture in view. */
    fit: '<path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/>',
    /** Six dots: the grip of a row that can be dragged to reorder. */
    grip: [4, 8, 12]
        .flatMap((y) => [6, 10].map((x) => `<circle cx="${x}" cy="${y}" r="1" fill="currentColor" stroke="none"/>`))
        .join(''),
    default: '<circle cx="8" cy="8" r="2" fill="currentColor" stroke="none"/>',
}

/** Icons drawn on Heroicons' 24-unit grid: Heroicons 2.2.0 outline, each path copied verbatim but `todays-journal`'s, which says why. */
const HEROICON_PATHS: Record<string, string> = {
    /**
     * heroicons/outline `funnel`: narrow a list. Inside every filter box (`FilterInput.svelte`): the
     * Tasks View's and a Kanban Board's.
     */
    filter: '<path d="M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 0 1-.659 1.591l-5.432 5.432a2.25 2.25 0 0 0-.659 1.591v2.927a2.25 2.25 0 0 1-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 0 0-.659-1.591L3.659 7.409A2.25 2.25 0 0 1 3 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0 1 12 3Z"/>',
    /**
     * heroicons/outline `bolt`, a lightning flash: something done quickly. On the Explorer's
     * Quick notes button.
     */
    'quick-notes': '<path d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/>',
    /**
     * heroicons/outline `link`, a chain: the documents that link to this one. On the Backlinks
     * View's tab and the Show Backlinks row.
     */
    backlinks:
        '<path d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244"/>',
    /**
     * heroicons/outline `bars-3-bottom-left`, lines of text: start a new line at the end of a
     * document, the first of the two new line buttons (EndOfDocument.svelte).
     */
    'text-lines': '<path d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12"/>',
    /**
     * heroicons/outline `command-line`, a terminal window: the Headless Client, which runs on the
     * command line beside an agent. Before its heading in the Agents settings, beside Agent Chat's.
     */
    'headless-client':
        '<path d="m6.75 7.5 3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0 0 21 18V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v12a2.25 2.25 0 0 0 2.25 2.25Z"/>',
    /**
     * heroicons/outline `clipboard-document`: copy a [[Task Reference]] to hand a task to an
     * agent. At the bottom right of each [[Kanban Board]] card.
     */
    'task-reference':
        '<path d="M8.25 7.5V6.108c0-1.135.845-2.098 1.976-2.192.373-.03.748-.057 1.123-.08M15.75 18H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08M15.75 18.75v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5A3.375 3.375 0 0 0 6.375 7.5H5.25m11.9-3.664A2.251 2.251 0 0 0 15 2.25h-1.5a2.251 2.251 0 0 0-2.15 1.586m5.8 0c.065.21.1.433.1.664v.75h-6V4.5c0-.231.035-.454.1-.664M6.75 7.5H4.875c-.621 0-1.125.504-1.125 1.125v12c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V16.5a9 9 0 0 0-9-9Z"/>',
    /**
     * heroicons/outline `arrows-pointing-out`: show an image larger, in the [[Lightbox]]. First
     * among an image asset's actions (a selected picture's overlay, the trailing cluster, the Context Menu).
     */
    'view-larger':
        '<path d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15"/>',
    /**
     * heroicons/outline `cog-6-tooth`, a gear: the workspace's settings, on the Activity Bar's
     * Settings button.
     */
    settings:
        '<path d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.991a6.932 6.932 0 0 1 0-.255c.007-.38-.138-.751-.43-.992l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281Z"/><path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/>',
    /**
     * Today's [[Journal Entry]], where a graph opens: heroicons/outline `calendar` with its bottom
     * right corner left open, and in the gap a house adapted from heroicons/outline `home`. The one
     * drawing here that is not copied verbatim: the house is redrawn small in the calendar's own line,
     * since `home` scaled down draws half as heavy, and its door, which closes up at 20px, is left out.
     * The corner is opened as `calendar-events` opens it for its clock. On the Explorer's Today
     * button, the workspace toolbar's and the phone top bar's, and the slash menu's Today row, whose
     * link opens the same page.
     */
    'todays-journal':
        '<path d="M6.75 3v2.25M17.25 3v2.25M21 11.25V7.5a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 7.5v11.25A2.25 2.25 0 0 0 5.25 21h5.25M3 11.25A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25"/><path d="M12.75 16.5 17.625 11.625 22.5 16.5M14.25 15v6.75h6.75V15"/>',
    /**
     * heroicons/outline `star`: a [[Favourite]]. On a favourite's tab, before the Explorer's Favourites
     * heading, and on the rows that add and remove one.
     */
    star:
        '<path d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.602a.562.562 0 0 1 .321-.988l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z"/>',
    /**
     * heroicons/outline `calendar-days`, a month of days: the [[Journal Calendar]]. Before the Explorer's
     * Calendar heading. Today's journal is the single day (`todays-journal`).
     */
    'calendar-days':
        '<path d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5m-9-6h.008v.008H12v-.008ZM12 15h.008v.008H12V15Zm0 2.25h.008v.008H12v-.008ZM9.75 15h.008v.008H9.75V15Zm0 2.25h.008v.008H9.75v-.008ZM7.5 15h.008v.008H7.5V15Zm0 2.25h.008v.008H7.5v-.008Zm6.75-4.5h.008v.008h-.008v-.008Zm0 2.25h.008v.008h-.008V15Zm0 2.25h.008v.008h-.008v-.008Zm2.25-4.5h.008v.008H16.5v-.008Zm0 2.25h.008v.008H16.5V15Z"/>',
    /**
     * heroicons/outline `film`, a strip of film: a video file. On its row in the Library.
     */
    'file-video': '<path d="M3.375 19.5h17.25m-17.25 0a1.125 1.125 0 0 1-1.125-1.125M3.375 19.5h1.5C5.496 19.5 6 18.996 6 18.375m-3.75 0V5.625m0 12.75v-1.5c0-.621.504-1.125 1.125-1.125m18.375 2.625V5.625m0 12.75c0 .621-.504 1.125-1.125 1.125m1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125m0 3.75h-1.5A1.125 1.125 0 0 1 18 18.375M20.625 4.5H3.375m17.25 0c.621 0 1.125.504 1.125 1.125M20.625 4.5h-1.5C18.504 4.5 18 5.004 18 5.625m3.75 0v1.5c0 .621-.504 1.125-1.125 1.125M3.375 4.5c-.621 0-1.125.504-1.125 1.125M3.375 4.5h1.5C5.496 4.5 6 5.004 6 5.625m-3.75 0v1.5c0 .621.504 1.125 1.125 1.125m0 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125m1.5-3.75C5.496 8.25 6 7.746 6 7.125v-1.5M4.875 8.25C5.496 8.25 6 8.754 6 9.375v1.5m0-5.25v5.25m0-5.25C6 5.004 6.504 4.5 7.125 4.5h9.75c.621 0 1.125.504 1.125 1.125m1.125 2.625h1.5m-1.5 0A1.125 1.125 0 0 1 18 7.125v-1.5m1.125 2.625c-.621 0-1.125.504-1.125 1.125v1.5m2.625-2.625c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125M18 5.625v5.25M7.125 12h9.75m-9.75 0A1.125 1.125 0 0 1 6 10.875M7.125 12C6.504 12 6 12.504 6 13.125m0-2.25C6 11.496 5.496 12 4.875 12M18 10.875c0 .621-.504 1.125-1.125 1.125M18 10.875c0 .621.504 1.125 1.125 1.125m-2.25 0c.621 0 1.125.504 1.125 1.125m-12 5.25v-5.25m0 5.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125m-12 0v-1.5c0-.621-.504-1.125-1.125-1.125M18 18.375v-5.25m0 5.25v-1.5c0-.621.504-1.125 1.125-1.125M18 13.125v1.5c0 .621.504 1.125 1.125 1.125M18 13.125c0-.621.504-1.125 1.125-1.125M6 13.125v1.5c0 .621-.504 1.125-1.125 1.125M6 13.125C6 12.504 5.496 12 4.875 12m-1.5 0h1.5m-1.5 0c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125M19.125 12h1.5m0 0c.621 0 1.125.504 1.125 1.125v1.5c0 .621-.504 1.125-1.125 1.125m-17.25 0h1.5m14.25 0h1.5"/>',
    /**
     * heroicons/outline `musical-note`: an audio file. On its row in the Library.
     */
    'file-audio': '<path d="m9 9 10.5-3m0 6.553v3.75a2.25 2.25 0 0 1-1.632 2.163l-1.32.377a1.803 1.803 0 1 1-.99-3.467l2.31-.66a2.25 2.25 0 0 0 1.632-2.163Zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 0 1-1.632 2.163l-1.32.377a1.803 1.803 0 0 1-.99-3.467l2.31-.66A2.25 2.25 0 0 0 9 15.553Z"/>',
    /**
     * heroicons/outline `document`, a blank sheet with its corner folded: a file of a kind EtherPK
     * does not draw (an archive, a spreadsheet). On its row in the Library. A page of the graph is
     * `page`, and a text file `file-text`.
     */
    'file-other': '<path d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"/>',
    /**
     * heroicons/outline `rectangle-stack`, sheets one behind another: the earlier versions of a
     * document. On the Version history row.
     */
    versions:
        '<path d="M6 6.878V6a2.25 2.25 0 0 1 2.25-2.25h7.5A2.25 2.25 0 0 1 18 6v.878m-12 0c.235-.083.487-.128.75-.128h10.5c.263 0 .515.045.75.128m-12 0A2.25 2.25 0 0 0 4.5 9v.878m13.5-3A2.25 2.25 0 0 1 19.5 9v.878m0 0a2.246 2.246 0 0 0-.75-.128H5.25c-.263 0-.515.045-.75.128m15 0A2.25 2.25 0 0 1 21 12v6a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18v-6c0-.98.626-1.813 1.5-2.122"/>',
    /**
     * heroicons/outline `user-plus`, a person and a plus: give someone else access. On the Share this
     * graph row.
     */
    share:
        '<path d="M18 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM3 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 9.374 21c-2.331 0-4.512-.645-6.374-1.766Z"/>',
    /**
     * heroicons/outline `clipboard`: put what the clipboard holds here. On the Paste rows.
     */
    paste:
        '<path d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184"/>',
    /**
     * heroicons/outline `eye-slash`, an eye struck through: take this out of sight without closing
     * what it holds. On the Hide row of a Sidebar View's menu.
     */
    hide:
        '<path d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88"/>',
    /**
     * heroicons/outline `scissors`: move this to the clipboard. On the Cut block row.
     */
    cut:
        '<path d="m7.848 8.25 1.536.887M7.848 8.25a3 3 0 1 1-5.196-3 3 3 0 0 1 5.196 3Zm1.536.887a2.165 2.165 0 0 1 1.083 1.839c.005.351.054.695.14 1.024M9.384 9.137l2.077 1.199M7.848 15.75l1.536-.887m-1.536.887a3 3 0 1 1-5.196 3 3 3 0 0 1 5.196-3Zm1.536-.887a2.165 2.165 0 0 0 1.083-1.838c.005-.352.054-.695.14-1.025m-1.223 2.863 2.077-1.199m0-3.328a4.323 4.323 0 0 1 2.068-1.379l5.325-1.628a4.5 4.5 0 0 1 2.48-.044l.803.215-7.794 4.5m-2.882-1.664A4.33 4.33 0 0 0 10.607 12m3.736 0 7.794 4.5-.802.215a4.5 4.5 0 0 1-2.48-.043l-5.326-1.629a4.324 4.324 0 0 1-2.068-1.379M14.343 12l-2.882 1.664"/>',
    /**
     * heroicons/outline `square-2-stack`, a square in front of its twin: make a second one beside this.
     * On the Duplicate row of a block's menu.
     */
    duplicate:
        '<path d="M16.5 8.25V6a2.25 2.25 0 0 0-2.25-2.25H6A2.25 2.25 0 0 0 3.75 6v8.25A2.25 2.25 0 0 0 6 16.5h2.25m8.25-8.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-7.5A2.25 2.25 0 0 1 8.25 18v-1.5m8.25-8.25h-6a2.25 2.25 0 0 0-2.25 2.25v6"/>',
}

export interface IconOptions {
    /** Rendered size in px, square. Defaults to 16. */
    size?: number
    /** Stroke width. Defaults to 1.4. */
    strokeWidth?: number
    /** Accessible label. Omitted ⇒ the icon is marked decorative (`aria-hidden`). */
    label?: string
}

/**
 * Icons extensions' manifests add (ADR 0121), each under `<extension id>.<name>`, drawn on the
 * table's 16-unit grid. Kept apart from the table so an extension can never redraw one of the
 * Client's icons.
 */
const EXTENSION_ICONS = new Map<string, string>()

/** Add extension icons by their registered names. Returns the undo. */
export function registerIcons(icons: Record<string, string>): () => void {
    for (const name of Object.keys(icons)) {
        if (name in ICON_PATHS || name in HEROICON_PATHS) throw new Error(`The icon "${name}" is the Client's own.`)
    }
    for (const [name, markup] of Object.entries(icons)) EXTENSION_ICONS.set(name, markup)
    return () => {
        for (const name of Object.keys(icons)) EXTENSION_ICONS.delete(name)
    }
}

/** The `<svg>` markup for a named icon, falling back to a neutral dot for an unknown name. */
/**
 * Every icon name the Client draws, as an extension may name one (`icons.svg`, an `icon` field).
 * Each is Stable since 0.14.0 (ADR 0120, amended 2026-10-17), and the Extension API's README lists
 * them: an icon may be added, never taken away.
 */
export function clientIconNames(): string[] {
    return [...Object.keys(ICON_PATHS), ...Object.keys(HEROICON_PATHS)].filter((name) => name !== 'default').sort()
}

export function iconSvg(name: string, options: IconOptions = {}): TrustedMarkup {
    const { size = 16, strokeWidth = 1.4, label } = options
    // The label is the one value here that is not a number or a table entry, so it is escaped.
    const a11y = label ? `role="img" aria-label="${escapeAttribute(label)}"` : 'aria-hidden="true"'
    // A Heroicon keeps its own grid; its stroke is scaled up with it, so it draws as heavy as the
    // table's 16-unit icons beside it rather than at Heroicons' lighter 1.5 of 24.
    const hero = HEROICON_PATHS[name]
    const grid = hero === undefined ? 16 : 24
    const stroke = Math.round(((strokeWidth * grid) / 16) * 1000) / 1000
    const svg = (body: string) =>
        `<svg viewBox="0 0 ${grid} ${grid}" width="${Number(size)}" height="${Number(size)}" fill="none" stroke="currentColor" ` +
        `stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" ${a11y}>${body}</svg>`
    const own = hero ?? ICON_PATHS[name]
    const extension = own === undefined ? EXTENSION_ICONS.get(name) : undefined
    // An extension's icon came from its manifest, not this file, so DOMPurify cleans it. Only the
    // Client's own table goes through `etherpk-icons`, which passes markup as it is.
    if (extension !== undefined) return sanitizedIconMarkup(svg(extension))
    return trustedIconMarkup(svg(own ?? ICON_PATHS.default))
}

function escapeAttribute(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
