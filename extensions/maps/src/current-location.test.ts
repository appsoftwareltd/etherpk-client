import { describe, expect, it } from 'vitest'

import {
    browserCurrentLocation,
    LOCATION_REFUSED_NOTE,
    LOCATION_SLOW_NOTE,
    LOCATION_UNAVAILABLE_NOTE,
    locationOutcome,
    offersCurrentLocation,
    PLACE_ACCURACY_M,
    roughLocationNote,
} from './current-location'

// A Map Block's Current Location (ADR 0119, amendment of 2026-11-30): what one reading of the
// device's location gives, and what the map does with it.

const garden = { lat: 50.7486, lon: -4.0789 }
const fix = (accuracy: number) => ({ point: garden, accuracy })

/** A Geolocation that answers once with `answer`, and records the options it was asked with. */
function geolocation(answer: { position?: { latitude: number; longitude: number; accuracy: number }; code?: number }) {
    const asked: PositionOptions[] = []
    return {
        asked,
        getCurrentPosition(success: PositionCallback, failure?: PositionErrorCallback | null, options?: PositionOptions) {
            asked.push(options ?? {})
            if (answer.position) success({ coords: answer.position } as GeolocationPosition)
            else failure?.({ code: answer.code } as GeolocationPositionError)
        },
    }
}

describe('reading the device’s location', () => {
    it('gives the point and how far out the device says it may be', async () => {
        const device = geolocation({ position: { latitude: 50.7486, longitude: -4.0789, accuracy: 12 } })
        expect(await browserCurrentLocation(device).read()).toEqual({ kind: 'found', fix: { point: garden, accuracy: 12 } })
    })

    it('asks for the best fix the device has, a recent one being as good', async () => {
        const device = geolocation({ position: { latitude: 0, longitude: 0, accuracy: 5 } })
        await browserCurrentLocation(device).read()
        expect(device.asked[0]).toMatchObject({ enableHighAccuracy: true })
        expect(device.asked[0].timeout).toBeGreaterThan(0)
        expect(device.asked[0].maximumAge).toBeGreaterThan(0)
    })

    it('tells a refusal, a device that cannot tell and one that takes too long apart', async () => {
        expect(await browserCurrentLocation(geolocation({ code: 1 })).read()).toEqual({ kind: 'refused' })
        expect(await browserCurrentLocation(geolocation({ code: 2 })).read()).toEqual({ kind: 'unavailable' })
        expect(await browserCurrentLocation(geolocation({ code: 3 })).read()).toEqual({ kind: 'slow' })
    })

    it('takes a device that throws for one that cannot tell', async () => {
        const device = {
            getCurrentPosition() {
                throw new Error('no location service')
            },
        }
        expect(await browserCurrentLocation(device).read()).toEqual({ kind: 'unavailable' })
    })
})

describe('where the map offers it', () => {
    it('is offered in a browser and in the Android app, where the device has a location', () => {
        expect(offersCurrentLocation(null, true)).toBe(true)
        expect(offersCurrentLocation('android', true)).toBe(true)
    })

    it('is not offered in the desktop app, which refuses it, or where there is no location at all', () => {
        for (const platform of ['windows', 'linux', 'macos'] as const) expect(offersCurrentLocation(platform, true)).toBe(false)
        expect(offersCurrentLocation(null, false)).toBe(false)
    })
})

describe('what the map does with a reading', () => {
    const editable = { editable: true, busy: false }

    it('opens the name sheet on a fix good enough to name a place by', () => {
        expect(locationOutcome({ kind: 'found', fix: fix(PLACE_ACCURACY_M) }, editable)).toEqual({ kind: 'name', fix: fix(PLACE_ACCURACY_M) })
        expect(locationOutcome({ kind: 'found', fix: fix(8) }, editable)).toEqual({ kind: 'name', fix: fix(8) })
    })

    it('shows a rough fix and leaves the person to click where the place is, saying how rough it is', () => {
        expect(locationOutcome({ kind: 'found', fix: fix(3000) }, editable)).toEqual({ kind: 'place-by-hand', fix: fix(3000), note: roughLocationNote(3000) })
        expect(roughLocationNote(3000)).toContain('3.0 km')
    })

    it('only shows the location on a map that cannot be changed', () => {
        const readOnly = { editable: false, busy: false }
        expect(locationOutcome({ kind: 'found', fix: fix(8) }, readOnly)).toEqual({ kind: 'show', fix: fix(8), note: null })
        expect(locationOutcome({ kind: 'found', fix: fix(3000) }, readOnly)).toEqual({ kind: 'show', fix: fix(3000), note: roughLocationNote(3000) })
    })

    it('only shows the location when the person started something else while it was found', () => {
        expect(locationOutcome({ kind: 'found', fix: fix(8) }, { editable: true, busy: true })).toEqual({ kind: 'show', fix: fix(8), note: null })
    })

    it('says what to do when no location came', () => {
        expect(locationOutcome({ kind: 'refused' }, editable)).toEqual({ kind: 'failed', note: LOCATION_REFUSED_NOTE })
        expect(locationOutcome({ kind: 'unavailable' }, editable)).toEqual({ kind: 'failed', note: LOCATION_UNAVAILABLE_NOTE })
        expect(locationOutcome({ kind: 'slow' }, editable)).toEqual({ kind: 'failed', note: LOCATION_SLOW_NOTE })
    })

    it('names the button to press again in a refusal', () => {
        expect(LOCATION_REFUSED_NOTE).toContain('Current location')
    })
})
