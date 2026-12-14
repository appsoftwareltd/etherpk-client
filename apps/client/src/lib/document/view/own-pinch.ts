/**
 * A surface with a zoom of its own (a Mind Map, the PDF reader) keeps the browser's pinch off itself.
 * Two fingers there zoom the map or the page of the PDF, never the whole app.
 *
 * `touch-action` on the surface says the same in CSS, and is what most browsers go by. Two things it
 * does not reach are refused here:
 *
 *  - Safari tells a pinch as `gesturestart` and `gesturechange`, and zooms the page, or shows its tabs,
 *    unless they are refused.
 *  - A pinch with one finger on a part that scrolls or is pressed (a toolbar, a list) is the browser's
 *    to take by that part's `touch-action`, so a touch event with two fingers down is refused too.
 *
 * One finger is left alone: it scrolls a list and presses a button as anywhere.
 */
export function keepPinchFromBrowser(element: HTMLElement, signal: AbortSignal): void {
    const options = { passive: false, signal }
    const refuse = (event: Event) => {
        if (event.cancelable) event.preventDefault()
    }
    const refuseTwo = (event: Event) => {
        if ((event as TouchEvent).touches.length >= 2) refuse(event)
    }
    element.addEventListener('gesturestart', refuse, options)
    element.addEventListener('gesturechange', refuse, options)
    element.addEventListener('touchstart', refuseTwo, options)
    element.addEventListener('touchmove', refuseTwo, options)
}

/** {@link keepPinchFromBrowser} as an attachment: `{@attach ownPinch}` on the surface's outermost element. */
export function ownPinch(element: HTMLElement): () => void {
    const abort = new AbortController()
    keepPinchFromBrowser(element, abort.signal)
    return () => abort.abort()
}
