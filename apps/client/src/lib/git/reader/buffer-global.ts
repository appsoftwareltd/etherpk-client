/** `isomorphic-git` uses Node's Buffer by its global name. Imported before it, in the Worker alone. */
import { Buffer } from 'buffer'

;(globalThis as { Buffer?: unknown }).Buffer ??= Buffer
