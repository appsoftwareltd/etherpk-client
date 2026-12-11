/**
 * Reading and writing the one file an installed app was given, as the single-file adapter needs it
 * (plain/single-file-adapter.ts).
 */
import type { NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'

import type { SingleFile } from '../plain/single-file-adapter.js'
import { writeWithOneRetry } from '../storage/fs/write-retry.js'
import type { NativeFileRef } from './file-ref.js'
import { shell } from './folder-ref.js'

export function nativeSingleFile(file: NativeFileRef, bridge: () => NativeBridge = shell): SingleFile {
    const read = () => bridge().call('files.read', { file: file.nativeId })
    return {
        name: file.name,
        async stat() {
            const { lastModified, size } = await bridge().call('files.stat', { file: file.nativeId })
            return { lastModified, size }
        },
        async read() {
            const { bytes, lastModified, size } = await read()
            return { bytes, lastModified, size }
        },
        write: (bytes, ifStamp) => writeWithOneRetry(() => bridge().call('files.write', { file: file.nativeId, bytes, ...(ifStamp ? { ifStamp } : {}) })),
    }
}
