/**
 * A Map Block's [[Current Location]] (ADR 0119, amendment of 2026-11-30): where the device says the
 * person is, read once each time they press the map's Current location button, and what the map
 * then does with it.
 *
 * Read through the browser's Geolocation API, which asks the person first. Nothing here keeps the
 * answer: the location becomes part of a document only when the person adds it as a place, and a
 * place holds nothing to say where its point came from.
 *
 * Framework-free, so what a reading leads to is tested without a map or a browser.
 */
import type { MapPoint } from '#lib/document/map-text.js'

import { formatDistance } from './map-geometry'

/** One reading: a point, and how far from it the person may be. */
export interface CurrentLocationFix {
    point: MapPoint
    /** The radius, in metres, the device says the person is within (the Geolocation API's `accuracy`). */
    accuracy: number
}

/** What one reading gave. */
export type CurrentLocationReading =
    | { kind: 'found'; fix: CurrentLocationFix }
    /** The person, the browser or the app refused to give the location. */
    | { kind: 'refused' }
    /** The device could not tell: location switched off, or no signal of any kind. */
    | { kind: 'unavailable' }
    /** No answer before `LOCATION_TIMEOUT_MS`. */
    | { kind: 'slow' }

/** Where a Map Block reads the Current Location from. */
export interface CurrentLocationSource {
    read(): Promise<CurrentLocationReading>
}

/** How long to wait for the device. A GPS that starts cold can take this long, even outdoors. */
export const LOCATION_TIMEOUT_MS = 20_000
/** A reading this recent (ms) still says where the person is, and answers at once. */
const LOCATION_MAX_AGE_MS = 10_000
/**
 * A fix this good, in metres, is close enough to name as a place at once. A worse one, such as a
 * laptop's guess from the networks round it, is shown, and the person clicks where the place is.
 */
export const PLACE_ACCURACY_M = 100

// The Geolocation API's error codes (GeolocationPositionError), written out: the constants are
// not defined outside a browser.
const PERMISSION_DENIED = 1
const TIMEOUT = 3

/** The Current Location from the browser's Geolocation API. */
export function browserCurrentLocation(geolocation: Pick<Geolocation, 'getCurrentPosition'>): CurrentLocationSource {
    return {
        read: () =>
            new Promise((resolve) => {
                try {
                    geolocation.getCurrentPosition(
                        (position) =>
                            resolve({
                                kind: 'found',
                                fix: { point: { lat: position.coords.latitude, lon: position.coords.longitude }, accuracy: position.coords.accuracy },
                            }),
                        (error) => {
                            console.warn('[maps] The device gave no location.', error.code, error.message)
                            resolve(error.code === PERMISSION_DENIED ? { kind: 'refused' } : error.code === TIMEOUT ? { kind: 'slow' } : { kind: 'unavailable' })
                        },
                        { enableHighAccuracy: true, timeout: LOCATION_TIMEOUT_MS, maximumAge: LOCATION_MAX_AGE_MS },
                    )
                } catch (error) {
                    console.warn('[maps] The device could not be asked for its location.', error)
                    resolve({ kind: 'unavailable' })
                }
            }),
    }
}

/**
 * Whether a Map Block offers the Current Location here: in a browser, and in the Android app, which
 * asks Android for it. The desktop app refuses every page the device's location, so a button there
 * could only ever fail. A device with no Geolocation API at all has nothing to read. `platform` is
 * the Native App's system (`nativePlatform()`), or null in a browser.
 */
export function offersCurrentLocation(platform: string | null, hasGeolocation: boolean): boolean {
    if (!hasGeolocation) return false
    return platform === null || platform === 'android'
}

/** What the map says when the location was refused, naming the button to press once it is allowed. */
export const LOCATION_REFUSED_NOTE =
    "EtherPK is not allowed to use this device's location. Allow location for EtherPK in the browser's or the device's settings, then select Current location again."
export const LOCATION_UNAVAILABLE_NOTE = "This device could not find its location. Check that location is switched on in the device's settings, then try again."
export const LOCATION_SLOW_NOTE = 'This device took too long to find its location. Try again, outdoors or near a window if you can.'

/** What the map says over a fix too rough to name a place by. */
export function roughLocationNote(accuracy: number): string {
    return `This device knows its location only to within about ${formatDistance(accuracy)}. The circle shows where it could be.`
}

/** The line under a located place's name while it is being named. */
export function accuracyLine(accuracy: number): string {
    return `Accurate to about ${formatDistance(accuracy)}`
}

/** What the map does once a reading comes back. */
export type LocationOutcome =
    /** Show the location and open the name sheet on it. */
    | { kind: 'name'; fix: CurrentLocationFix }
    /** Show the location, say how rough it is, and wait for a click where the place is. */
    | { kind: 'place-by-hand'; fix: CurrentLocationFix; note: string }
    /** Show the location, and nothing more. */
    | { kind: 'show'; fix: CurrentLocationFix; note: string | null }
    | { kind: 'failed'; note: string }

/**
 * What a reading leads to. `editable` is whether the map can be changed; `busy` is whether the
 * person started something else while the device was finding the location (a place, a route, a
 * search's result), which a sheet opening of its own accord would cut across.
 */
export function locationOutcome(reading: CurrentLocationReading, situation: { editable: boolean; busy: boolean }): LocationOutcome {
    if (reading.kind === 'refused') return { kind: 'failed', note: LOCATION_REFUSED_NOTE }
    if (reading.kind === 'unavailable') return { kind: 'failed', note: LOCATION_UNAVAILABLE_NOTE }
    if (reading.kind === 'slow') return { kind: 'failed', note: LOCATION_SLOW_NOTE }
    const { fix } = reading
    const precise = fix.accuracy <= PLACE_ACCURACY_M
    if (!situation.editable || situation.busy) return { kind: 'show', fix, note: precise ? null : roughLocationNote(fix.accuracy) }
    return precise ? { kind: 'name', fix } : { kind: 'place-by-hand', fix, note: roughLocationNote(fix.accuracy) }
}
