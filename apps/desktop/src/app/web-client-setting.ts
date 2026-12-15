/**
 * The web Client an organisation sets for the desktop app beside its own Sync Server (ADR 0243): the
 * deployment whose Release Store the app installs Extension Directory releases from.
 *
 * `ETHERPK_WEB_CLIENT` in the environment, or `webClient` in `settings.json` in the app's data folder,
 * the variable first, as the Sync Server is set (`sync-server-setting.ts`). It counts only with a Sync
 * Server set: a published app that uses Managed Sync installs from the web Client it was built with.
 * With a Sync Server set and no web Client, the app offers no directory extension.
 *
 * A value that is there and wrong is logged and told, and the app starts with no directory extension.
 */
import { readFile } from 'node:fs/promises'
import { syncServerOriginOf } from '@appsoftwareltd/etherpk-native-bridge'

export const WEB_CLIENT_VARIABLE = 'ETHERPK_WEB_CLIENT'
export const WEB_CLIENT_KEY = 'webClient'

export interface WebClientSetting {
    /** The web Client's origin, or null. */
    origin: string | null
    /** Where a value that could not be used was written, with the value, or null. */
    problem: { from: string; value: string } | null
}

interface Reading {
    env: Record<string, string | undefined>
    /** The settings file's full path. */
    file: string
    log(message: string, detail?: unknown): void
}

export async function readWebClientSetting({ env, file, log }: Reading): Promise<WebClientSetting> {
    const variable = env[WEB_CLIENT_VARIABLE]?.trim()
    if (variable) return judged(variable, WEB_CLIENT_VARIABLE, log)
    let settings: unknown
    try {
        settings = JSON.parse(await readFile(file, 'utf8'))
    } catch {
        // A file that is not there, or not JSON, is told of by the Sync Server's setting, which reads it too.
        return { origin: null, problem: null }
    }
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings) || !(WEB_CLIENT_KEY in settings)) return { origin: null, problem: null }
    const written = (settings as Record<string, unknown>)[WEB_CLIENT_KEY]
    return judged(typeof written === 'string' ? written : JSON.stringify(written), `${WEB_CLIENT_KEY} in ${file}`, log)
}

function judged(value: string, from: string, log: Reading['log']): WebClientSetting {
    const origin = syncServerOriginOf(value)
    if (origin !== null) return { origin, problem: null }
    log(`${from} is "${value}", which is not a web Client's https address. The app offers no extension from the Extension Directory.`)
    return { origin: null, problem: { from, value } }
}
