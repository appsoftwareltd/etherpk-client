<script lang="ts">
    /**
     * The Quick Note page (ADR 0230): a note put down without opening a graph, from the installed
     * app's Quick note shortcut, ChromeOS's note taking and the Graphs page. It starts with an empty
     * box; a share waiting for a graph that would not open is shown again, as on `/share`.
     */
    import QuickNotePage from "#lib/share/QuickNotePage.svelte";

    const nothing = { title: null, text: null, url: null, files: null, leftOut: 0 };
</script>

<QuickNotePage data={nothing} mode="quick-note" />
