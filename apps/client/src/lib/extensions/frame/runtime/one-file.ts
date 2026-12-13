/**
 * An extension in frames is one module file (ADR 0236): the Client hands a frame the main module's
 * text, and the Frame Runtime runs it from a `blob:` address, where a relative import has nothing to
 * resolve against. A bundler's split chunks pass in a test page and fail only in EtherPK, with a
 * browser message that does not say why, so a module that cannot start is read for the file it
 * imports, and the reason names it.
 */

/**
 * The other files a module imports: each specifier that starts with `./`, `../` or `/`, in a static
 * import, an `export … from`, or a dynamic `import()`. Read from the text, so a string that reads
 * like one is found too: it is only ever read for a module that has already failed to start.
 */
export function importsOfOtherFiles(code: string): string[] {
    const found: string[] = []
    for (const match of code.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*(["'`])(\.{0,2}\/[^"'`\n]*)\1/g)) found.push(match[2])
    return found
}

/** Why a main module that failed to start did, when it imports another file, or null when it does not. */
export function splitModuleReason(displayName: string, code: string): string | null {
    const [first] = importsOfOtherFiles(code)
    if (first === undefined) return null
    return `The main module of ${displayName} imports another file, "${first}". An extension that runs in frames is built as one file.`
}
