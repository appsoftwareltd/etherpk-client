/**
 * How tall a person has made each part editor by dragging the handle under it (ADR 0170, ADR 0224):
 * the [[Task Editor]]'s description, comments and additional context, and the fields of an
 * extension's form or Block Editor, such as a Flashcard's Question and Answer. Kept on this device
 * for every dialog on it, in every graph, like a board's own state: it suits a screen, not a task,
 * so it is never synced. A part with no height kept is drawn at its own.
 *
 * The key is the one the Kanban extension kept the Task Editor's heights under, so a height chosen
 * before the box moved into the Client is still read. A height that is not a positive number is
 * left out, the rest kept.
 *
 * Storage that throws (a private window, blocked site data) keeps nothing and never throws.
 */
import { z } from 'zod'

const KEY = 'etherpk-kanban-task-editor-part-heights'

/** A part's name: `description`, `comments`, `additionalContext`, or a dialog field's own (`form-answer`). */
export type EditorPart = string

const heightsSchema = z.record(z.string(), z.unknown())
type Heights = Record<EditorPart, number>

export interface PartHeights {
    /** The height `part` was last given on this device, in CSS pixels, or null for none. */
    get(part: EditorPart): number | null
    set(part: EditorPart, height: number): void
}

export function createPartHeights(storage: Storage | undefined = globalThis.localStorage): PartHeights {
    function read(): Heights {
        try {
            const raw = storage?.getItem(KEY)
            if (!raw) return {}
            const parsed = heightsSchema.safeParse(JSON.parse(raw))
            if (!parsed.success) return {}
            return Object.fromEntries(Object.entries(parsed.data).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0))
        } catch {
            return {}
        }
    }
    return {
        get: (part) => read()[part] ?? null,
        set(part, height) {
            try {
                storage?.setItem(KEY, JSON.stringify({ ...read(), [part]: Math.round(height) }))
            } catch {
                // Not kept: the part opens at its own height next time, which loses nothing.
            }
        },
    }
}
