/**
 * What a person is told when a file could not be uploaded, and what the console is told. A fault
 * is told twice: the console gets the error, with the request that failed and its status, and the
 * person gets what happened, why and what to do, never a request or a status code (Style Guide,
 * Messages).
 *
 * Every route that uploads into a graph as an Activity says it this way: the upload dialog, a drop,
 * a paste, a paste from a web page and the Library's Upload files. A file kept on this device for
 * want of the Sync Server is not a failure, and never reaches here (ADR 0143).
 */
import { AssetRefusedError, HttpFailure } from './synced/server-asset-store'

/** The plain words for an upload of `names` that failed with `error`. A sentence the app wrote for the person passes through. */
export function uploadFailureMessage(error: unknown, names: readonly string[]): string {
    const one = names.length === 1
    if (error instanceof AssetRefusedError) {
        // The refusal reads as the end of a sentence: "it is larger than your plan's limit …".
        return `${one ? `${names[0]} was not uploaded` : 'Not every file was uploaded'}, because ${error.message}.`
    }
    if (error instanceof HttpFailure) {
        if (error.status === 413) return `${one ? `${names[0]} was not uploaded` : 'Not every file was uploaded'}, because the Sync Server does not accept a file this large.`
        return one
            ? `The Sync Server refused to store ${names[0]}. Try again in a moment. If it is refused again, the server needs attention.`
            : 'The Sync Server refused to store the files. Try again in a moment. If they are refused again, the server needs attention.'
    }
    // What the JavaScript engine throws (a regular expression too large to compile, a property of
    // undefined) is a fault in EtherPK, never a sentence written for the person: its message goes to
    // the console only, with the rest of the detail.
    if (isEngineFault(error)) {
        return `${one ? `${names[0]} was not uploaded` : 'Not every file was uploaded'}, because of an unexpected error. Try again. If it fails again, the details are in the browser console.`
    }
    return error instanceof Error ? error.message : String(error)
}

/** An error the JavaScript engine raised, as opposed to one the app wrote for the person. */
function isEngineFault(error: unknown): boolean {
    return error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError || error instanceof ReferenceError
}

/**
 * The error an upload's Activity fails with: the plain words, with the original as its cause, after
 * the original is logged. A cancellation is handed back as it is, so it still reads as one.
 */
export function explainUploadFailure(error: unknown, names: readonly string[]): Error {
    if (error instanceof DOMException && error.name === 'AbortError') return error
    console.warn('[upload] a file could not be uploaded', error)
    return new Error(uploadFailureMessage(error, names), { cause: error })
}
