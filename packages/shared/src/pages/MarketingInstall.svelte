<!--
    The third place in the home page's row of buttons: the app that suits the visitor's device.

    What it holds depends on the platform the page read from the browser, and the place is as wide
    and as tall on every platform and before the platform is known, so the buttons beside it never
    move:

      - Windows, Linux, Android (and a Chromebook, which installs from Google Play): the Install
        button, filled as the two web buttons beside it are. Where there is more than one thing to
        install, a menu button is joined to its end.
      - A Mac, an iPhone or an iPad: a sentence, since there is only the web app there.
      - Anything else: a button down to every download.
      - Not yet known: nothing, or the button down to every download with scripts off.

    A press of a file starts a download and leaves the page as it was, so the page is told
    (`onDownload`) and says what is downloading. A press of anything is reported (`onAction`).
-->
<script lang="ts">
    import { dismissibleMenu } from "../navigation/dismissible-menu";
    import GooglePlayBadge from "./GooglePlayBadge.svelte";
    import { MARKETING_EXTERNAL_NOTE_ID } from "./MarketingLink.svelte";
    import PlatformGlyph from "./PlatformGlyph.svelte";
    import {
        INSTALL_OFFERS,
        type DetectedPlatform,
        type InstallAction,
        type InstallTarget,
        type Installer,
    } from "./marketing-downloads";

    let {
        platform,
        placement,
        downloadsHref,
        onAction,
        onDownload,
    }: {
        /** The visitor's platform, or null until the page has read it. */
        platform: DetectedPlatform | null;
        /** The row this is in, which names its test ids. */
        placement: "hero" | "closing";
        /** The section of the page that lists every download. */
        downloadsHref: string;
        onAction?: (action: InstallAction) => void;
        /** A file was pressed: the browser is downloading it, and the page stays. */
        onDownload: (installer: Installer) => void;
    } = $props();

    const offer = $derived(
        platform === "windows" || platform === "linux" || platform === "android" ? INSTALL_OFFERS[platform] : null,
    );

    function pressed(target: InstallTarget): void {
        onAction?.(target.action);
        if (target.kind === "file") onDownload(target.installer);
    }

    /** A row of the menu was chosen. The download leaves the page here, so focus goes back to the menu's button. */
    function chosen(event: MouseEvent & { currentTarget: HTMLElement }, target: InstallTarget): void {
        pressed(target);
        const menu = event.currentTarget.closest("details");
        if (!menu) return;
        menu.open = false;
        menu.querySelector("summary")?.focus();
    }

    // The arrow keys open the menu and walk its rows, as they do in a menu anywhere. Enter and
    // Space open it too, and Escape closes it: the browser and `dismissibleMenu` see to those.
    function onMenuKeydown(event: KeyboardEvent & { currentTarget: HTMLDetailsElement }): void {
        const menu = event.currentTarget;
        const items = [...menu.querySelectorAll<HTMLElement>(".gk-menu-item")];
        const at = items.indexOf(document.activeElement as HTMLElement);
        let next: number;
        if (event.key === "ArrowDown") next = at + 1;
        else if (event.key === "ArrowUp") next = at === -1 ? items.length - 1 : at - 1;
        else if (event.key === "Home" && menu.open) next = 0;
        else if (event.key === "End" && menu.open) next = items.length - 1;
        else return;
        event.preventDefault();
        menu.open = true;
        // The rows wrap round, so a held key never leaves the menu.
        items.at(((next % items.length) + items.length) % items.length)?.focus();
    }
</script>

<div
    class="install"
    data-testid="marketing-{placement}-install"
    data-platform={platform ?? "pending"}
>
    {#if offer}
        {@const main = offer.primary}
        <div class={["install__split", main.kind === "file" && offer.more.length > 0 && "install__split--joined"]}>
            {#if main.kind === "store"}
                <!-- Google's badge is the button, drawn as Google draws it and no other way. -->
                <a
                    href={main.href}
                    class="install__badge"
                    aria-label={offer.label}
                    aria-describedby={MARKETING_EXTERNAL_NOTE_ID}
                    data-testid="marketing-install-main"
                    data-install={main.action}
                    onclick={() => pressed(main)}
                >
                    <GooglePlayBadge class="install__badge-picture" />
                </a>
            {:else}
                <a
                    href={main.installer.href}
                    class="gk-button gk-button--primary install__main"
                    data-variant="primary"
                    data-testid="marketing-install-main"
                    data-install={main.action}
                    onclick={() => pressed(main)}
                >
                    {#if platform === "windows" || platform === "linux"}
                        <PlatformGlyph {platform} class="size-[1.125rem] shrink-0" />
                    {/if}
                    {offer.label}
                </a>
            {/if}
            {#if offer.more.length > 0}
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <details
                    class="install__more group"
                    onkeydown={onMenuKeydown}
                    {@attach dismissibleMenu}
                >
                    <summary
                        class="gk-button gk-button--primary install__toggle"
                        aria-label={offer.moreLabel}
                        data-testid="marketing-install-more"
                    >
                        <svg
                            class="size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open:rotate-180"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                            aria-hidden="true"
                        >
                            <path
                                fill-rule="evenodd"
                                d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                                clip-rule="evenodd"
                            />
                        </svg>
                    </summary>
                    <ul class="gk-menu install__menu z-(--z-menu)" data-testid="marketing-install-menu">
                        {#each offer.more as choice (choice.target.action)}
                            {@const target = choice.target}
                            <li>
                                <a
                                    href={target.kind === "file" ? target.installer.href : target.href}
                                    class="gk-menu-item"
                                    data-install={target.action}
                                    onclick={(event) => chosen(event, target)}
                                >
                                    {#if target.action === "install_android_apk"}
                                        <PlatformGlyph platform="android" class="install__row-icon" />
                                    {:else}
                                        <!-- An arrow into a tray: the Client's `download` icon (icons.ts). -->
                                        <svg
                                            class="install__row-icon"
                                            viewBox="0 0 16 16"
                                            fill="none"
                                            stroke="currentColor"
                                            stroke-width="1.4"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                            aria-hidden="true"
                                        >
                                            <path d="M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10" />
                                        </svg>
                                    {/if}
                                    {choice.label}
                                </a>
                            </li>
                        {/each}
                    </ul>
                </details>
            {/if}
        </div>
    {:else if platform === "apple"}
        <p class="install__note" data-testid="marketing-install-apple">
            Mac and iOS apps are planned. The web app installs from Safari.
        </p>
    {:else if platform === "other"}
        <a href={downloadsHref} class="gk-button gk-button--primary w-full" data-variant="primary" data-testid="marketing-install-all">
            All Downloads
        </a>
    {:else}
        <!-- With scripts off the platform is never read, so the place holds the way to every download. -->
        <noscript>
            <a href={downloadsHref} class="gk-button gk-button--primary w-full" data-variant="primary">All Downloads</a>
        </noscript>
    {/if}
</div>

<style>
    /* As tall as Google's badge on every platform, and before the platform is known, so the row
       is one height whatever this holds. */
    .install {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        min-height: 2.75rem;
    }

    /* The menu hangs from this, the whole width of the place, and not from its own button: beside
       Google's badge the button stands in the middle of a phone's screen, where a menu hung from
       it would run off the left edge. */
    .install__split {
        position: relative;
        display: flex;
        align-items: stretch;
        justify-content: center;
        gap: 0.5rem;
        width: 100%;
    }
    .install__main {
        flex: 1;
        min-width: 0;
    }
    .install__more {
        display: flex;
    }
    /* The menu's button holds a chevron alone: the button's own shape, without its minimum width. */
    .install__toggle {
        min-width: 0;
        height: 100%;
        padding-inline: 0.625rem;
        list-style: none;
    }
    .install__toggle::-webkit-details-marker {
        display: none;
    }

    /* A split button: the two halves of one filled button, a hair apart, so the page shows
       between them as the rule a filled button cannot draw in its own colour. */
    .install__split--joined {
        gap: 1px;
    }
    .install__split--joined .install__main {
        border-start-end-radius: 0;
        border-end-end-radius: 0;
    }
    .install__split--joined .install__toggle {
        border-start-start-radius: 0;
        border-end-start-radius: 0;
    }
    /* The focus ring of either half is drawn over the other's edge. */
    .install__split--joined .install__main:focus-visible,
    .install__split--joined .install__toggle:focus-visible {
        position: relative;
        z-index: 1;
    }

    /* Under the buttons, from the right edge of the place. */
    .install__menu {
        position: absolute;
        top: 100%;
        right: 0;
        margin-top: 0.375rem;
        list-style: none;
        white-space: nowrap;
    }
    :global(.install__row-icon) {
        flex: none;
        width: 1rem;
        height: 1rem;
        color: var(--gk-text-muted);
    }

    .install__badge {
        display: inline-flex;
        border-radius: 0.5rem;
    }
    .install__badge:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
    }
    :global(.install__badge-picture) {
        display: block;
        width: auto;
        height: 2.75rem;
    }

    .install__note {
        margin: 0;
        color: var(--gk-text-muted);
        font-size: 0.875rem;
        line-height: 1.25rem;
        text-align: center;
        text-wrap: balance;
    }
    /* Beside the two buttons the sentence starts where a third button would. */
    @media (min-width: 40rem) {
        .install__note {
            text-align: start;
        }
    }
</style>
