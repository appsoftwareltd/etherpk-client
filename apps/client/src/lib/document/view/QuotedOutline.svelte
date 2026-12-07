<script lang="ts" module>
    /** One block of a quoted outline: its content, how deep it sits, and a task's state. */
    export interface OutlineNode {
        /** The block's content: its first line without the bullet marker, then its continuation lines and fenced code. */
        text: string;
        /** Depth below the first block (0 for the first). */
        depth: number;
        /** A [[Task]]'s state; absent for any other block. */
        done?: boolean;
        /** The block that holds what the quote is about, kept in the document's colour while the rest recede. */
        isMatch?: boolean;
    }
</script>

<script lang="ts">
    /**
     * Blocks of a document quoted read-only as an outline, as the editor draws them with the caret
     * elsewhere: each block's content through `QuotedText`, at the editor's indent, under the
     * editor's dot, with a parent's guide thread hanging from its dot beside its children, and a
     * task's checkbox (read-only, as everything here is). The one drawing of a quoted subtree,
     * shared by the Backlinks list (`BacklinksList`, a block reference's subtree) and by extensions
     * (`context.quotes`, `extensions/quotes.ts`), so the two cannot drift apart.
     *
     * The geometry is the editor's, built from the prose font's space and dash, which the nearest
     * `measureProse` publishes (`--ref-space`, `--ref-dash`) with `--content-gutter` and the indent
     * steps. A list of many quotes measures once at its root and passes them down; a quote drawn on
     * its own (`standalone`) measures itself.
     */
    import { nestSubtree, type SubtreeBranch } from "../backlinks";
    import { CONTENT_GUTTER, INDENT_STEP_PHONE_PX, INDENT_STEP_PX } from "./augmentations/content-clamp";
    import { GUIDE_WIDTH_PX } from "./augmentations/outline-guides-core";
    import { measureProse } from "./measure-prose";
    import QuotedText from "./QuotedText.svelte";

    let {
        nodes,
        sourceConcept,
        matches,
        sourcePanelId,
        opensBeside = false,
        highlight = false,
        bullets = true,
        standalone = false,
    }: {
        nodes: readonly OutlineNode[];
        /** The document the blocks are quoted from, which an extension quoting a fence is told. */
        sourceConcept: string;
        /** Passed to `InlineMarkdown`: the concept the host is emphasising, if any. */
        matches?: (concept: string) => boolean;
        /** Passed to `InlineMarkdown`: the panel whose Pane a wikilink opens in. */
        sourcePanelId?: string;
        /** Passed to `InlineMarkdown`: every link opens beside `sourcePanelId`'s tab instead (an extension's quote). */
        opensBeside?: boolean;
        /** Every block but the matched one recedes. */
        highlight?: boolean;
        /** Draw the editor's dots and threads. Off draws each block as a paragraph at the margin. */
        bullets?: boolean;
        /** Measure the prose font here and set the editor's indents, for a quote not inside a list that does. */
        standalone?: boolean;
    } = $props();

    const roots = $derived(nestSubtree(nodes));

    /**
     * Lay a parent's guide thread on the device-pixel grid, centred under its dot and as wide as
     * the editor's (GUIDE_WIDTH_PX), as the editor lays its threads (outline-guides.ts): a line at a
     * fractional position antialiases onto a different number of device pixels from row to row, so
     * the threads read as different thicknesses. Published as the width (`--thread-width`) and a
     * correction to the thread's CSS position (`--thread-snap`), and measured again whenever the
     * branch is resized, which a panel resize or a zoom does.
     */
    function snapThread(branchElement: HTMLElement) {
        const place = () => {
            const dot = branchElement.querySelector(":scope > .ref__block > .ref__bullet");
            if (!dot) return;
            const box = dot.getBoundingClientRect();
            const left = box.left + box.width / 2 - GUIDE_WIDTH_PX / 2;
            const dpr = window.devicePixelRatio || 1;
            const snapped = Math.round(left * dpr) / dpr;
            // The dot does not move with the correction, so this is the whole of it, not a delta.
            branchElement.style.setProperty("--thread-snap", `${(snapped - left).toFixed(3)}px`);
            branchElement.style.setProperty("--thread-width", `${GUIDE_WIDTH_PX}px`);
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(branchElement);
        return () => observer.disconnect();
    }
</script>

<!-- One block with its children nested under it. A block with children hangs the editor's outline
     guide thread from its dot beside them (outline-guides.ts); a task shows its checkbox, which the
     index keeps apart from the text. -->
{#snippet branch(branchOf: SubtreeBranch<OutlineNode>)}
    <div
        class="ref__branch"
        class:ref__branch--parent={bullets && branchOf.children.length > 0}
        data-testid="backlinks-branch"
        {@attach bullets && branchOf.children.length > 0 && snapThread}
    >
        <div
            class="ref__block"
            class:ref__block--plain={!bullets}
            class:ref__block--match={branchOf.node.isMatch}
            class:ref__block--task={branchOf.node.done !== undefined}
            data-testid="backlinks-block"
            data-depth={branchOf.node.depth}
        >
            {#if bullets}<span class="ref__bullet" aria-hidden="true"></span>{/if}
            {#if branchOf.node.done !== undefined}
                <span
                    class="ref__checkbox"
                    class:ref__checkbox--done={branchOf.node.done}
                    role="img"
                    aria-label={branchOf.node.done ? "Done task" : "Open task"}
                    data-testid="backlinks-task"
                    data-done={branchOf.node.done}
                ></span>
            {/if}
            <QuotedText text={branchOf.node.text} {sourceConcept} {matches} {sourcePanelId} {opensBeside} />
        </div>
        {#if branchOf.children.length > 0}
            <div class="ref__children" class:ref__children--plain={!bullets}>
                {#each branchOf.children as child, c (c)}{@render branch(child)}{/each}
            </div>
        {/if}
    </div>
{/snippet}

{#if standalone}
    <div
        class="quoted-outline quoted-outline--standalone"
        class:quoted-outline--highlight={highlight}
        data-testid="quoted-outline"
        {@attach measureProse}
        style:--content-gutter={CONTENT_GUTTER}
        style:--indent-step-desktop="{INDENT_STEP_PX}px"
        style:--indent-step-phone="{INDENT_STEP_PHONE_PX}px"
    >
        {#each roots as root, n (n)}{@render branch(root)}{/each}
    </div>
{:else}
    <div class="quoted-outline" class:quoted-outline--highlight={highlight} data-testid="quoted-outline">
        {#each roots as root, n (n)}{@render branch(root)}{/each}
    </div>
{/if}

<style>
    /*
     * The editor's outline geometry, built the way the editor builds it from the prose font's
     * space and dash (measured into --ref-space and --ref-dash; Inter's are the fallbacks):
     * - a row's text starts a dash, a space and CONTENT_GUTTER in from where its `- ` would be
     *   (content-clamp.ts; passed in as --content-gutter, the editor's own value);
     * - each level steps in the two spaces of the Indent Unit plus the nesting step
     *   (INDENT_STEP_PX, and INDENT_STEP_PHONE_PX below the Layout's breakpoint);
     * - the dot sits at the middle of the dash, half a line pitch down (bullet-marker.ts).
     * Rows are the editor's pitch: 1.7 lines, rounded to a whole pixel where the browser can
     * (cm-document.ts), so every row, and every dot on it, lands on the pixel grid alike.
     * A quote draws a document's source, so each character is drawn as itself, as the editor draws
     * it (cm-document.ts): Inter's contextual alternates lift or drop a bracket by the letters
     * beside it, and a link closed a pixel lower than it opened.
     */
    .quoted-outline {
        font-variant-ligatures: no-contextual;
        --ref-content: calc(var(--ref-dash, 0.457em) + var(--ref-space, 0.2778em) + var(--content-gutter));
        --ref-step: calc(2 * var(--ref-space, 0.2778em) + var(--ref-indent-step));
        --ref-indent-step: var(--indent-step-desktop);
        line-height: 1.7;
    }
    @supports (line-height: round(1px, 1px)) {
        .quoted-outline {
            line-height: round(1.7em, 1px);
        }
    }
    /* Below the Layout's breakpoint (layout/breakpoint.ts, 1024px) the editor steps a level in by
       less, and these rows follow it. */
    @media (max-width: 1023.98px) {
        .quoted-outline {
            --ref-indent-step: var(--indent-step-phone);
        }
    }
    /* Drawn on its own, the quote is document text in the editor's font and size. */
    .quoted-outline--standalone {
        font-family: var(--gk-sans, "Inter", system-ui, sans-serif);
        font-size: var(--editor-font-size, 1rem);
        color: var(--gk-text-default);
    }
    /* A hanging indent: the bullet is out of the inline flow, the content column starts past it, so
       a long url, a picture or a link that does not fit BESIDE the bullet stays on the bullet's row
       and breaks within the column, rather than dropping whole to the line below and leaving the dot
       on its own. `flow-root` keeps a first line's top margin (a quote panel's) inside the row, so
       the dot stays at the row's top as the editor pins it.
       A block is at least one row tall, as the editor's line is: a bullet with nothing typed in it
       has no text to give it a height, and its dot, which is out of the flow, would be drawn over
       the next row or below the quote, with no row for its parent's thread to reach. */
    .ref__block {
        position: relative;
        display: flow-root;
        min-height: 1.7em;
        min-height: 1lh;
        padding-left: var(--ref-content);
        word-break: break-word;
        overflow-wrap: anywhere;
    }
    .ref__block--plain {
        padding-left: 0;
    }
    /* The dash's box, one row tall, with the editor's dot painted at its centre: a whole-pixel
       disc 0.36em across in the subtle text colour (bullet-marker.ts). */
    .ref__bullet {
        position: absolute;
        left: 0;
        top: 0;
        width: var(--ref-dash, 0.457em);
        height: calc(1.7em - 1px);
    }
    .ref__bullet::before {
        content: "";
        position: absolute;
        left: 50%;
        top: 50%;
        width: 0.36em;
        height: 0.36em;
        border-radius: 50%;
        background: var(--gk-text-subtle, #a3a3a3);
        transform: translate(-50%, -50%);
    }
    @supports (width: round(1px, 1px)) {
        .ref__bullet::before {
            width: round(0.36em, 1px);
            height: round(0.36em, 1px);
        }
    }
    .ref__branch {
        position: relative;
    }
    /* Children step in one level, so a child's dot sits under its parent's text. */
    .ref__children {
        margin-left: var(--ref-step);
    }
    .ref__children--plain {
        margin-left: 0;
    }
    /* A parent's guide thread, as the editor draws it (outline-guides.ts): a line GUIDE_WIDTH_PX wide
       (`--thread-width`) in the strong border colour, centred under the dot on the device-pixel grid
       (`--thread-snap`, snapThread), from 8px below the dot's centre (DOT_GAP) down to the last
       row's text, which ends a quarter em above its row. */
    .ref__branch--parent::before {
        content: "";
        position: absolute;
        left: calc(var(--ref-dash, 0.457em) / 2 - var(--thread-width, 2px) / 2 + var(--thread-snap, 0px));
        top: calc(0.85em - 0.5px + 8px);
        bottom: 0.25em;
        width: var(--thread-width, 2px);
        background: var(--gk-border-strong, rgba(10, 10, 10, 0.16));
        pointer-events: none;
    }
    /* A task's checkbox, value for value as task-checkbox.ts draws it: at the content column, the
       text moved on by the checkbox slot (0.82em and its 0.36em gap) and a space, as the editor's
       clamp pads a task. Not a control: nothing here edits, so it has no hover state. */
    .ref__block--task {
        padding-left: calc(var(--ref-content) + 0.82em + 0.36em + var(--ref-space, 0.2778em));
    }
    .ref__checkbox {
        position: absolute;
        left: var(--ref-content);
        top: calc(0.85em - 0.5px - 0.41em);
        box-sizing: border-box;
        width: 0.82em;
        height: 0.82em;
        border: 1.5px solid var(--gk-text-subtle, #a3a3a3);
        border-radius: 3px;
    }
    .ref__checkbox--done {
        background: var(--gk-accent, #2563eb);
        border-color: var(--gk-accent, #2563eb);
    }
    .ref__checkbox--done::after {
        content: "";
        position: absolute;
        left: 50%;
        top: 50%;
        box-sizing: border-box;
        width: 0.42em;
        height: 0.22em;
        border-left: 2px solid #fff;
        border-bottom: 2px solid #fff;
        transform: translate(-50%, -70%) rotate(-45deg);
    }
    /* The pointer on a row brightens its asset icons a step (the editor's `.cm-line:hover` tier),
       read by InlineMarkdown through this variable. */
    .ref__block:hover {
        --gk-asset-actions-opacity: 0.8;
    }
    /* Highlighting: every block but the matched one recedes. A colour, 4.5:1 or more, never opacity. */
    .quoted-outline--highlight .ref__block {
        color: var(--gk-text-subtle);
    }
    .quoted-outline--highlight .ref__block--match {
        color: var(--gk-text-default);
    }
</style>
