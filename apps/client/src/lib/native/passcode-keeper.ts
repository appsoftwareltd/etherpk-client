/**
 * Where the desktop app keeps the Device Passcode's key between sessions, when the person asks it
 * to (`passcode.*`, ADR 0129 as amended 2026-11-28): the system's own store, sealed to their login on
 * Windows or in the login keyring on Linux. None in a browser, or where the shell has no such store.
 */
import type { PasscodeKeeper } from '#lib/sync/device-passcode.js'
import { hasNativeFeature, nativeBridge } from './bridge.js'

function shell() {
    const bridge = nativeBridge()
    if (!bridge) throw new Error('There is no Native App to keep the passcode in')
    return bridge
}

export const nativePasscodeKeeper: PasscodeKeeper = {
    available: () => hasNativeFeature('rememberPasscode'),
    recall: () => shell().call('passcode.recall', {}),
    remember: (key) => shell().call('passcode.remember', { key }),
    forget: () => shell().call('passcode.forget', {}),
}
