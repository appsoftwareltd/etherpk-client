<script lang="ts">
    /** The [[Share Target]]'s page: the Quick Note page, with what the share sheet handed over in the box. */
    import QuickNotePage from "#lib/share/QuickNotePage.svelte";

    import type { PageData } from "./$types";

    let { data }: { data: PageData } = $props();
</script>

<QuickNotePage {data} mode="share" />
