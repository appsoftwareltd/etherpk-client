/**
 * What the Extensions settings say where no Extension Directory can be read: for an extension the
 * person's account has that this device does not run (`pending`), and in place of the Directory's
 * list (`listing`). A Native App reads the Directory from its deployment's Release Store (ADR 0243): one
 * with none, such as an app pointed at an organisation's own Sync Server with no web Client set beside
 * it, says so, and where an extension does run. A deployment that set no Directory keeps words about itself.
 */
export function directoryOffWords(nativeApp: boolean): { pending: string; listing: string } {
    if (nativeApp) {
        return {
            pending: "This app has no EtherPK web address to install extensions from, so it can't be installed here. It runs when you use EtherPK in a browser.",
            listing: "This app has no EtherPK web address to install extensions from. Use EtherPK in a browser to install one.",
        }
    }
    return {
        pending: "This EtherPK has no Extension Directory, so it can't be installed here.",
        listing: 'This EtherPK has no Extension Directory, so there are no other extensions to install.',
    }
}
