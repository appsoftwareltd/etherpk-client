/**
 * The projection seam (ADR 0059, narrowed by ADR 0060): an {@link EditorDocument} decorator that
 * shows a [[Protected Document]]'s body as **ordinary editable text** while the key is held, and
 * the stored fence otherwise.
 *
 * Putting it here rather than in the editor is what keeps the rest of the stack honest. The
 * editor, the outliner, wikilink completion, the slash menu and the Tasks View all keep talking to
 * one `EditorDocument` and never learn that protection exists; the store underneath keeps holding
 * ciphertext and never sees plaintext. Only this object knows both, and only while unlocked.
 *
 * **The projection is the frontmatter, then the decrypted body.** A Protected Document is a page
 * whose entire body is one fence; while unlocked the editor holds the stored frontmatter exactly
 * as it is on disk — visible, because it is the part that is *not* protected, and that should be
 * obvious — followed by the plaintext body. The frontmatter is ordinary editable text (ADR 0061):
 * an edit to it is written through **at once**, as a change to the prefix alone, because plaintext
 * metadata has no reason to wait for the settle that protects other members from ciphertext
 * churn, and because the workspace reads the stored text to decide whether the block proposes a
 * rename. The editor's guard keeps the block from vanishing; if an edit nevertheless crosses the
 * boundary, the text is re-split honestly and what is no longer frontmatter becomes body - and a
 * balanced block typed at the very top of a document that had none becomes frontmatter, in the
 * clear, because that is what the editor shows it as. A rename
 * that lands underneath is carried: the fence is recognised as the one already open, so the new
 * frontmatter is adopted and the body — edits and all — is kept.
 *
 * Two consequences worth stating plainly:
 *
 * - **The store never sees plaintext**, so protected content still contributes nothing to the
 *   [[Derived Index]] — no text, no tasks, and no wikilinks.
 * - **An untouched body is never written at all.** Only an edited body is re-encrypted, so a
 *   page nobody edited churns no envelope — which is what stops a re-save broadcasting a fresh
 *   ciphertext to other [[Player]]s for nothing.
 */
import { lineFeedsOnly } from '../line-endings'
import type { ChangeOrigin, DocumentListener, EditorDocument, TextChange } from '../types'
import { minimalReplacement } from '../view/minimal-replacement'
import {
    type CipherFence,
    type DocumentProtectionKind,
    documentProtection,
    frontmatterPrefix,
    droppedEnvelopeChanges,
    envelopeLines,
    protectChange,
    sealedBodyChanges,
    winningLine,
} from './cipher-fence'
import { containsCipherFence } from './fence-info'

export interface ProtectedDocumentDeps {
    /**
     * Seal plaintext into an armoured envelope. Rejects while locked. `editedAt` is when the
     * plaintext was last typed into, and is the envelope's write time: of two envelopes that two
     * devices wrote apart, the one whose text is newer survives, whichever was sealed last. A
     * laptop that wakes and seals what was typed before its lid closed must not win over an hour
     * of edits made on a phone since.
     */
    encrypt(plaintext: string, editedAt?: number): Promise<string>
    /** Open one armoured envelope. Rejects while locked or for another member's key. */
    decryptEnvelope(armoured: string): Promise<string>
    /** Report a failed commit; the workspace turns this into a notice. */
    onError?(error: Error): void
    /** A document was opened for the first time, so anything drawn from its protection is stale. */
    onOpened?(target: string): void
    /**
     * A document that was handed a `Y.Text` — because its text had not seeded when the editor
     * asked — turns out to be protected now that it has. That editor is bound to the CRDT and can
     * never show a projection; the workspace must remount it (store-level, but it lives on the
     * shared deps because the store and the documents are built together).
     */
    onCollabBoundProtected?(target: string): void
    /**
     * Text that another device's write replaced (ADR 0028's last-write-wins, ADR 0246). A
     * protected body is one envelope, so two devices' edits cannot be merged: the text typed last
     * is kept, and this says what was not.
     *
     * - `unsaved`: the body that was on screen here, typed into and not yet written, now replaced.
     * - `envelopes`: armoured envelopes in the stored fence that lost to one typed later, each the
     *   whole body some device wrote. This device's own write is among them when it lost.
     *
     * Resolve true once every one of `envelopes` is kept elsewhere (a version of the document):
     * they are then taken out of the fence. Otherwise they stay in it.
     */
    onTextReplaced?(target: string, replaced: ReplacedText): Promise<boolean> | boolean | void
    /** Injected for tests. */
    now?: () => number
}

/**
 * How long an edited body must be quiet before it re-encrypts, and the longest continuous typing
 * can hold that off.
 *
 * Deliberately far longer than ordinary autosave (ADR 0059): every re-encryption publishes a fresh
 * envelope to every [[Player]], and at a keystroke cadence that is a live activity feed for a
 * document they cannot read. Forced commits — mask, lock, navigate-away, `pagehide` — ignore it.
 */
export const PROTECTED_SETTLE_MS = 20_000
export const PROTECTED_MAX_WAIT_MS = 60_000

export interface ReplacedText {
    unsaved: string | null
    envelopes: string[]
}

/** How many times a forced commit retries after losing a race to an edit. See {@link ProtectedEditorDocument.commit}. */
const COMMIT_ATTEMPTS = 5

/** A stored fence as one projection attempt read it. */
interface FenceRead {
    /** The fence's body, as written. */
    armoured: string
    /** The frontmatter above it, with line feeds only. */
    prefix: string
    /** Its envelope lines, and the one last-write-wins keeps. */
    held: string[]
    winner: string | null
}

/** What one projection attempt did: installed a projection, found nothing to project, or lost to a newer attempt. */
type ProjectionResult = 'projected' | 'nothing' | 'superseded'

/** Replace `[from, to)` of `text` with `insert`. */
export function splice(text: string, from: number, to: number, insert: string): string {
    return text.slice(0, from) + insert + text.slice(to)
}

/** Apply a CodeMirror-shaped change to a plain string. */
export function applyTextChange(text: string, change: TextChange): string {
    return splice(text, change.from, change.to, change.insert)
}

export class ProtectedEditorDocument implements EditorDocument {
    #inner: EditorDocument
    #deps: ProtectedDocumentDeps
    /** The decrypted body, or null when nothing is projected. */
    #body: string | null = null
    /** The frontmatter shown above the body while projecting; edited in place, written through at once. */
    #prefix = ''
    /** The envelope the body was decrypted from — how a change underneath is told from a rename. */
    #armoured = ''
    /** The body has changed since it was decrypted, so committing must re-encrypt it. */
    #dirty = false
    /** A block promoted out of the body, not yet written through; the next commit writes it. */
    #prefixPending = false
    /**
     * Masked (ADR 0058): the key is still held and the body is still here, but the editor is
     * shown the stored text - the card - until the window comes back. Kept rather than dropped
     * so that coming back within the grace period costs no decryption and no credential.
     *
     * Set whether or not a body is held: a body still being decrypted when the mask falls lands
     * behind it, and is shown by the unmask and not before.
     */
    #masked = false
    /**
     * The envelope lines of the stored fence this body has taken account of: the one it was read
     * from or written as, and those that lost to it and were reported. A write replaces these and
     * no others, so an envelope that arrives while a body is being sealed is never taken out
     * unread.
     */
    #seen = new Set<string>()
    /** Envelope lines that lost and have been reported, so a later read of the same fence is quiet. */
    #reported = new Set<string>()
    /**
     * The envelope the body stands for: the one it was read from, or the one this device last
     * wrote it as. While that envelope is the one that survives in the fence, the body stays,
     * edits and all, whatever else arrives or leaves beside it.
     */
    #from: string | null = null
    /**
     * When the body was first and last edited. Re-encryption waits for quiet (`last`) but not for
     * ever (`first`), so a body under continuous typing still reaches the store.
     */
    #firstDirtyAt: number | undefined
    #lastDirtyAt: number | undefined
    #listeners = new Set<(text: string) => void>()
    #unsubscribeInner: (() => void) | null = null
    #saveTimer: ReturnType<typeof setTimeout> | undefined
    /** Suppresses the echo when our own write reaches the inner document. */
    #writing = false
    /**
     * Bumped whenever the projection moves — an edit, or dropping it.
     *
     * Sealing is asynchronous, so a keystroke can always land between reading the body and
     * writing the sealed result. Committing that stale result would be merely wasteful in the
     * autosave path and unrecoverable in the forced commit before a lock, where the plaintext is
     * dropped immediately afterwards.
     */
    #epoch = 0
    /**
     * Identifies the current projection attempt, for the same reason at the other end: decrypting
     * is asynchronous, so two re-projections can be in flight at once (one per remote update), and
     * the one that started last holds the newest stored text however they happen to finish.
     */
    #projectSeq = 0

    constructor(inner: EditorDocument, deps: ProtectedDocumentDeps) {
        this.#inner = inner
        this.#deps = deps
    }

    get id(): string {
        return this.#inner.id
    }

    getText(): string {
        return this.#body === null || this.#masked ? this.#inner.getText() : this.#prefix + this.#body
    }

    /** Whether the editor is being shown the fence while the body is held (ADR 0058). */
    get isMasked(): boolean {
        return this.#masked && this.#body !== null
    }

    /** Hide the projection: the editor is handed the stored text, the body is kept. */
    mask(): void {
        if (this.#masked) return
        this.#masked = true
        if (this.#body !== null) this.#notify(this.#inner.getText())
    }

    /** Show the kept body again - no decryption, no credential. */
    unmask(): void {
        if (!this.#masked) return
        this.#masked = false
        if (this.#body === null) return
        // The frontmatter may have been edited through the store while the fence was showing;
        // the body could not have been, so adopting the stored block is enough.
        if (!this.#prefixPending) this.#prefix = lineFeedsOnly(frontmatterPrefix(this.#inner.getText()))
        this.#notify(this.getText())
    }

    /**
     * `editor` is the listener of the editor that made an `editor` edit: the document's other
     * editors hear the text it leaves, as they would from a store (ADR 0113).
     */
    applyChange(change: TextChange, origin: ChangeOrigin = 'editor', editor?: DocumentListener): void {
        if (this.#body === null || this.#masked) {
            // The editor's guard refuses these first; this is the invariant the guard cannot
            // hold on its own, because undo is dispatched past every filter. While nothing is
            // projected the stored fence is the document: an editor-origin change may not reach
            // its interior, and may not turn the document into something that is not protected.
            if (origin === 'editor' && !lockedEditAllowed(this.#inner.getText(), change)) return
            this.#inner.applyChange(change, origin)
            if (origin === 'editor' && editor) this.#notify(this.#inner.getText(), editor)
            return
        }
        if (change.from < this.#prefix.length) {
            this.#applyToPrefix(change, origin, editor)
            return
        }
        const offset = this.#prefix.length
        const body = applyTextChange(this.#body, { from: change.from - offset, to: change.to - offset, insert: change.insert })
        // A block typed at the very top of a document that had none is frontmatter, not body:
        // the editor presents it as frontmatter, so it must be frontmatter - in the clear, shown
        // in both lock states - rather than sealed into the ciphertext behind a panel that said
        // otherwise. Re-split by the one rule, exactly as a prefix edit does. But not written
        // through at once: the lines it took were body a keystroke ago, so the write waits for
        // the settle like the body's own, leaving room to notice and undo.
        const prefix = frontmatterPrefix(this.#prefix + body)
        if (prefix !== this.#prefix) {
            if (this.#prefix !== '' && !this.#prefixMayGrowTo(prefix, change)) return
            const next = this.#prefix + body
            this.#prefix = prefix
            this.#body = next.slice(prefix.length)
            this.#prefixPending = true
        } else {
            this.#body = body
        }
        const now = this.#now()
        this.#firstDirtyAt ??= now
        this.#lastDirtyAt = now
        this.#dirty = true
        this.#epoch++
        this.#schedule()
        if (editor) this.#notify(this.getText(), editor)
    }

    /**
     * An edit that starts inside the frontmatter. The edited text is re-split by the one rule
     * that decides what a block is, so an edit that closes the block early or crosses its end
     * moves text into the body rather than leaving the projection and the store disagreeing. The
     * new prefix goes to the store immediately; a body that changed waits for the settle like any
     * other body edit. An `external` origin is a write-back from outside the editor — the workspace
     * restoring a cancelled title — and is echoed to listeners, exactly as a store would.
     */
    #applyToPrefix(change: TextChange, origin: ChangeOrigin, editor?: DocumentListener): void {
        const next = applyTextChange(this.#prefix + this.#body!, change)
        const prefix = frontmatterPrefix(next)
        // The block may hold only text typed into it. Deleting its closing delimiter above a
        // horizontal rule in the body would otherwise make every line down to the rule
        // frontmatter - plaintext, written through at once, to every member on a synced graph.
        if (origin === 'editor' && !this.#prefixMayGrowTo(prefix, change)) return
        const body = next.slice(prefix.length)
        this.#prefix = prefix
        this.#writePrefix(prefix)
        if (body !== this.#body) {
            this.#body = body
            const now = this.#now()
            this.#firstDirtyAt ??= now
            this.#lastDirtyAt = now
            this.#dirty = true
            this.#epoch++
            this.#schedule()
        }
        if (origin === 'external') this.#notify(this.getText())
        else if (editor) this.#notify(this.getText(), editor)
    }

    /**
     * Whether a block that ends at `next.length` after `change` grew only by what the change
     * inserted: the new end may not lie beyond the old end plus the change's net length.
     */
    #prefixMayGrowTo(next: string, change: TextChange): boolean {
        const net = change.insert.length - (change.to - change.from)
        return next.length <= this.#prefix.length + net
    }

    /**
     * Replace the stored frontmatter with `prefix`, leaving the fence untouched. Only the
     * characters that differ are written: on a synced graph a block replaced whole is in the
     * shared text twice once another device has replaced it too.
     */
    #writePrefix(prefix: string): void {
        const current = frontmatterPrefix(this.#inner.getText())
        const change = minimalReplacement(current, prefix)
        if (!change) return
        this.#writing = true
        try {
            this.#inner.applyChange(change, 'editor')
        } finally {
            this.#writing = false
        }
    }

    subscribe(listener: (text: string) => void): () => void {
        this.#listeners.add(listener)
        this.#watchInner()
        return () => {
            this.#listeners.delete(listener)
            this.#releaseInner()
        }
    }

    /**
     * Listen to the stored document — but only while something depends on it.
     *
     * A subscription is **not free on a [[Server Backend]]**: it is a `ytext.observe` handler that
     * calls `toString()` on every remote transaction. A synced graph's collaborative editor
     * deliberately never subscribes — it binds to the `Y.Text` — so subscribing here at
     * construction turned catching up a 1,400-update document into 1,400 full-document string
     * materialisations on the main thread, which was enough to shift the whole warm-open sequence.
     */
    #watchInner(): void {
        if (this.#unsubscribeInner) return
        this.#unsubscribeInner = this.#inner.subscribe((text) => void this.#innerChanged(text))
    }

    /** Let go once nothing depends on it: no listeners of our own, and nothing projected. */
    #releaseInner(): void {
        if (this.#listeners.size > 0 || this.#body !== null) return
        this.#unsubscribeInner?.()
        this.#unsubscribeInner = null
    }

    /**
     * How the STORED document is protected — read from the inner document, never from the
     * projection, which by definition is plaintext with no fence in it.
     */
    get protectionKind(): DocumentProtectionKind {
        return documentProtection(this.#inner.getText()).kind
    }

    /** Whether the stored document is a Protected Document. */
    get isProtected(): boolean {
        return this.protectionKind === 'document'
    }

    get isProjecting(): boolean {
        return this.#body !== null
    }

    /**
     * Decrypt the body and project it. Called on open and whenever the graph unlocks. A fence we
     * cannot open — locked, or another member's — is left as it is, which the editor renders as
     * the locked card.
     */
    async unlock(): Promise<void> {
        if (this.#body !== null) return
        await this.#project(++this.#projectSeq)
    }

    /**
     * Drop the projection and build it again from the stored text. For a protection change written
     * through the raw store — protect, remove protection — which the projection cannot see: a
     * store notifies only remote and external writes, and a stale projection would re-encrypt the
     * old body over the new plaintext on its next save, silently protecting the page again.
     */
    async reproject(): Promise<void> {
        this.#discard()
        await this.#project(++this.#projectSeq)
        if (this.#body === null) this.#notify(this.#inner.getText())
    }

    /**
     * Protect the stored document in one step: the fence goes to the store and the body that was
     * just sealed is projected over it in the same synchronous span, so no listener ever sees
     * the fence. The stored bytes are ciphertext from this moment exactly as with a raw write;
     * only what the EDITOR is shown differs. Write-then-reproject flashed the locked card over a
     * page whose plaintext the user was looking at and was about to be shown again - for the
     * file flush, the cache compaction and a decrypt of what was in memory all along.
     *
     * The write is an `external` change, deliberately: on a Server Backend that puts it under the
     * store's own Yjs origin, which the collaborative undo manager does not track, so the
     * plaintext it deletes is not pinned against garbage collection (server-document-store.ts).
     * The echo is suppressed here rather than forwarded, because the fence is what must not
     * reach the editor. Returns false, writing nothing, for a document already protected.
     */
    protect(armoured: string, body: string): boolean {
        const stored = this.#inner.getText()
        if (documentProtection(stored).kind !== 'none') return false
        this.#clearTimer()
        this.#body = lineFeedsOnly(body)
        this.#prefix = lineFeedsOnly(frontmatterPrefix(stored))
        this.#armoured = armoured
        this.#seen = new Set([armoured])
        this.#from = armoured
        this.#dirty = false
        this.#prefixPending = false
        this.#firstDirtyAt = undefined
        this.#lastDirtyAt = undefined
        // Both counters: an in-flight seal or projection attempt must not land over this one.
        this.#epoch++
        this.#projectSeq++
        // Follow the stored document from now on, as any projection does - before the write, so
        // its echo is caught by `#writing` rather than arriving as a stranger's change.
        this.#watchInner()
        this.#writing = true
        try {
            this.#inner.applyChange(protectChange(stored, armoured), 'external')
        } finally {
            this.#writing = false
        }
        // Nothing to notify: the projection reads exactly as the text every listener already
        // shows - the frontmatter kept verbatim, then the body - so an echo would only move carets.
        return true
    }

    /**
     * One projection attempt, against whatever the store holds right now.
     *
     * Only the newest attempt installs its result: decrypting is asynchronous, so two attempts can
     * be in flight at once — one per remote update — and the one that started last read the newest
     * stored text however they happen to finish.
     */
    async #project(seq: number): Promise<ProjectionResult> {
        const stored = this.#inner.getText()
        const protection = documentProtection(stored)
        if (protection.kind !== 'document') return this.#stopProjecting(seq)
        const [fence] = protection.fences
        const armoured = bodyOf(stored.slice(fence.from, fence.to), fence)
        // The projection is the editor's buffer for a Protected Document, so it holds line feeds
        // only, as every buffer does (ADR 0112). The stored text keeps what it has until an edit
        // writes the frontmatter or the next seal writes the body.
        const prefix = lineFeedsOnly(frontmatterPrefix(stored))
        const fenceRead: FenceRead = { armoured, prefix, held: envelopeLines(stored), winner: null }
        fenceRead.winner = winningLine(fenceRead.held)
        if (this.#standsFor(fenceRead)) return seq === this.#projectSeq ? this.#carry(fenceRead) : 'superseded'
        let plaintext: string
        try {
            // No `fence.winner` check: `decryptEnvelope` resolves the envelope itself (including
            // last-write-wins across a merged body) and throws when it cannot, so testing it here
            // would only duplicate that and disagree with it.
            plaintext = await this.#deps.decryptEnvelope(armoured)
        } catch {
            // Locked, or another member's key: leave the fence for the editor to render as a card.
            return this.#stopProjecting(seq)
        }
        return seq === this.#projectSeq ? this.#install(fenceRead, lineFeedsOnly(plaintext)) : 'superseded'
    }

    /**
     * Whether the body on screen is still the document's. The fence is the one already opened,
     * and only the frontmatter moved: a rename landing underneath. Or the envelope this body
     * stands for is still the one that survives: another device's envelope arrived beside it and
     * was typed earlier, or one that had lost was taken out.
     */
    #standsFor(read: FenceRead): boolean {
        if (this.#body === null) return false
        return read.armoured === this.#armoured || (read.winner !== null && read.winner === this.#from)
    }

    /**
     * Carry the new frontmatter and KEEP the body, edits and all: decrypting again would throw
     * away whatever the user has typed since.
     */
    #carry(read: FenceRead): ProjectionResult {
        const fenceMoved = read.armoured !== this.#armoured
        this.#armoured = read.armoured
        if (read.prefix !== this.#prefix) {
            this.#prefix = read.prefix
            this.#epoch++
            this.#notify(this.getText())
        } else if (fenceMoved && this.#masked) {
            // Behind a mask the editor shows the stored text, and its fence has changed.
            this.#notify(this.#inner.getText())
        }
        this.#took(read.held, read.winner, null)
        return 'projected'
    }

    /** Show `plaintext`, the body of the envelope that survives in the fence just read. */
    #install(read: FenceRead, plaintext: string): ProjectionResult {
        const unsaved = this.#dirty && this.#body !== plaintext ? this.#body : null
        this.#body = plaintext
        this.#prefix = read.prefix
        this.#armoured = read.armoured
        this.#from = read.winner
        this.#dirty = false
        this.#prefixPending = false
        this.#firstDirtyAt = undefined
        this.#lastDirtyAt = undefined
        this.#epoch++
        // A projection has to follow the stored document even when no editor is listening yet.
        this.#watchInner()
        // Behind a mask the editor already shows the stored text, and keeps showing it.
        if (!this.#masked) this.#notify(this.getText())
        this.#took(read.held, read.winner, unsaved)
        return 'projected'
    }

    /**
     * The body now accounts for every envelope in `held`. Report what was replaced on the way:
     * `unsaved`, and each envelope that lost and has not been reported before. Once the host has
     * kept those, they are taken out of the fence (ADR 0028's collapse), so no other device and
     * no later session reports them again.
     */
    #took(held: readonly string[], winner: string | null, unsaved: string | null): void {
        const lost = held.filter((line) => line !== winner && !this.#reported.has(line))
        this.#seen = new Set(held)
        this.#reported = new Set(held.filter((line) => line !== winner))
        if (unsaved === null && lost.length === 0) return
        const seq = this.#projectSeq
        void Promise.resolve(this.#deps.onTextReplaced?.(this.id, { unsaved, envelopes: lost }))
            .then((kept) => {
                if (kept === true && lost.length > 0 && seq === this.#projectSeq) this.#drop(lost)
            })
            .catch((error: unknown) => this.#deps.onError?.(error as Error))
    }

    /** Take envelope lines that lost, and are kept elsewhere, out of the stored fence. */
    #drop(lost: readonly string[]): void {
        const changes = droppedEnvelopeChanges(this.#inner.getText(), lost)
        if (changes.length === 0) return
        this.#writing = true
        try {
            for (const change of changes) this.#inner.applyChange(change, 'editor')
        } finally {
            this.#writing = false
        }
        for (const line of lost) this.#seen.delete(line)
        for (const line of lost) this.#reported.delete(line)
        // The fence the body stands for, as it now reads: the next change underneath is compared with it.
        if (this.#body !== null) this.#armoured = fenceBodyOf(this.#inner.getText()) ?? this.#armoured
        if (this.#masked || this.#body === null) this.#notify(this.#inner.getText())
    }

    /**
     * Nothing readable is there — the key has gone, protection was removed, or the document was
     * never protected. Drop any projection we were holding so `getText` falls through to the store.
     */
    #stopProjecting(seq: number): ProjectionResult {
        if (seq !== this.#projectSeq) return 'superseded'
        if (this.#body === null) return 'nothing'
        this.#clearTimer()
        const unwritten = this.#dirty ? this.#body : null
        this.#body = null
        this.#prefix = ''
        this.#dirty = false
        this.#prefixPending = false
        this.#seen.clear()
        this.#reported.clear()
        this.#from = null
        this.#epoch++
        this.#releaseInner()
        // What was typed and not yet written goes with the projection: the stored document is
        // one this device can no longer read (another member's key), or no longer protected.
        if (unwritten !== null) void this.#deps.onTextReplaced?.(this.id, { unsaved: unwritten, envelopes: [] })
        return 'nothing'
    }

    /**
     * Commit anything pending, then drop the plaintext. Called when the key is discarded, and
     * always after the lock machine's forced commit — so the commit here is normally a no-op and
     * exists to close the race where an edit landed between the two.
     */
    async relock(): Promise<void> {
        if (this.#body === null) {
            this.#masked = false
            return
        }
        await this.commit()
        this.#discard()
        // Push the stored text back so the editor stops showing decrypted content the moment the
        // key is gone; without this it would sit there until the next navigation.
        this.#notify(this.#inner.getText())
    }

    /** Flush pending work without dropping the projection — mask, navigate-away, `pagehide`. */
    async commit(): Promise<void> {
        this.#clearTimer()
        if (this.#body === null) return
        try {
            for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt++) {
                if (!this.isDirty) return
                if (await this.#commitPass(true)) return
            }
            // Only reachable if something edited the projection during every one of those passes.
            // A forced commit is triggered by inactivity or by an explicit Lock now, so this is not
            // a case a person can produce; if it ever happens, discarding the key still wins over
            // saving the keystroke, and the caller relocks either way.
            this.#deps.onError?.(new Error('Protected content changed faster than it could be saved.'))
        } catch (err) {
            this.#deps.onError?.(err as Error)
        }
    }

    get isDirty(): boolean {
        return this.#body !== null && this.#dirty
    }

    dispose(): void {
        this.#unsubscribeInner?.()
        this.#unsubscribeInner = null
        this.#discard()
        this.#listeners.clear()
    }

    #now(): number {
        return this.#deps.now?.() ?? Date.now()
    }

    #discard(): void {
        this.#clearTimer()
        this.#body = null
        this.#prefix = ''
        this.#dirty = false
        this.#prefixPending = false
        this.#masked = false
        this.#seen.clear()
        this.#reported.clear()
        this.#from = null
        // Both counters, so an in-flight seal or projection cannot resurrect what was just dropped.
        this.#epoch++
        this.#projectSeq++
        this.#releaseInner()
    }

    #clearTimer(): void {
        if (this.#saveTimer !== undefined) clearTimeout(this.#saveTimer)
        this.#saveTimer = undefined
    }

    /**
     * Come back once the body may have settled, or at the cap, whichever is sooner; the pass
     * itself decides whether it has. Each edit moves the settle time on but never the cap, so
     * continuous typing still reaches the store.
     */
    #schedule(): void {
        if (this.#saveTimer !== undefined) clearTimeout(this.#saveTimer)
        const now = this.#now()
        const settleAt = (this.#lastDirtyAt ?? now) + PROTECTED_SETTLE_MS
        const capAt = this.#firstDirtyAt === undefined ? settleAt : this.#firstDirtyAt + PROTECTED_MAX_WAIT_MS
        this.#saveTimer = setTimeout(() => void this.#save(), Math.max(0, Math.min(settleAt, capAt) - now))
    }

    async #save(): Promise<void> {
        this.#saveTimer = undefined
        if (this.#body === null) return
        try {
            const settled = await this.#commitPass(false)
            // Either we lost a race, or the body is still waiting out its settle. Come back.
            if (!settled || this.#dirty) this.#schedule()
        } catch (err) {
            this.#deps.onError?.(err as Error)
        }
    }

    /**
     * Seal the body if it needs sealing and write the envelope into the stored fence
     * (`#writeThrough`). `force` re-encrypts however recently the body was touched — the forced
     * commit before a lock, which must lose nothing.
     *
     * Returns false, having changed nothing, if the body moved while the seal was in flight. The
     * seal is computed **before** any state is touched: half-applying a stale pass would leave the
     * body marked clean against an envelope that no longer holds it.
     */
    async #commitPass(force: boolean): Promise<boolean> {
        const epoch = this.#epoch
        const body = this.#body
        if (body === null) return true
        if (!this.#dirty) return true
        if (!force && !this.#hasSettled()) return true

        const armoured = await this.#deps.encrypt(body, this.#lastDirtyAt)
        if (this.#epoch !== epoch) return false

        this.#dirty = false
        this.#firstDirtyAt = undefined
        this.#lastDirtyAt = undefined
        // A block the body was re-split into goes first; otherwise the STORED frontmatter wins,
        // not the projected one: they only differ when a rename landed after this pass read the
        // body, and then the stored one is the newer.
        if (this.#prefixPending) {
            this.#prefixPending = false
            this.#writePrefix(this.#prefix)
        }
        this.#writeThrough(armoured)
        // Behind a mask the editor shows the stored text, which this write has just changed.
        if (this.#masked) this.#notify(this.#inner.getText())
        // Read the fence again, in place of any read still in flight: that one began before this
        // write and would show what the write replaced. It carries a frontmatter renamed
        // meanwhile, and reads an envelope that arrived while the body was being sealed.
        void this.#project(++this.#projectSeq).then((result) => {
            if (result === 'nothing') this.#notify(this.#inner.getText())
        })
        return true
    }

    /**
     * Whether a dirty body should re-encrypt yet: quiet for the settle period, or — so that
     * continuous typing cannot keep it out of the store for ever — held off at the cap.
     */
    #hasSettled(): boolean {
        const now = this.#now()
        if (this.#lastDirtyAt === undefined) return true
        if (now - this.#lastDirtyAt >= PROTECTED_SETTLE_MS) return true
        return this.#firstDirtyAt !== undefined && now - this.#firstDirtyAt >= PROTECTED_MAX_WAIT_MS
    }

    /**
     * Write a sealed body: the fence's envelope lines this device has read and nothing else
     * (`sealedBodyChanges`), so that a write made on another device at the same moment leaves a
     * second envelope beside this one and not a second copy of the document.
     */
    #writeThrough(armoured: string): void {
        const changes = sealedBodyChanges(this.#inner.getText(), armoured, this.#seen)
        this.#writing = true
        try {
            for (const change of changes) this.#inner.applyChange(change, 'editor')
        } finally {
            this.#writing = false
        }
        this.#from = armoured
        this.#seen = new Set([armoured])
        this.#armoured = fenceBodyOf(this.#inner.getText()) ?? armoured
    }

    /**
     * The stored text changed underneath us — a remote CRDT update, or a git reload. While
     * projecting we re-project rather than forwarding ciphertext to an editor showing plaintext.
     */
    async #innerChanged(text: string): Promise<void> {
        if (this.#writing) return
        if (this.#body === null) {
            this.#notify(text)
            // The stored text arrived, or changed, while nothing was projected. If the key is held
            // this is the moment to project: a document that seeds AFTER its editor mounts — every
            // synced document on a fresh page, every filesystem document on first open — would
            // otherwise sit on its locked card with the key in memory, because nothing else
            // re-attempts a projection until the next lock transition.
            if (containsCipherFence(text)) void this.#project(++this.#projectSeq)
            return
        }
        // Re-project against the new stored text, keeping the old projection on screen until the
        // new one is ready rather than discarding first and flashing ciphertext at the editor.
        // Deliberately NOT gated on the epoch: a remote change outranks an uncommitted local one,
        // which is ADR 0028's last-write-wins seen from this end.
        // The stored text as it is once the attempt has ended, not as it was heard: a second
        // change can arrive and be shown while this one waits, and the text heard first would
        // then replace the newer one in the editor.
        if ((await this.#project(++this.#projectSeq)) === 'nothing') this.#notify(this.#inner.getText())
    }

    /** Tell the listeners the text, all but `except` (the editor that made the edit). */
    #notify(text: string, except?: DocumentListener): void {
        for (const listener of this.#listeners) if (listener !== except) listener(text)
    }
}

/** The armoured body of a Protected Document's fence, or null for any other text. */
function fenceBodyOf(stored: string): string | null {
    const protection = documentProtection(stored)
    if (protection.kind !== 'document') return null
    const [fence] = protection.fences
    return bodyOf(stored.slice(fence.from, fence.to), fence)
}

/**
 * Whether an editor-origin change may reach the stored document while nothing is projected.
 * Deleting the whole fence is how a body is deleted and needs no key; a change into the fence's
 * interior corrupts an envelope for good; a change that leaves the document no longer a
 * Protected Document - one character in front of the fence does it - drops every guard with it.
 */
export function lockedEditAllowed(stored: string, change: TextChange): boolean {
    const protection = documentProtection(stored)
    if (protection.kind !== 'document') return true
    const [fence] = protection.fences
    if (change.from === fence.from && change.to === fence.to && change.insert === '') return true
    const overlaps =
        change.from === change.to
            ? change.from > fence.from && change.from < fence.to
            : change.from < fence.to && change.to > fence.from
    if (overlaps) return false
    return documentProtection(applyTextChange(stored, change)).kind === 'document'
}

/**
 * The armoured body of a fence, given the fence's whole text. Each line is clamped to the fence
 * column the same way `cipherFences` does it, so a body holding two merged envelopes — one per
 * line — unarmours cleanly.
 */
function bodyOf(fenceText: string, fence: Pick<CipherFence, 'fenceColumn'>): string {
    return fenceText
        .split('\n')
        .slice(1, -1)
        .map((line) => (line.length >= fence.fenceColumn ? line.slice(fence.fenceColumn) : line.trimStart()))
        .join('\n')
        .trim()
}
