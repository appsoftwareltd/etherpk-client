/** The Frame Runtime as the build bundled it (extension-frame-plugin.ts, ADR 0236). */
declare module 'virtual:etherpk-extension-frame' {
    /** The runtime's one script, as it is written into the frame page. */
    export const script: string
    /** The script's SHA-256, base64: what the page's policy allows it by. */
    export const hash: string
}
