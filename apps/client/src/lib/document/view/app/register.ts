/**
 * Registers the App Block (ADR 0219) for a graph's editors: the widget over an `app` fence, with what
 * it needs from the open graph. A core block, registered by the Client and never by an extension:
 * `app` is one of the words no extension may take (`CLIENT_FENCE_WORDS`).
 */
import { isNativeApp } from '#lib/native/bridge.js'
import type { ContributionRegistry } from '#lib/surface/index.js'
import { currentWorkspaceServices, workspaceService } from '#lib/workspace/workspace-services.js'

import { tryGetActiveAssetStore } from '../../active-asset-store'
import { APP_FENCE_INFO } from '../../app/app-block'
import { registerInteractiveFence } from '../augmentations/interactive-fence-contract'
import { type AppFenceDeps, createAppFence } from './app-fence'
import { type AppRunMemory, browserAppRunStorage, createAppRunMemory } from './app-run-memory'
import { createGraphSharing } from './app-sharing'

/** The id an editor outside a graph remembers its apps under (a dev harness). */
const NO_GRAPH = 'no-graph'

/** `overrides` stand in for what the open graph would answer, for a harness that has no graph. */
export function registerAppBlock(registry: ContributionRegistry, overrides: Partial<AppFenceDeps> = {}): () => void {
    const memories = new Map<string, AppRunMemory>()
    const memory = (): AppRunMemory => {
        const graphId = currentWorkspaceServices()?.graphId ?? NO_GRAPH
        let held = memories.get(graphId)
        if (!held) {
            held = createAppRunMemory(graphId, browserAppRunStorage())
            memories.set(graphId, held)
        }
        return held
    }
    const shared = createGraphSharing({
        backend: () => workspaceService('backend'),
        graphId: () => currentWorkspaceServices()?.graphId,
        api: () => workspaceService('syncServer')?.()?.api ?? null,
    })
    return registerInteractiveFence(registry, APP_FENCE_INFO, createAppFence({ assets: () => tryGetActiveAssetStore(), shared, memory, nativeApp: isNativeApp, ...overrides }))
}
