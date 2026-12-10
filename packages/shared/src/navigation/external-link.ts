/**
 * A link that opens another site says so: an icon after its words (`ExternalLinkMark.svelte`), and
 * words a screen reader reads after the link's name, from a hidden element the link's
 * `aria-describedby` names. How it opens decides the words, since
 * each is true only where it is:
 *
 *   - `browser`: in a Native App, which hands the address to the system browser (or, for an
 *     account page on Android, a browser tab over the app that returns to it when closed);
 *   - `new-tab`: in a browser, for a link with `target="_blank"`;
 *   - `same-tab`: in a browser, for a link that leaves this site in the same tab.
 */
export type LinkOpening = 'browser' | 'new-tab' | 'same-tab'

const NOTES: Record<LinkOpening, string> = {
    browser: '(opens in your browser)',
    'new-tab': '(opens in a new tab)',
    'same-tab': '(opens another site)',
}

/** The words read after a link that opens another site. */
export function externalLinkNote(opening: LinkOpening): string {
    return NOTES[opening]
}

/** Whether `href`, followed on the page at `here`, leads to another origin. */
export function opensAnotherSite(href: string, here: string): boolean {
    if (!URL.canParse(href, here)) return false
    return new URL(href, here).origin !== new URL(here).origin
}
