<script lang="ts">
    /**
     * The [[Lightbox]] (`lightbox.ts` opens it): one image as large as the viewport allows, in the
     * shared Dialog, so Escape, the close button and the backdrop close it, and only it when it is
     * open over another dialog (the dialog stack). The image's name is the heading.
     *
     * Given several images, Previous and Next (and ← and →) step through them in the order given and
     * stop at either end (`lightbox-place.ts`), with the position shown as "2 of 3". While an image
     * loads, a spinner shows once it has taken a moment, so a quick read never flashes one; an image
     * that cannot be read says so under its name.
     *
     * A list can hold files of any kind (`lightbox-image.ts`): a recording plays in the player a
     * document draws, a PDF or an EBook shows the picture that stands for it under a caption, and a
     * file nothing can show says so. Each can bring buttons of its own, drawn beside Previous and Next.
     *
     * A picture opens fitted whole. One that fitting shrank can be shown at its own size, scrolling
     * both ways: a click on it, the Full size button or `+` zooms in about the point clicked (or the
     * middle), and the same click or button or `-` fits it again. A pinch, or a ctrl-wheel (a
     * trackpad's pinch), zooms anywhere between the two. Stepping to another picture fits it again.
     * The arithmetic is in `lightbox-zoom.ts`.
     */
    import { tick, untrack } from "svelte";

    import { Dialog } from "#lib/components/dialog.js";
    import { createMediaPlayer } from "#lib/document/view/media/media-player.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { type LightboxAction, type LightboxImage, type LightboxNoun, lightboxFailure } from "./lightbox-image";
    import { lightboxPlace } from "./lightbox-place";
    import { canZoom, fitScale, type Point, type Size, zoomScroll, zoomStep } from "./lightbox-zoom";

    const {
        images,
        start = 0,
        noun = "image",
        onstep,
        onclose,
    }: { images: readonly LightboxImage[]; start?: number; noun?: LightboxNoun; onstep?: (index: number) => void; onclose: () => void } = $props();

    /** How long an image may take to read before the spinner shows. */
    const SPINNER_DELAY_MS = 150;

    /** The image shown: where the Lightbox opened, then wherever Previous and Next take it. */
    let index = $state(untrack(() => lightboxPlace(images.length, start).position - 1));
    const place = $derived(lightboxPlace(images.length, index));
    const image = $derived(images[index]);

    /** Drawn with no picture to wait for: a recording's player, or the words for a file nothing can show. */
    const drawnAtOnce = $derived(image.media !== undefined || image.unsupported === true);
    /** The image's address, read again only when the Lightbox steps to another image. */
    const picture = $derived(drawnAtOnce ? Promise.resolve(null) : image.load().catch(() => null));
    const failure = $derived(lightboxFailure(image, noun));
    /** How the `<img>` for an image came out; the image shown now is loading until its own event says otherwise. */
    let drawn = $state.raw<{ index: number; state: "loaded" | "failed" } | null>(null);
    const status = $derived(drawnAtOnce ? "loaded" : drawn?.index === index ? drawn.state : "loading");
    /** The image that has been loading long enough for the spinner. */
    let slow = $state<number | null>(null);
    $effect(() => {
        const shown = index;
        const timer = setTimeout(() => (slow = shown), SPINNER_DELAY_MS);
        return () => clearTimeout(timer);
    });
    const spinnerShown = $derived(status === "loading" && slow === index);

    let stage = $state<HTMLElement>();
    /** The stage's inside size, kept as the dialog and the window change size. */
    let stageWidth = $state(0);
    let stageHeight = $state(0);
    const stageSize = $derived<Size>({ width: stageWidth, height: stageHeight });

    /** The own size of the picture shown, once its `<img>` has read it. */
    let natural = $state.raw<{ index: number; size: Size } | null>(null);
    const pictureSize = $derived(natural?.index === index ? natural.size : null);
    /** Whether the picture shown is one that fitting shrank, so there is a larger view of it. */
    const zoomable = $derived(status === "loaded" && pictureSize !== null && canZoom(pictureSize, stageSize));
    /** The scale asked for, from fitted up to 1 (the picture's own size); null is fitted, whatever the stage's size. */
    let zoom = $state<number | null>(null);
    /** The scale drawn: fitted unless there is a larger view to show. */
    const shownZoom = $derived(zoomable ? zoom : null);
    let previousButton = $state<HTMLButtonElement>();
    let nextButton = $state<HTMLButtonElement>();

    /**
     * Step to the image at `to`. A button the step disables (Next on reaching the last image) would
     * drop the keyboard out of the dialog, so it moves to the button that can still step.
     */
    async function step(to: number | null): Promise<void> {
        if (to === null) return;
        zoom = null;
        index = to;
        onstep?.(to);
        await tick();
        const active = document.activeElement;
        const panel = stage?.closest('[role="dialog"]');
        if (panel && (!panel.contains(active) || (active instanceof HTMLButtonElement && active.disabled))) {
            (place.previous === null ? nextButton : previousButton)?.focus();
        }
    }

    /** The image a bare ← or → steps to, or undefined for any other key, or one with a modifier held. */
    function arrowStep(event: KeyboardEvent): number | null | undefined {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
        return event.key === "ArrowLeft" ? place.previous : event.key === "ArrowRight" ? place.next : undefined;
    }

    /**
     * ← and → step while the keyboard is in the Lightbox, unless something in it took the key, or the
     * keyboard is on a picture shown larger, whose arrows scroll it. `+` and `-` zoom in and out.
     */
    function onKeydown(event: KeyboardEvent): void {
        if (event.defaultPrevented) return;
        const panel = stage?.closest('[role="dialog"]');
        if (!panel?.contains(event.target as Node | null)) return;
        const zoomKey = zoomKeyOf(event);
        if (zoomKey !== undefined) {
            event.preventDefault();
            void zoomTo(zoomKey, middle());
            return;
        }
        if (shownZoom !== null && event.target === stage) return;
        const to = arrowStep(event);
        if (to === undefined) return;
        event.preventDefault();
        void step(to);
    }

    /** What a key zooms to, or undefined for a key that does not zoom (or nothing to zoom). */
    function zoomKeyOf(event: KeyboardEvent): number | null | undefined {
        if (!zoomable || event.altKey || event.ctrlKey || event.metaKey) return undefined;
        return ZOOM_KEYS.get(event.key);
    }

    /** The keys that zoom, and what to: the picture's own size, or fitted. */
    const ZOOM_KEYS = new Map<string, number | null>([
        ["+", 1],
        ["=", 1],
        ["-", null],
    ]);

    /** The scale the picture is drawn at now. */
    function drawnScale(): number {
        return shownZoom ?? (pictureSize ? fitScale(pictureSize, stageSize) : 1);
    }

    /** The middle of the stage, where a zoom from the keyboard or the button centres. */
    function middle(): Point {
        return { x: stageWidth / 2, y: stageHeight / 2 };
    }

    /** A point on the screen, measured from the stage's top-left corner. */
    function onStage(clientX: number, clientY: number): Point {
        const box = stage?.getBoundingClientRect();
        return box ? { x: clientX - box.left, y: clientY - box.top } : middle();
    }

    /**
     * Draw the picture at `next` (null: fitted), keeping the part of it under `anchor` where it is.
     * The scroll is set once the new size is drawn, since the stage can only scroll that far then.
     */
    async function zoomTo(next: number | null, anchor: Point): Promise<void> {
        if (!stage || !pictureSize || !zoomable) return;
        const fit = fitScale(pictureSize, stageSize);
        const after = next ?? fit;
        const scroll = zoomScroll(pictureSize, stageSize, { left: stage.scrollLeft, top: stage.scrollTop }, drawnScale(), after, anchor);
        // Within a hair of fitted is fitted, so a pinch back in lands on the fitted view and not near it.
        zoom = after - fit < 0.002 ? null : after;
        await tick();
        stage.scrollLeft = scroll.left;
        stage.scrollTop = scroll.top;
    }

    /** A click on the picture zooms in about the point clicked, or fits it again. */
    function onPictureClick(event: MouseEvent): void {
        if (!zoomable) return;
        void zoomTo(shownZoom === null ? 1 : null, onStage(event.clientX, event.clientY));
    }

    /**
     * The fingers on the stage, and the pinch they make: their distance and the scale when it began.
     * Plain values, not state: nothing is drawn from them, only from the zoom they set.
     */
    const fingers = new Map<number, Point>();
    let pinch: { distance: number; scale: number } | null = null;

    function fingerSpan(): { distance: number; middle: Point } {
        const [a, b] = [...fingers.values()];
        return { distance: Math.hypot(a.x - b.x, a.y - b.y), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }

    function onPointerDown(event: PointerEvent): void {
        if (event.pointerType !== "touch" || !zoomable) return;
        fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (fingers.size === 2) pinch = { distance: Math.max(1, fingerSpan().distance), scale: drawnScale() };
    }

    function onPointerMove(event: PointerEvent): void {
        if (!fingers.has(event.pointerId)) return;
        fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (!pinch || fingers.size !== 2 || !pictureSize) return;
        const span = fingerSpan();
        void zoomTo(zoomStep(pictureSize, stageSize, pinch.scale, span.distance / pinch.distance), onStage(span.middle.x, span.middle.y));
    }

    function onPointerEnd(event: PointerEvent): void {
        fingers.delete(event.pointerId);
        if (fingers.size < 2) pinch = null;
    }

    /**
     * A ctrl-wheel (what a trackpad's pinch sends) zooms about the pointer, in place of the browser
     * zooming the whole page. Added by hand, since a listener that cancels a wheel cannot be passive.
     */
    function wheelZoom(element: HTMLElement) {
        const onWheel = (event: WheelEvent) => {
            if (!event.ctrlKey || !zoomable || !pictureSize) return;
            event.preventDefault();
            void zoomTo(zoomStep(pictureSize, stageSize, drawnScale(), Math.exp(-event.deltaY * 0.01)), onStage(event.clientX, event.clientY));
        };
        element.addEventListener("wheel", onWheel, { passive: false });
        return () => element.removeEventListener("wheel", onWheel);
    }

    function act(action: LightboxAction): void {
        if (!action.stays) onclose();
        action.run();
    }

    /** The player for the recording shown, built again for each one. Its file is read when play is pressed. */
    function player(item: LightboxImage) {
        return (host: HTMLElement) => {
            const media = item.media;
            if (!media) return;
            const made = createMediaPlayer({
                kind: media.kind,
                name: item.name,
                source: async () => {
                    const url = await item.load().catch(() => null);
                    return url ? { url, type: media.type } : null;
                },
            });
            host.appendChild(made.element);
            return () => {
                made.destroy();
                made.element.remove();
            };
        };
    }
</script>

<svelte:window onkeydown={onKeydown} />

{#snippet steps()}
    <p class="m-0 mr-auto self-center text-sm text-(--gk-text-muted)" aria-live="polite" data-testid="lightbox-position">
        {place.count > 1 ? `${place.position} of ${place.count}` : ""}{place.count > 1 && image.caption ? " · " : ""}{image.caption ?? ""}
    </p>
    {#each image.actions ?? [] as action (action.label)}
        <button type="button" class="gk-button" onclick={() => act(action)} data-testid={action.testId}>{action.label}</button>
    {/each}
    {#if place.count > 1}
        <button type="button" bind:this={previousButton} class="gk-button" aria-label="Previous {noun}" disabled={place.previous === null} onclick={() => void step(place.previous)}>
            Previous
        </button>
        <button type="button" bind:this={nextButton} class="gk-button" aria-label="Next {noun}" disabled={place.next === null} onclick={() => void step(place.next)}>
            Next
        </button>
    {/if}
{/snippet}

<!-- With one image, no caption and no buttons of its own, there is nothing for a footer to hold. -->
<Dialog open title={image.name} size="screen" fillPhone testId="lightbox" footer={place.count > 1 || image.caption || image.actions?.length ? steps : undefined} {onclose}>
    {#snippet body()}
        <!-- One height whatever the image, so the buttons below stay put while stepping. An image
             smaller than the stage is shown at its own size, never blown up. Fitted, the one row and
             column are the stage's own size and no more: left to size themselves they grow to a
             picture taller than the stage, which is then cut off at the stage's edge and not fitted.
             Zoomed, they take the picture's drawn size and the stage scrolls; the picture's auto
             margins centre a side smaller than the stage and start a larger one at its edge, so no
             part of the picture is out of reach. -->
        <div class="relative h-[min(80vh,calc(100dvh-12rem))] overflow-hidden rounded-lg bg-(--gk-surface-2) max-sm:h-[calc(100dvh-11rem)]">
            <!-- Zoomed, the stage is a region that scrolls, and takes the keyboard so its arrows scroll it. -->
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
                bind:this={stage}
                bind:clientWidth={stageWidth}
                bind:clientHeight={stageHeight}
                class={[
                    "absolute inset-0 grid",
                    shownZoom === null ? "grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden" : "overflow-auto",
                    zoomable && (shownZoom === null ? "touch-none" : "touch-pan-x touch-pan-y"),
                ]}
                data-status={status}
                data-zoom={shownZoom === null ? "fit" : shownZoom >= 1 ? "full" : "between"}
                data-testid="lightbox-stage"
                tabindex={shownZoom === null ? undefined : 0}
                role={shownZoom === null ? undefined : "region"}
                aria-label={shownZoom === null ? undefined : `${image.name}, larger`}
                onpointerdown={onPointerDown}
                onpointermove={onPointerMove}
                onpointerup={onPointerEnd}
                onpointercancel={onPointerEnd}
                {@attach wheelZoom}
            >
                {#if image.unsupported}
                    <div class="flex max-w-sm flex-col items-center gap-2 px-4 text-center" data-testid="lightbox-unsupported">
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                        <span class="grid size-8 place-items-center text-(--gk-text-muted)" aria-hidden="true">{@html iconSvg("file-other", { size: 32 })}</span>
                        <p class="m-0 text-sm font-medium text-(--gk-text-default)">{image.name} cannot be shown here.</p>
                        <p class="m-0 text-sm text-(--gk-text-muted)">Download the file to open it with another app.</p>
                    </div>
                {:else if image.media}
                    {#key index}
                        <div class="lightbox-player w-full max-w-3xl self-center p-4" data-testid="lightbox-player" {@attach player(image)}></div>
                    {/key}
                {/if}
                {#await picture then url}
                    {#if drawnAtOnce}
                        <!-- Nothing to wait for. -->
                    {:else if url && status !== "failed"}
                        <!-- Keyed, so each image's load and error events are its own, never the last one's.
                             A click zooms; the Full size button and + and - do the same from the keyboard. -->
                        {#key index}
                            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                            <img
                                src={url}
                                alt={image.name}
                                decoding="async"
                                draggable="false"
                                class={[
                                    shownZoom === null ? "max-h-full max-w-full object-contain" : "m-auto max-h-none max-w-none",
                                    zoomable && (shownZoom === null ? "cursor-zoom-in" : "cursor-zoom-out"),
                                    status === "loading" && "invisible",
                                ]}
                                style:width={shownZoom !== null && pictureSize ? `${pictureSize.width * shownZoom}px` : undefined}
                                style:height={shownZoom !== null && pictureSize ? `${pictureSize.height * shownZoom}px` : undefined}
                                onload={(event) => {
                                    const img = event.currentTarget as HTMLImageElement;
                                    natural = { index, size: { width: img.naturalWidth, height: img.naturalHeight } };
                                    drawn = { index, state: "loaded" };
                                }}
                                onerror={() => (drawn = { index, state: "failed" })}
                                onclick={onPictureClick}
                                data-testid="lightbox-image"
                            />
                        {/key}
                    {:else}
                        <div role="alert" class="flex max-w-sm flex-col items-center gap-2 px-4 text-center" data-testid="lightbox-error">
                            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                            <span class="grid size-8 place-items-center text-(--gk-text-muted)" aria-hidden="true">{@html iconSvg("image", { size: 32 })}</span>
                            <p class="m-0 text-sm font-medium text-(--gk-text-default)">{failure.title}</p>
                            <p class="m-0 text-sm text-(--gk-text-muted)">{failure.detail}</p>
                        </div>
                    {/if}
                {/await}
            </div>
            {#if zoomable}
                <!-- Over the picture, clear of the stage's scroll bar, and outside the part that scrolls so it stays put. -->
                <button
                    type="button"
                    class="gk-icon-button gk-button--raised absolute top-2 right-5 size-10"
                    aria-label="Full size"
                    data-tooltip="Full size"
                    aria-pressed={shownZoom !== null}
                    onclick={() => void zoomTo(shownZoom === null ? 1 : null, middle())}
                    data-testid="lightbox-zoom"
                >
                    <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                    {@html iconSvg(shownZoom === null ? "zoom-in" : "zoom-out", { size: 20 })}
                </button>
            {/if}
            {#if spinnerShown}
                <span class="absolute inset-0 grid place-items-center" role="status" aria-label="Loading the {noun}" data-testid="lightbox-loading">
                    <svg class="size-6 text-(--gk-text-muted) motion-safe:animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity="0.25" stroke-width="3" />
                        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
                    </svg>
                </span>
            {/if}
        </div>
    {/snippet}
</Dialog>

<style>
    /* The player takes the stage's width, as it takes a document's column. */
    .lightbox-player {
        --gk-media-max-width: 100%;
    }
</style>
