/**
 * The Current location button (ADR 0119, amendment of 2026-11-30): a MapLibre control in the lower
 * right, above the zoom buttons, drawn as they are, with MapLibre's own locate icon. It only tells
 * its map it was pressed; the Map Block reads the location and decides what follows
 * (`current-location.ts`).
 *
 * Never disabled: a press on a device that refused the location says, on the map, how to allow it,
 * where a disabled button could only show a tooltip a finger cannot reach. MapLibre's own
 * GeolocateControl disables itself on a refusal, which is why it is not used.
 */
import type { IControl } from 'maplibre-gl'

/** The button's name, its tooltip and the words the map's notices use for it. */
export const CURRENT_LOCATION_LABEL = 'Current location'

export class CurrentLocationControl implements IControl {
    private group: HTMLElement | null = null
    private button: HTMLButtonElement | null = null

    constructor(private readonly pressed: () => void) {}

    onAdd(): HTMLElement {
        const group = document.createElement('div')
        group.className = 'maplibregl-ctrl maplibregl-ctrl-group'
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'maplibregl-ctrl-geolocate'
        button.title = CURRENT_LOCATION_LABEL
        button.setAttribute('aria-label', CURRENT_LOCATION_LABEL)
        button.dataset.testid = 'map-current-location'
        const icon = document.createElement('span')
        icon.className = 'maplibregl-ctrl-icon'
        icon.setAttribute('aria-hidden', 'true')
        button.append(icon)
        button.addEventListener('click', this.pressed)
        group.append(button)
        this.group = group
        this.button = button
        return group
    }

    onRemove(): void {
        this.button?.removeEventListener('click', this.pressed)
        this.group?.remove()
        this.group = null
        this.button = null
    }

    /** The icon turns while the device looks for the location, and the button says it is busy. */
    setBusy(busy: boolean): void {
        if (!this.button) return
        this.button.classList.toggle('maplibregl-ctrl-geolocate-waiting', busy)
        if (busy) this.button.setAttribute('aria-busy', 'true')
        else this.button.removeAttribute('aria-busy')
    }
}
