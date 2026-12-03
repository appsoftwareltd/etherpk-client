/**
 * CodeMirror's default keymap as the document editor binds it, under the outliner's keys
 * (cm-document.ts): every binding except the two that toggle a comment, and without Alt with the
 * left or right arrow on Windows and Linux.
 *
 * `defaultKeymap` binds `Mod-/` to `toggleComment` and `Alt-A` (Shift+Alt+A) to
 * `toggleBlockComment`, and the markdown language gives both `<!--` and `-->` to write. An HTML
 * comment is no part of the document format, and `Mod+/` is the workspace's key for the Keyboard
 * Shortcuts card (keyboard-shortcuts.ts), bound on the window: with CodeMirror's binding in place
 * the one press opened the card and wrapped the caret's line in a comment as well. Left unbound
 * here, the editor does not handle either chord, so `Mod+/` reaches the window alone.
 *
 * It also binds `Alt-ArrowLeft` and `Alt-ArrowRight` to a caret move by syntax unit. On Windows and
 * Linux those are the keys for Back and Forward (keyboard-shortcuts.ts), bound on the window too,
 * so one press would step through history and move the caret. The two moves keep their Mac keys
 * (Ctrl with an arrow), where the window binds nothing. Extending the selection by a syntax unit
 * keeps its keys everywhere: Shift+Alt with an arrow, and Shift+Ctrl with an arrow on a Mac.
 *
 * The bindings are dropped by the command they run, not by key name, so a chord CodeMirror renames
 * or adds for the same commands goes with them (Editor Content Rules.md → Standard prose).
 */

import { cursorSyntaxLeft, cursorSyntaxRight, defaultKeymap, toggleBlockComment, toggleComment } from '@codemirror/commands'
import type { KeyBinding } from '@codemirror/view'

/** The commands that write comment markers into the document. */
const COMMENT_COMMANDS: ReadonlySet<KeyBinding['run']> = new Set([toggleComment, toggleBlockComment])

/** The caret moves by syntax unit, each with the arrow CodeMirror binds it to. */
const SYNTAX_MOVES: ReadonlyMap<KeyBinding['run'], string> = new Map([
    [cursorSyntaxLeft, 'ArrowLeft'],
    [cursorSyntaxRight, 'ArrowRight'],
])

/**
 * `keymap` with Alt and the left or right arrow left unhandled off a Mac, for an editor in a window
 * that binds them to Back and Forward. A caret move by syntax unit keeps its Mac key alone, and its
 * Shift command (extend the selection) is bound under its own name on every platform, since the
 * binding it rode on is gone. Written for CodeMirror's `defaultKeymap`: of a binding it changes, it
 * keeps the keys and the two commands and nothing else.
 */
export function withoutBackForwardKeys(keymap: readonly KeyBinding[]): KeyBinding[] {
    return keymap.flatMap((binding): KeyBinding[] => {
        const arrow = SYNTAX_MOVES.get(binding.run)
        if (arrow === undefined) return [binding]
        const moving: KeyBinding[] = binding.mac ? [{ mac: binding.mac, run: binding.run }] : []
        const selecting: KeyBinding[] = binding.shift ? [{ key: `Shift-Alt-${arrow}`, mac: binding.mac ? `Shift-${binding.mac}` : undefined, run: binding.shift }] : []
        return [...moving, ...selecting]
    })
}

export const editorDefaultKeymap: readonly KeyBinding[] = withoutBackForwardKeys(defaultKeymap.filter((binding) => !COMMENT_COMMANDS.has(binding.run)))
