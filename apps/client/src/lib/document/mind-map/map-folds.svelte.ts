/**
 * The folds of a [[Mind Map]]: which [[Node]]s have the Nodes under them hidden. A fold is kept on
 * this device, by the Node's words and its ancestors', as the editor's folds are kept
 * (`fold-memory.ts`): it is no part of the page. The entry is under the graph and the page's name
 * (`map-device-memory.ts`).
 */

import { bulletContent } from '../outliner'
import { foldFingerprint } from '../view/augmentations/fold-memory'
import type { MapPage } from './map-page.svelte'
import type { MapNode } from './node-tree'
import { withoutWrittenId } from './written-id'

export class MapFolds {
    private keys = $state.raw<Set<string>>(new Set())
    /** The lines of the Nodes folded. */
    readonly folded = $derived.by(() => new Set(this.page.tree.nodes.filter((n) => n.children.length > 0 && this.keys.has(this.keyOf(n))).map((n) => n.line)))

    /** `storeKey` is the entry the folds are kept under (`mapFoldsKey`), or null for a map that keeps none past this visit. */
    constructor(
        private readonly storeKey: string | null,
        private readonly page: Pick<MapPage, 'lines' | 'tree'>,
    ) {
        this.keys = this.read()
    }

    /** A Node's fold key: its words and its ancestors', as the editor's folds are kept. */
    private keyOf(node: MapNode): string {
        const path: string[] = []
        for (let n: MapNode | null = node; n; n = n.parent) path.unshift(bulletContent(withoutWrittenId(this.page.lines[n.line])).trim())
        return foldFingerprint(path.join('\n'))
    }

    private read(): Set<string> {
        if (this.storeKey === null) return new Set()
        try {
            return new Set(JSON.parse(localStorage.getItem(this.storeKey) ?? '[]') as string[])
        } catch {
            return new Set()
        }
    }

    /** The Nodes under `node` folded away, or shown again. */
    readonly toggle = (node: MapNode): void => {
        const key = this.keyOf(node)
        const next = new Set(this.keys)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        this.keys = next
        if (this.storeKey === null) return
        try {
            localStorage.setItem(this.storeKey, JSON.stringify([...next]))
        } catch {
            // Private browsing: the fold holds for this visit.
        }
    }
}
