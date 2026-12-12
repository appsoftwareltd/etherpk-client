<script lang="ts">
    /**
     * The link to the user docs page on the Stored Recovery Code (ADR 0237). The app says little
     * about storing the code, and this link is where the rest is: the choice dialog, the Sync tab
     * and a graph's member list all carry it, drawn the same way.
     *
     * It opens another site in a new tab, so it carries the open-external mark and a description
     * that says how it opens (Style Guide, Links that open another site).
     */
    import { linkOpening } from "#lib/native/links.js";
    import { externalLinkNote } from "@appsoftwareltd/etherpk-shared";
    import ExternalLinkMark from "@appsoftwareltd/etherpk-shared/external-link-mark";
    import { STORED_RECOVERY_CODE_LINK, STORED_RECOVERY_CODE_URL } from "../stored-recovery-code";

    let {
        label = STORED_RECOVERY_CODE_LINK,
        testId,
        class: extra = "",
    }: {
        /** The link's words: what the page explains, or a label that names the thing. */
        label?: string;
        testId?: string;
        class?: string;
    } = $props();

    const noteId = $props.id();
    const note = externalLinkNote(linkOpening("new-tab"));
</script>

<a href={STORED_RECOVERY_CODE_URL} target="_blank" rel="noopener" aria-describedby={noteId} data-testid={testId} class="gk-link {extra}"
    >{label}<ExternalLinkMark newTab /></a
><span id={noteId} hidden>{note}</span>
