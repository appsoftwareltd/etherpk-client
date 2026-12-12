<script lang="ts">
    /**
     * One line of document source rendered **read-only**: wikilinks, external hyperlinks,
     * [[Asset Reference]]s, images and inline math, under the inline marks (bold, italic, code,
     * strikethrough, highlight) the editor styles, with everything else left as the text it is.
     *
     * What each construct is, and what a click on it should do, is `inline-parts.ts` — the editor's
     * own rules read over plain text. This component is only the markup around them, which is why
     * a panel showing another document's line cannot end up disagreeing with the editor about what
     * that line contains.
     *
     * Every affordance here is read-only. Wikilinks navigate (opening a [[Draft]] where there is no
     * page yet, the editor's rule), hyperlinks open a tab, an asset downloads or opens in its own
     * tab — from the trailing icon cluster the editor's asset link carries, placed and shaded the
     * same way, or from the [[Context Menu]] on right-click and long press. A wikilink to a
     * [[Favourite]] or a [[Protected Document]] ends in the star and the padlock the editor draws
     * after it (`wikilink/indicators.ts`), inside the link, so they are pressed and focused with it. A wikilink's Context
     * Menu is the editor's (ADR 0065): Open in pane to the right and below, Show Backlinks and the
     * rest, from the panel the line is shown beside (`panelToOpenBeside`). A hyperlink keeps the
     * browser's own menu, with Copy link address. Nothing edits: a
     * reference's **delete** needs the line it is written on, and that belongs to the document
     * editor. See `AssetActions.svelte`.
     */
    import { type AssetContextMenuTarget, attachContextMenu } from "#lib/surface/index.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { conceptIsMissing, followWikilink, panelToOpenBeside } from "../open-concept";
    import { assetClickCommand, assetExtension, assetExtensionAction, runAssetCommand } from "../asset-affordances";
    import { LINK_COPY_PATH, fileLinkActions, runLinkCommand } from "../link-affordances";
    import { INLINE_PART_SHAPE, type InlineMark, type InlinePart, inlineParts, wholeLinkRuns } from "../inline-parts";
    import { liveConceptIndicators } from "../live-concept-indicators";
    import { closesWikilink, WIKILINK_INDICATORS } from "../wikilink/indicators";
    import AssetActions from "./AssetActions.svelte";
    import AssetImage from "./AssetImage.svelte";
    import InlineActions from "./InlineActions.svelte";
    import RenderedSource from "./RenderedSource.svelte";

    let {
        text,
        /**
         * True for a concept the host wants emphasised — the page whose references are shown.
         * Absent when the host is not highlighting, in which case every link reads the same.
         */
        matches,
        /**
         * The wikilinks' test id. Defaults to the Backlinks panel's, the only surface
         * mounting this today and what its e2e suite keys on; a second host passes its own.
         */
        wikilinkTestId = "backlinks-wikilink",
        /**
         * The panel the line is shown in, so a wikilink opens in its Pane: the section beneath a
         * document passes the document's. Absent, the Layout places it (the Backlinks panel).
         */
        sourcePanelId,
        /**
         * Open every link beside `sourcePanelId`'s tab, in the Pane to its right, rather than in its
         * Pane: a wikilink, and a link to a file such as a PDF or an EBook. An extension's quote asks
         * for it (`context.quotes`, `opensBeside`), so its tab stays in view. Not on a phone, where
         * no Pane is beside another and a link opens as it would without this.
         */
        opensBeside = false,
        /**
         * The document the line is quoted from, which a link's menu names (`WikilinkContextMenuTarget.document`),
         * so an extension's rows are never offered on a link quoted from a [[Protected Document]].
         */
        sourceConcept,
    }: {
        text: string;
        matches?: (concept: string) => boolean;
        wikilinkTestId?: string;
        sourcePanelId?: string;
        opensBeside?: boolean;
        sourceConcept?: string;
    } = $props();

    const parts = $derived(inlineParts(text));
    /** The parts, each link together with what is written against it (`wholeLinkRuns`). */
    const runs = $derived(wholeLinkRuns(parts, INLINE_PART_SHAPE));

    /** The panel a link to a file opens beside, when the host asks for that. */
    const besidePanel = $derived(opensBeside ? sourcePanelId : undefined);

    /** A link to a file, as its Commands and its menu act on it: beside the host's tab when asked. */
    function assetTarget(ref: string): AssetContextMenuTarget {
        return besidePanel === undefined ? { kind: "asset", ref } : { kind: "asset", ref, beside: besidePanel };
    }

    /** Each file link's cluster, by part index: the link text shares its copy button's tick. */
    let fileLinkClusters: (InlineActions | undefined)[] = $state([]);

    /** A file link's one action, from its text or its keyboard: the same Command the button runs. */
    function copyFileLink(index: number, event: Event) {
        event.stopPropagation();
        void fileLinkClusters[index]?.trigger(LINK_COPY_PATH);
    }

    /** A file link's plain click, the same rule and Commands as a link in the editor. */
    function activateAsset(ref: string) {
        runAssetCommand(assetClickCommand(ref), assetTarget(ref));
    }

    /** One class per mark, styled below as markdown-format.ts styles it. */
    function markClasses(marks: readonly InlineMark[]): string {
        return marks.map((mark) => `md-${mark}`).join(" ");
    }

    /** A wikilink's one action, from a click or from Enter: open the concept it names. */
    function openWikilink(concept: string, event: Event) {
        // These sit inside a clickable reference row; a link's activation is about the link.
        event.stopPropagation();
        followWikilink(concept, sourcePanelId, opensBeside);
    }

    /**
     * Right-click and long press on a wikilink raise its menu, as on a link in the editor. The
     * panel is read when the menu opens: in the Backlinks panel it is the main Pane's front View,
     * which changes as the reader moves about.
     */
    function wikilinkMenu(concept: string) {
        return (node: HTMLElement) =>
            attachContextMenu(node, () => {
                const panelId = panelToOpenBeside(sourcePanelId);
                const from = sourceConcept === undefined ? {} : { document: sourceConcept };
                return panelId === undefined ? { kind: "wikilink", concept, ...from } : { kind: "wikilink", concept, panelId, ...from };
            });
    }

    /**
     * The icons a wikilink's piece ends in, in the order drawn: those of the page the link opens,
     * for the piece that holds the link's closing brackets, and none for a piece before it. Read
     * again when a favourite or the index changes, so a quoted line keeps up with its document.
     */
    function indicatorsOf(part: Extract<InlinePart, { kind: "wikilink" }>) {
        if (!closesWikilink(part.text)) return [];
        const indicators = liveConceptIndicators(part.concept);
        return WIKILINK_INDICATORS.filter(({ indicator }) => indicators[indicator]);
    }

    /** Right-click and long press on a reference raise the same actions its icons offer. */
    function assetMenu(ref: string) {
        return (node: HTMLElement) => attachContextMenu(node, () => assetTarget(ref));
    }
</script>

<!-- One part's markup. No whitespace between tags anywhere here: this is inline flow, and a
     stray space would render. -->
{#snippet body(part: InlinePart, i: number)}{#if part.kind === "text"}{part.text}{:else if part.kind === "break"}<br />{:else if part.kind === "math"}<RenderedSource
            info="math"
            source={part.tex}
            inline>{part.text}</RenderedSource
        >{:else if part.kind === "wikilink"}{@const indicators = indicatorsOf(part)}<!-- Inline text in the link role, not a <button>: a button is one box, so a long
             link dropped whole onto its own line, wrapped inside the box with its text centred,
             and covered the row, leaving no body to click. The editor's link is inline text. --><span
            role="link"
            tabindex="0"
            class="wikilink"
            class:wikilink--missing={conceptIsMissing(part.concept)}
            class:wikilink--match={matches?.(part.concept) ?? false}
            data-testid={wikilinkTestId}
            data-concept={part.concept}
            {@attach wikilinkMenu(part.concept)}
            onclick={(event) => openWikilink(part.concept, event)}
            onkeydown={(event) => {
                // A link's keyboard half: Enter, not Space, which a link leaves to scrolling.
                if (event.key !== "Enter") return;
                event.preventDefault();
                openWikilink(part.concept, event);
            }}>{part.text}{#if indicators.length > 0}<span class="wikilink__indicators" data-testid="wikilink-indicators"
                    >{#each indicators as { indicator, icon, label } (indicator)}<span
                            class="wikilink__indicator"
                            data-indicator={indicator}
                            data-tooltip={label}
                            ><!-- eslint-disable svelte/no-at-html-tags -- in-repo constant markup from the icon table, never document content; disabled in place because a line break here would be text in the link -->{@html iconSvg(icon, { size: 16, label })}<!-- eslint-enable svelte/no-at-html-tags --></span
                        >{/each}</span
                >{/if}</span
        >{:else if part.kind === "link"}<a
            class="hyperlink"
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="reference-hyperlink"
            onclick={(event) => event.stopPropagation()}
            oncontextmenu={(event) => event.stopPropagation()}>{part.text}</a
        >{:else if part.kind === "file-link"}<span class="file-link" data-testid="reference-file-link"
            ><span
                class="file-link__label"
                role="button"
                tabindex="0"
                title="Copy path"
                data-file-path={part.path}
                onclick={(event) => copyFileLink(i, event)}
                onkeydown={(event) => {
                    // The keyboard half of being a button, which a span does not get for free.
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    copyFileLink(i, event);
                }}>{part.text}</span
            ><InlineActions
                bind:this={fileLinkClusters[i]}
                kind="file-link"
                subject={part.path}
                actions={fileLinkActions()}
                name={part.path}
                run={(action) => runLinkCommand(action.command, { kind: "file-link", path: part.path })}
            /></span
        >{:else if part.kind === "asset"}<span class="asset" data-testid="reference-asset" {@attach assetMenu(part.ref)}
            ><span
                class="asset__label"
                role="button"
                tabindex="0"
                data-asset-ref={part.ref}
                onclick={(event) => {
                    event.stopPropagation();
                    activateAsset(part.ref);
                }}
                onkeydown={(event) => {
                    // The keyboard half of being a button, which a span does not get for free.
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    activateAsset(part.ref);
                }}>{part.text}</span
            >{#if assetExtension(part.ref)}{@const action = assetExtensionAction(part.ref)}{#if action}<button
                type="button"
                class="asset__extension"
                data-tooltip={action} aria-description={action}
                aria-label={`${action} ${part.text}`}
                data-testid="asset-extension"
                onclick={(event) => {
                    event.stopPropagation();
                    activateAsset(part.ref);
                }}>{assetExtension(part.ref)}</button
            >{:else}<span class="asset__extension" data-testid="asset-extension">{assetExtension(part.ref)}</span>{/if}{/if}<AssetActions ref={part.ref} beside={besidePanel} /></span
        >{:else}<AssetImage
            url={part.url}
            alt={part.alt}
            maxWidth={part.maxWidth}
            maxHeight={part.maxHeight}
        />{/if}{/snippet}

<!-- Keyed on position and kind, which is all the identity a positional decomposition of one
     string has. It is enough for the case that matters: an `AssetImage` whose slot becomes a
     hyperlink is rebuilt rather than re-pointed. A marked part sits inside one span carrying
     its marks, so a bold link is a link in bold. -->
<!-- A part under Inline HTML sits inside its elements, outermost first, each the element itself
     (one of inline-html.ts's set, never another) with its kept style. -->
{#snippet marked(part: InlinePart, i: number)}{#if part.marks}<span class={markClasses(part.marks)}
            >{@render body(part, i)}</span
        >{:else}{@render body(part, i)}{/if}{/snippet}

{#snippet layered(part: InlinePart, i: number, depth: number)}{#if part.html && depth < part.html.length}<svelte:element
            this={part.html[depth].tag}
            class="md-html md-html-{part.html[depth].tag}"
            style={part.html[depth].style || undefined}>{@render layered(part, i, depth + 1)}</svelte:element
        >{:else}{@render marked(part, i)}{/if}{/snippet}

<!-- A link and what is written against it are one box of no role that keeps the link whole on a
     row, as the editor's does (wikilink-whole.ts), with each part's marks inside it
     (`wholeLinkRuns`). A press on the box's space right of a long link's last row is the row's,
     not the link's. -->{#each runs as run, r (r)}{#if run.whole}<span class="wikilink-whole"
            >{#each run.parts as { part, index } (index)}{@render layered(part, index, 0)}{/each}</span
        >{:else}{@render layered(run.part, run.index, 0)}{/if}{/each}

<style>
    /* The inline marks, value for value as markdown-format.ts styles `.cm-md-*`. One difference:
       inline code's wash is the code panel's translucent grey rather than `--gk-surface-2`, which
       is the reference card's own background here and would not show. Its size keeps the 14px
       floor every read text keeps. */
    .md-strong {
        font-weight: 700;
    }
    .md-em {
        font-style: italic;
    }
    .md-strike {
        text-decoration: line-through;
    }
    /* Inline HTML (inline-html.ts): each element draws as the browser draws it, with these, as
       the editor's augmentation does: sizes the browser draws smaller floored at 14px, a <kbd> as
       a key cap, and a <mark> as a Highlight. */
    .md-html-small,
    .md-html-sub,
    .md-html-sup {
        font-size: max(0.875rem, 0.85em);
    }
    .md-html-kbd {
        font-family: var(--gk-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        font-size: max(0.875rem, 0.875em);
        border: 1px solid var(--gk-border-strong, rgba(127, 127, 127, 0.4));
        border-radius: 4px;
        padding: 0 0.3em;
    }
    .md-html-mark,
    .md-highlight {
        background: var(--gk-highlight-bg, rgba(250, 204, 21, 0.45));
        border-radius: 2px;
        padding: 0.05em 0.15em;
        margin: 0 -0.05em;
    }
    .md-code {
        font-family: var(--gk-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
        /* The editor's code scale (CODE_FONT_SCALE), floored at 14px: this line also renders in
           lists set at 14px, where the scale alone would take it under the floor. */
        font-size: max(0.875rem, 0.875em);
        background: var(--gk-code-bg, rgba(127, 127, 127, 0.1));
        border-radius: 4px;
        padding: 0.1em 0.4em;
        margin: 0 0.1em;
    }

    /* Wikilinks keep exactly the styling the panel gave them before this component existed, so
       adopting it changed nothing about how an existing reference reads. */
    .wikilink,
    .hyperlink,
    .asset__label {
        border: 0;
        background: transparent;
        padding: 0;
        font: inherit;
        cursor: pointer;
        color: var(--gk-accent, #2563eb);
        text-decoration: underline;
    }
    .wikilink:hover,
    .hyperlink:hover,
    .asset__label:hover {
        color: var(--gk-accent-hover, #1d4ed8);
    }
    /* Missing target: link colour like any other wikilink, marked only by a dashed underline. */
    .wikilink--missing {
        text-decoration-style: dashed;
    }
    /* The concept being viewed, emphasised among the other links. */
    .wikilink--match {
        font-weight: 600;
    }
    /* A link is kept whole on a row: a box no wider than the row moves to the next one whole, and
       only a link wider than a whole row wraps inside it, between words first and anywhere where a
       word is itself too wide. The editor draws its links the same way (wikilink-whole.ts). */
    .wikilink-whole {
        display: inline-block;
        max-width: 100%;
        overflow-wrap: anywhere;
        text-indent: 0;
    }
    .wikilink:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 1px;
    }
    /* The star and the padlock after a link's closing brackets, value for value as the editor draws
       them (wikilink-indicators.ts): the link's colour, which they inherit, as tall as its text,
       and no underline, since an icon is not text. */
    .wikilink__indicators {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: 3px;
        /* A whole number of pixels below the baseline, in proportion to the text where the browser
           can round one: the editor's own two values, and its reason (wikilink-indicators.ts). */
        vertical-align: -3px;
        vertical-align: round(-0.1875em, 1px);
        line-height: 0;
    }
    .wikilink__indicator {
        display: inline-flex;
    }
    .wikilink__indicator :global(svg) {
        width: 1em;
        height: 1em;
    }
    /* Plain inline flow, as the editor's link and its trailing widget are: the label wraps like
       any other text and the icons follow its LAST word, wherever that falls — not the far corner
       of a box. The 4px is the editor's `marginLeft` on the same cluster. `touch-action` /
       `user-select` are the long-press contract's, or iOS Safari's callout takes the gesture first. */
    .asset {
        touch-action: manipulation;
        user-select: none;
    }
    .asset__label {
        overflow-wrap: anywhere;
    }
    /* The editor's pill for the file's extension (asset-link.ts). The code panel's grey, because
       `--gk-surface-2` is a reference card's own background and would not show. */
    .asset__extension {
        display: inline-flex;
        align-items: center;
        box-sizing: border-box;
        height: 22px;
        margin-left: 4px;
        padding: 0 6px;
        border: 0;
        border-radius: 4px;
        background: var(--gk-code-bg, rgba(127, 127, 127, 0.15));
        color: var(--gk-text-default, currentColor);
        font: inherit;
        font-size: max(0.875rem, 0.85em);
        font-weight: 600;
        line-height: 1;
        vertical-align: middle;
    }
    button.asset__extension {
        cursor: pointer;
    }
    button.asset__extension:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 1px;
    }
    /* A file link, as the editor draws it: underlined in the text colour, never the link colour,
       because a click copies its path rather than opening anything (CONTEXT.md → File Link). */
    .file-link__label {
        border: 0;
        background: transparent;
        padding: 0;
        font: inherit;
        color: inherit;
        text-decoration: underline;
        cursor: pointer;
        overflow-wrap: anywhere;
    }
    .file-link__label:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 1px;
    }
    .asset :global(.actions),
    .file-link :global(.actions) {
        margin-left: 4px;
    }
    /* Centred with the extension's pill, as the editor's are. */
    .asset :global(.actions) {
        vertical-align: middle;
    }
    /* The editor's three-step shading: quiet at rest, brighter while the pointer is on the row
       (the host sets `--gk-asset-actions-opacity` for that), full when on the reference itself or
       an icon has focus. Always visible where there is no hover to wait for. */
    .asset :global(.actions),
    .file-link :global(.actions) {
        opacity: var(--gk-asset-actions-opacity, 0.45);
        transition: opacity 120ms ease;
    }
    .asset:hover :global(.actions),
    .asset :global(.actions:focus-within),
    .file-link:hover :global(.actions),
    .file-link :global(.actions:focus-within) {
        opacity: 1;
    }
    @media (hover: none) {
        .asset :global(.actions),
        .file-link :global(.actions) {
            opacity: 1;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .asset :global(.actions),
        .file-link :global(.actions) {
            transition: none;
        }
    }
</style>
