<!--
    A text link of the home page that says so when it leads to another site (Style Guide, Links
    that open another site): the open-external icon after its words, and "(opens another site)"
    read after its name, from the hidden note the page draws once (`MARKETING_EXTERNAL_NOTE_ID`).
    The same link is on this site in one copy of the page and on another in the other (the hosted
    app from Corporate, the docs from anywhere), so the page it is drawn on decides.
-->
<script lang="ts" module>
    /** The id of the hidden note a link to another site is described by. The home page draws it. */
    export const MARKETING_EXTERNAL_NOTE_ID = "marketing-external-note";
</script>

<script lang="ts">
    import { page } from "$app/state";
    import type { Snippet } from "svelte";
    import ExternalLinkMark from "../navigation/ExternalLinkMark.svelte";
    import { opensAnotherSite } from "../navigation/external-link";

    let { href, class: className = "gk-link", children }: { href: string; class?: string; children: Snippet } = $props();

    const elsewhere = $derived(opensAnotherSite(href, page.url.href));
</script>

<a {href} class={className} aria-describedby={elsewhere ? MARKETING_EXTERNAL_NOTE_ID : undefined}>{@render children()}{#if elsewhere}<ExternalLinkMark />{/if}</a>
