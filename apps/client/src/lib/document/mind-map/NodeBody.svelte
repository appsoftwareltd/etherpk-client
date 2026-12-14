<script lang="ts">
    /**
     * A [[Node]]'s body on a [[Mind Map]]: the lines of its block after its own, drawn as the document
     * draws them with the caret elsewhere (`QuotedText.svelte`): a picture, a paragraph, code. A line
     * that is a recording in the graph's files (`media-line.ts`) has the document's own audio or video
     * player under it (`media-player.ts`), which reads the file when play is pressed.
     * While the Node is selected each picture has the editor's own resize handle at its corner, which
     * sets the picture's width: written into the picture's line.
     */
    import { displayNameForRef } from "#lib/storage/fs/asset-store.js";

    import { getActiveAssetStore } from "../active-asset-store";
    import { type MediaLine, parseMediaLine } from "../media-line";
    import { createMediaPlayer } from "../view/media/media-player";
    import { parseImageLine } from "../image-line";
    import QuotedText from "../view/QuotedText.svelte";
    import { displayMaxWidth, parseImageDisplaySizeHint } from "../view/augmentations/image-display-size";
    import { MIN_VIDEO_WIDTH_REM } from "../view/augmentations/media-embed";
    import { draggedWidth, MIN_DISPLAY_WIDTH, onDragTakenAway, screenScale } from "../view/augmentations/resize-handle";
    import { bodyMediaWidth, bodyRuns, MAX_MEDIA_WIDTH } from "./body-width";
    import { gripLimits } from "./picture-grip";

    let {
        lines,
        concept,
        panelId,
        resizable,
        onresize,
    }: {
        /** The body's lines, without the indentation that puts them under the Node. */
        lines: readonly string[];
        /** The page the lines are of. */
        concept: string;
        panelId?: string;
        /** Whether the pictures show their grips: the Node is selected. */
        resizable: boolean;
        /** A picture was given a width: `index` is its line among `lines`. */
        onresize: (index: number, width: number) => void;
    } = $props();

    let host = $state<HTMLElement>();
    /**
     * The body lines a grip sizes, in order: its pictures and its videos, which a document's handle sizes too. The nth thing drawn
     * with a grip is the nth of these. An audio player has no picture to size and no grip, as in a document.
     */
    const sized = $derived(lines.flatMap((line, index) => (parseImageLine(line) || parseMediaLine(line)?.media === "video" ? [index] : [])));
    /** The body in runs, each ending with a recording's line and its player (`bodyRuns`). */
    const runs = $derived(bodyRuns(lines));
    /** The body's own width: its widest picture or player (`bodyMediaWidth`). Words alone take the Node's. */
    const bodyWidth = $derived(bodyMediaWidth(lines));

    /**
     * The document's own player for the recording on `media`'s line, put in `element`. It reads the
     * file when play is pressed. One attachment for each recording, kept while the Node is drawn: the
     * body's lines are read again at every change of the page, and a player made anew each time would
     * stop what it was playing.
     */
    /** A player with a width in its line is that wide at most, as the editor draws it (`place` in `media-embed.ts`). Without one it fills the body. */
    function playerWidth(media: MediaLine): string | null {
        const width = parseImageDisplaySizeHint(media.alt).maxWidth;
        return width == null ? null : displayMaxWidth(Math.min(MAX_MEDIA_WIDTH, width));
    }

        const players = new Map<string, (element: HTMLElement) => () => void>();
    function player(media: MediaLine) {
        const key = `${media.media} ${media.url}`;
        const kept = players.get(key);
        if (kept) return kept;
        const attach = (element: HTMLElement) => {
            const made = createMediaPlayer({
                kind: media.media,
                name: displayNameForRef(media.url),
                source: async () => {
                    const asset = await getActiveAssetStore().resolve(media.url);
                    return asset ? { url: asset.url, type: asset.type } : null;
                },
            });
            element.appendChild(made.element);
            return () => {
                made.destroy();
                made.element.remove();
            };
        };
        players.set(key, attach);
        return attach;
    }

    /** Each picture's bottom right corner in the body's own box, by its place among the pictures. */
    let corners = $state.raw<{ left: number; top: number }[]>([]);

    /**
     * What a grip stands on, as drawn and in the page's order: each picture, and each video's own picture (its stage, over the bar
     * of buttons). A picture that failed to load, or an icon, is none of them.
     */
    function drawnPictures(): HTMLElement[] {
        return [...(host?.querySelectorAll<HTMLElement>("img, .mm-player .gk-media__stage") ?? [])].filter((drawn) => drawn.offsetWidth >= MIN_DISPLAY_WIDTH / 2 && (drawn.tagName !== "IMG" || !drawn.closest(".mm-player")));
    }

    /** Where `element`'s corner is from the body's own corner, in the body's unscaled px. */
    function cornerOf(element: HTMLElement): { left: number; top: number } {
        let left = element.offsetWidth;
        let top = element.offsetHeight;
        for (let at: HTMLElement | null = element; at && at !== host; at = at.offsetParent as HTMLElement | null) {
            left += at.offsetLeft;
            top += at.offsetTop;
        }
        return { left, top };
    }

    function measure(): void {
        const next = drawnPictures().map(cornerOf);
        if (next.length !== corners.length || next.some((corner, i) => corner.left !== corners[i].left || corner.top !== corners[i].top)) corners = next;
    }

    /** The corners are read when the body's size changes and when a picture arrives. */
    function watch(element: HTMLElement) {
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        element.addEventListener("load", measure, true);
        return () => {
            observer.disconnect();
            element.removeEventListener("load", measure, true);
        };
    }

    /** A grip dragged: the picture follows the pointer, and takes the width when the pointer lifts. */
    function startResize(event: PointerEvent, at: number): void {
        const drawn = drawnPictures()[at];
        if (!drawn || !host) return;
        if (drawn.tagName !== "IMG") return startVideoResize(event, at, drawn.closest<HTMLElement>(".mm-player")!);
        const picture = drawn as HTMLImageElement;
        // The press is the grip's own, and the map knows a grip (`OWN_PRESS`): it goes on to the map, which counts a finger
        // here towards a pinch, as it counts one on any control of its own.
        event.preventDefault();
        const grip = event.currentTarget as HTMLElement;
        // A real pointer is held, so the drag goes on outside the grip. A made-up event (a random UI run's) has no pointer to hold, and holding it would throw.
        if (event.isTrusted) grip.setPointerCapture(event.pointerId);
        // The map may be zoomed: a px of the picture's own is this many on screen.
        const scale = screenScale(host);
        const from = { x: event.clientX, width: picture.offsetWidth };
        // The picture's own limits, and its box's, which the component that draws it set: put back when the drag ends.
        const figure = picture.parentElement!;
        const was = { maxWidth: picture.style.maxWidth, maxHeight: picture.style.maxHeight, figure: figure.style.maxWidth };
        let width = from.width;
        const limits = gripLimits(picture.naturalWidth);
        const move = (to: PointerEvent) => {
            width = draggedWidth(from.width, to.clientX - from.x, scale, limits);
            // The body makes room as the picture grows, and takes its own width back when the line is written.
            host!.style.width = `${Math.max(width, bodyWidth ?? 0)}px`;
            picture.style.width = `${width}px`;
            picture.style.maxWidth = `${width}px`;
            figure.style.maxWidth = `${width}px`;
            // Its height follows its width, past the height a picture with no width of its own is held to.
            picture.style.maxHeight = "none";
        };
        /** The drag is over: the picture is put back as it was drawn, and takes the width when `write` says so. */
        const finish = (write: boolean) => {
            grip.removeEventListener("pointermove", move);
            grip.removeEventListener("pointerup", end);
            grip.removeEventListener("pointercancel", end);
            grip.removeEventListener("lostpointercapture", end);
            window.removeEventListener("keydown", onKey, true);
            unwatch();
            if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
            host!.style.width = bodyWidth === null ? "" : `${bodyWidth}px`;
            picture.style.width = "";
            picture.style.maxWidth = was.maxWidth;
            figure.style.maxWidth = was.figure;
            picture.style.maxHeight = was.maxHeight;
            if (write && Math.round(width) !== from.width) onresize(sized[at], width);
        };
        const end = (up: Event) => finish(up.type === "pointerup");
        // Escape puts the picture back and writes nothing, as it does on the editor's handle. The key is the drag's: the Node stays selected.
        const onKey = (key: KeyboardEvent) => {
            if (key.key !== "Escape") return;
            key.preventDefault();
            key.stopPropagation();
            finish(false);
        };
        grip.addEventListener("pointermove", move);
        grip.addEventListener("pointerup", end);
        grip.addEventListener("pointercancel", end);
        // The pointer taken away, as the editor's handle hears it: its capture lost, a second finger, the window losing the keyboard.
        // A release ends the drag before its capture is let go, so only a loss with no release is heard here.
        grip.addEventListener("lostpointercapture", end);
        window.addEventListener("keydown", onKey, true);
        const unwatch = onDragTakenAway(event, () => finish(false));
    }

    /**
     * A video's grip dragged: its player follows the pointer, and its line takes the width when the pointer lifts, as the
     * editor's handle on a video writes it. From the narrowest a video is drawn (15rem, as in a document) to the widest a map draws.
     */
    function startVideoResize(event: PointerEvent, at: number, player: HTMLElement): void {
        event.preventDefault();
        const grip = event.currentTarget as HTMLElement;
        if (event.isTrusted) grip.setPointerCapture(event.pointerId);
        const scale = screenScale(host!);
        const from = { x: event.clientX, width: player.offsetWidth };
        const was = { width: player.style.width, maxWidth: player.style.maxWidth };
        const limits = { narrowest: MIN_VIDEO_WIDTH_REM * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16), widest: MAX_MEDIA_WIDTH };
        let width = from.width;
        const move = (to: PointerEvent) => {
            width = draggedWidth(from.width, to.clientX - from.x, scale, limits);
            host!.style.width = `${Math.max(width, bodyWidth ?? 0)}px`;
            player.style.width = `${width}px`;
            player.style.maxWidth = `${width}px`;
        };
        const finish = (write: boolean) => {
            for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) grip.removeEventListener(type, heard);
            window.removeEventListener("keydown", onKey, true);
            unwatch();
            if (grip.hasPointerCapture(event.pointerId)) grip.releasePointerCapture(event.pointerId);
            host!.style.width = bodyWidth === null ? "" : `${bodyWidth}px`;
            player.style.width = was.width;
            player.style.maxWidth = was.maxWidth;
            if (write && Math.round(width) !== from.width) onresize(sized[at], width);
        };
        const heard = (at: Event) => (at.type === "pointermove" ? move(at as PointerEvent) : finish(at.type === "pointerup"));
        const onKey = (key: KeyboardEvent) => {
            if (key.key !== "Escape") return;
            key.preventDefault();
            key.stopPropagation();
            finish(false);
        };
        for (const type of ["pointermove", "pointerup", "pointercancel", "lostpointercapture"]) grip.addEventListener(type, heard);
        window.addEventListener("keydown", onKey, true);
        const unwatch = onDragTakenAway(event, () => finish(false));
    }
</script>

<div class="mm-body" style:width={bodyWidth === null ? null : `${bodyWidth}px`} bind:this={host} {@attach watch}>
    {#each runs as run, at (at)}
        <QuotedText text={run.text} sourceConcept={concept} sourcePanelId={panelId} />
        {#if run.media}
            <!-- Keyed on the file: another recording on the line is another player, and the same one keeps playing through an edit elsewhere. -->
            {#key run.media.url}
                <div class="mm-player" data-testid="mind-map-player" style:max-width={playerWidth(run.media)} {@attach player(run.media)}></div>
            {/key}
        {/if}
    {/each}
    {#if resizable}
        {#each corners.slice(0, sized.length) as corner, at (at)}
            <!-- The editor's own resize handle (`resize-handle.ts`): the same box and grip, on the picture's corner. -->
            <button type="button" class="mm-grip" style="left: {corner.left}px; top: {corner.top}px" aria-label={parseImageLine(lines[sized[at]]) ? "Resize the picture" : "Resize the video"} data-tooltip="Drag to resize" aria-description="Drag to resize" onpointerdown={(event) => startResize(event, at)}>
                <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M11 4 4 11M11 8 8 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
            </button>
        {/each}
    {/if}
</div>

<style>
    /* The body is laid out as the editor lays out the lines under a block's first: no room of its own
       over it, and each thing in it bringing the room the editor gives it. */
    .mm-body {
        position: relative;
        font-weight: 400;
    }
    /* An empty line is a row, as it is in the editor: the Node is as tall at rest as typed in. */
    .mm-body :global(.quoted-line) {
        min-height: 1lh;
    }
    /* The 2px the editor keeps at the end of each line for its caret (`.cm-line`), so a line wraps at
       the same place at rest as typed in. A picture's line has none: the picture fills its line. */
    .mm-body :global(.quoted-line:not(:has(.figure))) {
        padding-right: 2px;
    }
    /* A picture keeps the editor's room over and under it (`.cm-md-image-block`, BLOCK_WIDGET_SPACING). */
    .mm-body :global(.figure) {
        margin: 0.4em 0;
    }
    /* A picture is as wide as its line says, up to the Node's own width. */
    .mm-body :global(img) {
        display: block;
        border-radius: 0.375rem;
    }
    /* A picture given a width (the grip writes one, and the picture's own style then carries it) is as
       tall as that width makes it. Without one it is held to the height of a picture quoted elsewhere
       (`AssetImage.svelte`), so a tall picture dropped on a Node does not make the Node a page long. */
    .mm-body :global(img[style*="max-width"]) {
        max-height: none !important;
    }
    /* The picture that ends the body gives up the room under it: the Node sets the room at its own foot
       (`NodeBox.svelte`). The grips that follow the lines are buttons, so the last line is still the
       last of its kind. */
    .mm-body > :global(.quoted-line:last-of-type .figure) {
        margin-bottom: 0;
    }
    /* A player keeps the editor's room over it (`.cm-md-media`, SPACE_ABOVE in `media-embed.ts`). */
    .mm-player {
        margin-top: 0.75em;
    }
    /* The editor's resize handle, value for value (`resizeHandleTheme`): a 24px box just inside the picture's corner, with the same grip. */
    .mm-grip {
        position: absolute;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        margin: -26px 0 0 -26px;
        padding: 0;
        border: 1px solid var(--gk-border-soft);
        border-radius: 5px;
        background: var(--gk-surface-1);
        color: var(--gk-text-default);
        box-shadow: var(--gk-shadow);
        cursor: nwse-resize;
        touch-action: none;
    }
    /* The press area reaches past the drawn box, for a finger. */
    .mm-grip::after {
        content: "";
        position: absolute;
        inset: -0.625rem;
    }
</style>
