<!--
    The icon a link that opens another site carries after its words: the Client's `open-external`
    (`icons.ts`), drawn the same here for the Sync Server and Corporate. Put it inside the `<a>`, and
    point the `<a>`'s `aria-describedby` at a hidden element holding `externalLinkNote(opening)`,
    which a screen reader reads after the link's name: how the link opens (external-link.ts). The
    icon itself is hidden from it.
-->
<svg
    data-external-link-mark
    class="ml-1 inline-block h-[0.9em] w-[0.9em] shrink-0 align-[-0.1em]"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
><path d="M9 3h4v4M13 3 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></svg>
