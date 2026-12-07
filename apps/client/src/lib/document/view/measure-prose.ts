/**
 * Measure the prose font's space and dash under `root` into `--ref-space` and `--ref-dash`, the two
 * widths the editor builds its outline from, for a quoted outline (`QuotedOutline.svelte`) to lay
 * its rows as the editor does. Measured again when the element is resized, since a font change or
 * a zoom moves them, and once the page's fonts have loaded. An attachment: returns its teardown.
 */
export function measureProse(root: HTMLElement): () => void {
    const context = document.createElement('canvas').getContext('2d')
    const measure = () => {
        const style = getComputedStyle(root)
        if (!context || !style.font.trim()) return
        context.font = style.font
        const space = context.measureText(' ').width
        const dash = context.measureText('-').width
        if (!(space > 0) || !(dash > 0)) return
        root.style.setProperty('--ref-space', `${space.toFixed(3)}px`)
        root.style.setProperty('--ref-dash', `${dash.toFixed(3)}px`)
    }
    measure()
    void document.fonts?.ready.then(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
}
