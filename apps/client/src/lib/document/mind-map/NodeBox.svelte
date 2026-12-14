<script lang="ts">
    /**
     * One [[Node]]'s box on a [[Mind Map]]: its words, with a tick box when it is a task, its body of
     * pictures and files (`NodeBody.svelte`), and the round button that folds the Nodes under it. The
     * words and the body are drawn by the app's read-only renderer (`QuotedText.svelte`), which reads
     * a block as the editor does with the caret elsewhere. A
     * Node that carries an icon is drawn as the icon with no box, its words a caption under it. The
     * View says where the box stands and how it is held (selected, lifted, typed in), and takes its
     * presses: the box itself answers only its tick box and its fold button.
     *
     * The box is drawn as the editor over it is (`.mm-editor`, in the View), so the words stand still
     * when typing starts: the rules the two share are written once, here.
     */
    import type { Attachment } from "svelte/attachments";

    import { inkFor, paperFor } from "#lib/contrast-ink.js";

    import { taskDone } from "../outliner";
    import QuotedText from "../view/QuotedText.svelte";
    import NodeIconMark from "./icons/NodeIconMark.svelte";
    import type { NodeIconDrawn } from "./icons/node-icon-set.svelte";
    import type { Box } from "./layout";
    import { bodyMedia, bodyText } from "./map-edits";
    import NodeBody from "./NodeBody.svelte";
    import type { MapNode } from "./node-tree";

    const {
        node,
        lines,
        title,
        box,
        centre,
        main,
        selected,
        from,
        held,
        editing,
        placed,
        lifted,
        folded,
        fill,
        icon,
        layer,
        concept,
        panelId,
        resizable,
        measure,
        ontick,
        onresize,
        onfold,
    }: {
        node: MapNode;
        /** The page's lines. */
        lines: readonly string[];
        /** The Node's words, without its bullet and its written id. */
        title: string;
        /** Where the Node is drawn, in map units. */
        box: Box;
        /** The Node is the map's centre: the first Node at the top of the outline. */
        centre: boolean;
        /** The Node is next to the centre, or another top Node (`nodeKind`). */
        main: boolean;
        selected: boolean;
        /** A Connector being made starts from the Node, or files would be dropped on it. */
        from: boolean;
        /** The lasso holds the Node. */
        held: boolean;
        /** The Node is being typed in: the editor is drawn over it, and the box itself is not. */
        editing: boolean;
        /** The Node was put where it is by hand. */
        placed: boolean;
        /** The Node is being carried by a drag. */
        lifted: boolean;
        /** The Nodes under it are folded away. */
        folded: boolean;
        /** The colour the Node is filled with, when it has one of its own. */
        fill: string | undefined;
        /** The icon the Node carries, when it has one this build can draw: its colour is then a tile behind the icon. */
        icon: NodeIconDrawn | undefined;
        /** The layer a `stack` record gives the Node, when it has one. */
        layer: number | undefined;
        /** The page the Node is of. */
        concept: string;
        panelId?: string;
        /** Whether the Node's pictures show the grip that resizes them. */
        resizable: boolean;
        /** Watches the box's drawn size, which the layout follows. */
        measure: Attachment<HTMLElement>;
        /** The task's box was ticked, or unticked. */
        ontick: () => void;
        /** A picture, the `index`th line of the Node's body, was given a width. */
        onresize: (index: number, width: number) => void;
        onfold: () => void;
    } = $props();

    const done = $derived(taskDone(lines[node.line]));
    /** Whether the Node holds a picture, a file or words under its first line. Empty lines alone are drawn, as rows, and are nothing held. */
    const hasBody = $derived(node.body.some((line) => lines[line].trim() !== ""));
    /** Whether the Node shows no row of words: it has none, and holds a picture, a file or an icon. */
    const wordless = $derived(title === "" && done === undefined && (hasBody || icon !== undefined));
    /** Which ends of the body are a picture or a player, which keep the room from the Node's edge that they have at its sides. */
    const media = $derived(bodyMedia(lines, node.body));
</script>

<div
    class={[
        "mm-node",
        centre && "mm-node--centre",
        main && "mm-node--main",
        selected && "mm-node--selected",
        from && "mm-node--from",
        held && "mm-node--held",
        editing && "mm-node--editing",
        placed && "mm-node--placed",
        icon && "mm-node--icon",
        fill && !icon && "mm-node--filled",
        lifted && "mm-node--lifted",
        media.last && "mm-node--media-last",
        media.first && wordless && !icon && "mm-node--media-first",
    ]}
    style="transform: translate({box.x}px, {box.y}px)"
    style:--mm-fill={icon ? undefined : fill}
    style:--mm-ink={fill && !icon ? inkFor(fill) : undefined}
    style:--mm-paper={fill && !icon ? paperFor(fill) : undefined}
    style:z-index={layer}
    data-node={node.line}
    {@attach measure}
    role="treeitem"
    tabindex="-1"
    aria-selected={selected}
    aria-expanded={node.children.length > 0 ? !folded : undefined}
>
    {#if icon}
        <NodeIconMark name={icon.name} icon={icon.icon} {fill} />
    {/if}
    <div class={["mm-words", wordless && "mm-words--none"]}>
        {#if done !== undefined}
            <input type="checkbox" class="gk-checkbox mm-task" checked={done} aria-label={done ? "Done" : "To do"} onchange={ontick} />
        {/if}
        <!-- The Node's words, read as the editor reads a block's first line off the caret (`QuotedText`): a heading at its size, its marks hidden. -->
        <div class={["mm-title", done && "mm-title--done"]}><QuotedText text={title} sourceConcept={concept} sourcePanelId={panelId} /></div>
    </div>
    {#if node.body.length > 0}
        <NodeBody lines={bodyText(lines, node.body).split("\n")} {concept} {panelId} {resizable} {onresize} />
    {/if}
    {#if node.children.length > 0}
        <button
            type="button"
            class={["mm-fold", folded && "mm-fold--closed"]}
            aria-label={folded ? `Unfold, ${node.children.length} inside` : "Fold"}
            data-tooltip={folded ? "Unfold" : "Fold"} aria-description={folded ? "Unfold" : "Fold"}
            onclick={onfold}>{folded ? node.children.length : "−"}</button
        >
    {/if}
</div>

<style>
    /* A tool in hand draws where it is pressed: a cross marks the spot, over Nodes too. */
    :global(.mm-surface--tool:not(.mm-surface--panning)) .mm-node {
        cursor: crosshair;
    }
    /* With a tool in hand a press on a Node is the tool's: its links, tick box and fold button take none. */
    :global(.mm-surface--tool) .mm-node :global(*) {
        pointer-events: none;
    }

    /* ── A Node ── */
    .mm-node,
    :global(.mm-editor) {
        position: absolute;
        left: 0;
        top: 0;
        box-sizing: border-box;
        width: max-content;
        /* A Node with no words yet is as tall as a row of words and wide enough to press. */
        min-width: 4.5rem;
        max-width: var(--mm-max);
        /* The room round what the Node holds: less over and under its words, whose rows bring their own. */
        --mm-room-y: var(--mm-pad-y);
        --mm-room-x: var(--mm-pad-x);
        padding: var(--mm-room-y) var(--mm-room-x);
        border: 1px solid var(--gk-border-strong);
        border-radius: var(--mm-radius);
        background: var(--gk-surface-0);
        color: var(--gk-text-strong);
        /* The document's own text, at the editor's size and row height, drawn as the editor draws it. */
        font-family: var(--gk-sans, "Inter", system-ui, sans-serif);
        font-size: var(--editor-font-size, 1rem);
        line-height: round(calc(var(--editor-font-size, 1rem) * 1.7), 1px);
        font-variant-ligatures: no-contextual;
    }
    /* The arrow, which is the tool in hand: the pointing hand is for buttons and links (Style Guide, Cursors). */
    .mm-node {
        cursor: default;
        max-width: var(--mm-media-max);
    }
    :global(.mm-surface--dragging) .mm-node {
        cursor: grabbing;
    }
    .mm-node--main,
    :global(.mm-editor--main) {
        font-weight: 600;
    }
    .mm-node--main {
        border-color: transparent;
        background: var(--gk-surface-2);
    }
    .mm-node--centre,
    :global(.mm-editor--centre) {
        --mm-room-y: calc(var(--mm-pad-y) + 0.25rem);
        --mm-room-x: calc(var(--mm-pad-x) + 0.25rem);
        font-weight: 600;
    }
    .mm-node--centre {
        border-color: var(--gk-primary-bg);
        background: var(--gk-primary-bg);
        color: var(--gk-primary-text);
    }
    /* A link on the centre Node is read against the fill, in the Node's own ink. */
    .mm-node--centre :global(a),
    .mm-node--centre :global([role="link"]) {
        color: inherit;
        text-decoration: underline;
    }
    /* A Node with a colour of its own (a `fill` record): the colour, with the ink that reads on it for
       everything in the Node, whatever the theme. Its editor is drawn the same while it is typed in.

       The Node is a palette of its own, not the theme's with the ink changed. Everything drawn in it
       takes its colours from the theme's tokens: words from the text tokens, and a chip, a bar of
       buttons over a picture or a player's box from the surface tokens. With the ink alone changed,
       those stood in the Node's ink on a surface of the theme's: black on black in the dark theme.
       So the surfaces are the Node's colour with `--mm-paper` mixed in (`paperFor`: the far end of
       the scale from the ink), which the ink reads on at least as well as on the colour itself, and
       the lines and washes are the ink, thinned. */
    .mm-node--filled,
    :global(.mm-editor--filled) {
        border-color: transparent;
        background: var(--mm-fill);
        color: var(--mm-ink);
        --gk-text-default: var(--mm-ink);
        --gk-text-strong: var(--mm-ink);
        --gk-text-muted: var(--mm-ink);
        --gk-text-subtle: var(--mm-ink);
        --gk-surface-0: var(--mm-fill);
        --gk-surface-1: color-mix(in srgb, var(--mm-paper) 35%, var(--mm-fill));
        --gk-surface-2: color-mix(in srgb, var(--mm-paper) 55%, var(--mm-fill));
        --gk-border-soft: color-mix(in srgb, var(--mm-ink) 18%, transparent);
        --gk-border-strong: color-mix(in srgb, var(--mm-ink) 36%, transparent);
        --gk-control-border: color-mix(in srgb, var(--mm-ink) 36%, transparent);
        --gk-control-hover: color-mix(in srgb, var(--mm-ink) 8%, transparent);
        --gk-menu-hover: color-mix(in srgb, var(--mm-ink) 12%, transparent);
        --gk-selection: color-mix(in srgb, var(--mm-ink) 22%, var(--mm-fill));
        --gk-code-keyword: var(--mm-ink);
        --gk-code-string: var(--mm-ink);
        --gk-code-comment: var(--mm-ink);
        --gk-code-number: var(--mm-ink);
        --gk-code-fn: var(--mm-ink);
        --gk-code-type: var(--mm-ink);
        --gk-code-op: var(--mm-ink);
        --gk-code-prop: var(--mm-ink);
        --gk-code-tag: var(--mm-ink);
        --gk-code-invalid: var(--mm-ink);
    }
    /* The link blue is the theme's, chosen to read on the theme's page: inside the Node's words it is
       the Node's ink, underlined (the ring round the editor is the box's own, and keeps the blue). */
    .mm-node--filled > :global(*),
    :global(.mm-editor--filled > *) {
        --gk-accent: var(--mm-ink);
        --gk-accent-hover: var(--mm-ink);
    }
    .mm-node--filled :global(a),
    .mm-node--filled :global([role="link"]) {
        color: inherit;
        text-decoration: underline;
    }
    /* A Node that carries an icon (an `icon` record): the icon alone, with no box, and the Node's words
       centred under it as a caption. Its editor is laid out the same while the caption is typed. */
    .mm-node--icon,
    :global(.mm-editor--icon) {
        display: flex;
        flex-direction: column;
        gap: 0.125rem;
        --mm-room-y: 0.25rem;
        --mm-room-x: 0.5rem;
        text-align: center;
    }
    .mm-node.mm-node--icon {
        border-color: transparent;
        background: transparent;
        color: var(--gk-text-strong);
    }
    .mm-node--icon .mm-words {
        justify-content: center;
        /* A caption wraps sooner than a Node's words: it stands under a small picture. */
        max-width: var(--mm-caption-max);
    }
    /* A picture or a player has no row's room of its own: where one ends the Node, or starts a Node with
       no words, it stands as far from that edge as from the Node's sides. */
    .mm-node--media-last {
        padding-bottom: var(--mm-room-x);
    }
    .mm-node--media-first {
        padding-top: var(--mm-room-x);
    }
    .mm-node--media-first :global(.mm-body),
    .mm-node--media-first :global(.mm-body > .quoted-line:first-of-type .figure) {
        margin-top: 0;
    }
    /* The editor over such a Node keeps the Node's foot: the editor's own picture and player each
       bring 0.4rem of room under them (`.cm-md-image-block`, `.cm-md-media`), which comes off here. */
    :global(.mm-editor--media-last) {
        padding-bottom: calc(var(--mm-room-x) - 0.4rem);
    }
    /* The ring of a selected Node, and of a Node the lasso holds, is drawn on the Node's edge: a gap
       between the two would show the end of the Node's Branch Line, which stops at that edge. */
    .mm-node--selected,
    .mm-node--held {
        outline: 2px solid var(--gk-text-strong);
        outline-offset: 0;
    }
    /* The centre's fill is the ring's own ink, and a colour may be close to it in one theme or the
       other, so a ring drawn on either would not be seen. Theirs stands 1px off, and the Node paints
       that 1px in the canvas's colour (`--mm-canvas`, set on `.mm-surface`), so it is no gap: no line shows in it. */
    .mm-node--centre.mm-node--selected,
    .mm-node--centre.mm-node--held,
    .mm-node--filled.mm-node--selected,
    .mm-node--filled.mm-node--held {
        outline-offset: 1px;
        box-shadow: 0 0 0 1px var(--mm-canvas);
    }
    /* A Node with no words that holds a picture, a file or an icon shows that alone: its empty first line takes no room until it is typed in. */
    .mm-words.mm-words--none {
        display: none;
    }
    /* The Node a Connector being made starts from, or files would be dropped on. Its dashes stand 2px
       off the Node, where a dashed line drawn on the Node's own border would read as a broken border
       and would not be seen on the centre. The 2px is painted, as the centre's is, so no line shows in it. */
    .mm-node--from {
        outline: 2px dashed var(--gk-text-strong);
        outline-offset: 2px;
        box-shadow: 0 0 0 2px var(--mm-canvas);
    }
    /* Over every layer of the stack while it is carried. */
    .mm-node--lifted {
        z-index: 2147483000 !important;
        box-shadow: var(--gk-shadow);
    }
    .mm-node--centre.mm-node--lifted,
    .mm-node--filled.mm-node--lifted {
        box-shadow:
            0 0 0 1px var(--mm-canvas),
            var(--gk-shadow);
    }
    /* A Node drawn as an icon has no box, so it casts no box's shadow while it is carried. */
    .mm-node.mm-node--icon.mm-node--lifted {
        box-shadow: none;
    }
    .mm-node--editing {
        visibility: hidden;
    }
    .mm-words {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        /* The words keep to the width of a Node of words, whatever the body under them takes. */
        max-width: calc(var(--mm-max) - 2 * var(--mm-pad-x) - 2px);
        /* The 2px the editor keeps at the end of each line for its caret (`.cm-line`), so the words
           wrap at the same place, and the Node is as wide, at rest as typed in. */
        padding-right: 2px;
    }
    .mm-title {
        min-width: 0;
        /* A row's height with no words in it. */
        min-height: 1lh;
        overflow-wrap: anywhere;
    }
    /* A heading's row. The editor draws a heading as words at the heading's size inside a line at the
       body's size, so the row is as tall as the two need together. The read-only renderer sizes the
       whole line, which is a row 1 or 2px shorter. An unseen letter at the body's size and row height
       stands in the heading here, and the row is the editor's. */
    .mm-node :global(:is(.quoted-h1, .quoted-h2, .quoted-h3, .quoted-h4)::before) {
        content: "\200b";
        line-height: round(calc(var(--editor-font-size, 1rem) * 1.7), 1px);
    }
    .mm-node :global(.quoted-h1::before) {
        font-size: calc(1em / 1.6);
    }
    .mm-node :global(.quoted-h2::before) {
        font-size: calc(1em / 1.4);
    }
    .mm-node :global(.quoted-h3::before) {
        font-size: calc(1em / 1.2);
    }
    .mm-node :global(.quoted-h4::before) {
        font-size: calc(1em / 1.1);
    }
    .mm-title--done {
        color: var(--gk-text-muted);
        text-decoration: line-through;
    }
    .mm-node--centre .mm-title--done {
        color: inherit;
    }
    .mm-task {
        flex: none;
        /* Level with the first row of the words, whatever the row height. */
        margin-top: calc((round(calc(var(--editor-font-size, 1rem) * 1.7), 1px) - 1rem) / 2);
    }

    /* The round button on a Node's right edge, where its Branch Lines leave: it folds them away, and
       then says how many it hides. Open, it shows only while the Node is pointed at or selected. */
    .mm-fold {
        position: absolute;
        left: calc(100% + 0.375rem);
        top: 50%;
        translate: 0 -50%;
        display: grid;
        place-items: center;
        min-width: 1.375rem;
        height: 1.375rem;
        padding: 0 0.25rem;
        border: 1px solid var(--gk-border-strong);
        border-radius: 999px;
        background: var(--gk-surface-0);
        color: var(--gk-text-muted);
        font-size: 0.875rem;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        visibility: hidden;
    }
    .mm-fold--closed,
    .mm-node:hover > .mm-fold,
    .mm-node--selected > .mm-fold,
    .mm-fold:focus-visible {
        visibility: visible;
    }
    .mm-fold:hover {
        border-color: var(--gk-text-strong);
        color: var(--gk-text-strong);
    }
    /* The press area reaches past the drawn ring, for a finger, and stops short of the Node's own box. */
    .mm-fold::after {
        content: "";
        position: absolute;
        inset: -0.625rem;
        left: -0.3125rem;
    }
</style>
