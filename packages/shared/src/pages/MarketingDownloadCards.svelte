<!--
    Every app there is to download, a card to a platform, at the head of the home page's "Ways to
    run EtherPK": where the Install button's "All downloads" link lands. The table beneath the
    cards compares what each way runs; the cards are where the files are.

    The cards keep one order on every device, so the section reads the same to everyone. The card
    of the visitor's own platform is marked "This device" once the page has read the platform,
    on the card's top edge and outside its flow, so nothing moves when the mark appears.
-->
<script lang="ts">
    import GooglePlayBadge from "./GooglePlayBadge.svelte";
    import MarketingLink, { MARKETING_EXTERNAL_NOTE_ID } from "./MarketingLink.svelte";
    import PlatformGlyph, { type GlyphPlatform } from "./PlatformGlyph.svelte";
    import {
        GOOGLE_PLAY_URL,
        INSTALLERS,
        type DetectedPlatform,
        type Installer,
    } from "./marketing-downloads";

    let {
        platform,
        docsHref,
        onDownload,
    }: {
        /** The visitor's platform, or null until the page has read it. */
        platform: DetectedPlatform | null;
        docsHref: string;
        /** A file was pressed: the browser is downloading it, and the page stays. */
        onDownload: (installer: Installer) => void;
    } = $props();

    type Card = {
        id: GlyphPlatform;
        name: string;
        /** What the app needs, and what to know before choosing between its files. */
        detail: string;
        files: Installer[];
        /** The app is on Google Play too. */
        store?: true;
        stepsHref: string;
    };

    const cards = $derived<Card[]>([
        {
            id: "windows",
            name: "Windows",
            detail: "Windows 10 and 11, 64-bit.",
            files: [INSTALLERS.windows],
            stepsHref: INSTALLERS.windows.stepsHref,
        },
        {
            id: "linux",
            name: "Linux",
            detail: "64-bit. The .AppImage runs on any distribution, the .deb on Debian and Ubuntu.",
            files: [INSTALLERS.linux_appimage, INSTALLERS.linux_deb],
            stepsHref: INSTALLERS.linux_appimage.stepsHref,
        },
        {
            id: "android",
            name: "Android",
            detail: "Android 11 and later. Agent Chat is in the .apk only.",
            files: [INSTALLERS.android_apk],
            store: true,
            stepsHref: INSTALLERS.android_apk.stepsHref,
        },
        {
            id: "apple",
            name: "macOS and iOS",
            detail: "Planned. Use the web app for now.",
            files: [],
            stepsHref: `${docsHref}/installing-etherpk-as-an-app`,
        },
    ]);
</script>

<ul
    class="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
    data-testid="marketing-download-cards"
>
    {#each cards as card (card.id)}
        {@const thisDevice = platform === card.id}
        {@const planned = card.files.length === 0}
        <li
            class={[
                "relative flex flex-col rounded-xl border p-5",
                planned ? "border-dashed" : "bg-neutral-950/2 dark:bg-white/3",
                thisDevice
                    ? "border-neutral-950/60 dark:border-white/60"
                    : "border-neutral-950/10 dark:border-white/10",
            ]}
            data-testid="marketing-download-card-{card.id}"
            data-this-device={thisDevice}
        >
            <div class="flex items-center gap-3">
                <span
                    class={[
                        "flex size-10 shrink-0 items-center justify-center rounded-lg",
                        planned
                            ? "text-neutral-500 dark:text-neutral-400"
                            : "bg-neutral-950 text-white dark:bg-white dark:text-neutral-950",
                    ]}
                >
                    <PlatformGlyph platform={card.id} class="size-5" />
                </span>
                <h3 class="text-base font-semibold text-neutral-950 dark:text-white">{card.name}</h3>
            </div>
            <p class="mt-3 text-sm leading-6 text-neutral-600 dark:text-neutral-300">{card.detail}</p>

            <!-- The downloads sit at the foot of each card, so they line up along the row. -->
            <div class="mt-auto flex flex-col items-stretch gap-3 pt-5">
                {#if card.store}
                    <a
                        href={GOOGLE_PLAY_URL}
                        class="w-fit rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent)"
                        aria-label="Get it on Google Play"
                        aria-describedby={MARKETING_EXTERNAL_NOTE_ID}
                    >
                        <GooglePlayBadge class="block h-12 w-auto" />
                    </a>
                {/if}
                {#each card.files as file (file.file)}
                    <a
                        href={file.href}
                        class="gk-button w-full"
                        onclick={() => onDownload(file)}
                    >
                        <!-- An arrow into a tray: the Client's `download` icon (icons.ts). -->
                        <svg
                            class="size-4 shrink-0"
                            viewBox="0 0 16 16"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.4"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true"
                            data-testid="marketing-download-icon"
                        >
                            <path d="M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10" />
                        </svg>
                        Download {file.format}
                    </a>
                {/each}
            </div>

            <div class="mt-4 text-sm leading-6">
                <MarketingLink href={card.stepsHref} class="gk-link whitespace-nowrap">Install steps</MarketingLink>
            </div>
            <!-- On the card's top edge, outside its flow, so the mark arriving moves nothing. -->
            {#if thisDevice}
                <span
                    class="absolute -top-3 right-4 rounded-full bg-neutral-950 px-2.5 text-sm leading-6 font-medium whitespace-nowrap text-white dark:bg-white dark:text-neutral-950"
                    data-testid="marketing-this-device"
                >
                    This device
                </span>
            {/if}
        </li>
    {/each}
</ul>
