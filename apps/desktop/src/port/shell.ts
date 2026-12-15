/**
 * The shell's side of the port: one answer for each method of the Native Bridge, with Electron's parts
 * (dialogs, the clipboard, windows) behind {@link Host}. So it runs under Node, where the Bridge's
 * contract suite tests it on a real disk.
 */
import type { PasscodeStore } from '../auth/passcode-store.ts'
import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import type {
    AccessTokenGrant, DefaultAppState, FileId, FolderId, FolderInfo, Launch, NativeArgs, NativeEventName, NativeEvents, NativeMethod, NativeReply, NativeResult, UpdateStatus,
} from '@appsoftwareltd/etherpk-native-bridge'
import { checkedFramePage, checkedRelease, type ExtensionFramePages } from '@appsoftwareltd/etherpk-native-bridge/extension-frame-pages'
import { failureOf, isFault, NativeFailure } from '../failure.ts'
import { folderOfFile, mayReach, type OfferedFolder, pathBelow } from '../files/file-folder.ts'
import { OpenedFiles } from '../files/opened-files.ts'
import { offeredName, Saves } from '../files/saves.ts'
import { FolderFiles } from '../fs/folder-files.ts'
import { folderName, type Grants } from '../fs/grants.ts'
import { Locks } from '../fs/locks.ts'
import { followed, isInside, placeOf, realRoot } from '../fs/places.ts'
import { segmentsOf } from '../fs/names.ts'
import { FolderWatch } from '../fs/watch.ts'
import { checkedArguments, isNativeMethod } from './arguments.ts'
import { openableUrl } from './external.ts'

/** Electron's part of the shell. `caller` is the window that asked. */
export interface Host {
    /** Null when the person cancels. */
    pickFolder(caller: number, title?: string): Promise<string | null>
    pickSave(caller: number, name: string): Promise<string | null>
    openExternal(url: string): Promise<void>
    showInFileManager(path: string): void
    print(caller: number): void
    setTheme(scheme: 'light' | 'dark'): void
    closeAnswer(caller: number, allow: boolean): void
    readClipboard(caller: number): string | Promise<string>
    /** The launches waiting for this window. */
    takeLaunches(caller: number): Launch[]
    /**
     * Ask the person, in a dialog of the main process's own, whether to open the folder a file they
     * opened is in. True for yes.
     */
    confirmFolder(caller: number, folder: OfferedFolder, file: string): Promise<boolean>
    /** Whether markdown files open in this app, as the system says. */
    defaultApp(): Promise<DefaultAppState>
    /** Make this app the one markdown files open in, or open the system's settings for it. */
    makeDefault(): Promise<'done' | 'settings'>
    emit<E extends NativeEventName>(caller: number, event: E, detail: NativeEvents[E]): void
    log(message: string, error: unknown): void
}

export interface SignIn {
    signIn(): Promise<AccessTokenGrant>
    accessToken(forceRefresh: boolean): Promise<AccessTokenGrant | null>
    signedIn(): boolean | Promise<boolean>
    signOut(): Promise<void>
}

export interface Updates {
    status(): UpdateStatus
    check(): Promise<UpdateStatus>
    install(): Promise<void>
}

export interface ShellParts {
    grants: Grants
    /** The frame pages of extensions installed from the Extension Directory, which the app's host answers with (ADR 0243). */
    framePages: ExtensionFramePages
    host: Host
    signIn: SignIn
    updates: Updates
    passcode: PasscodeStore
    platform?: NodeJS.Platform
    /** The person's home folder, which a file's folder is never reached without asking when it holds (`mayReach`). */
    home?: string
}

/**
 * A folder reached for a file opened on its own (`files.reach`, ADR 0234), kept for the window that
 * asked and never written to the grants file: a window that goes takes it with it.
 */
interface Reached { path: string; readOnly: boolean; caller: number }

type Handlers = { [M in NativeMethod]: (args: NativeArgs<M>, caller: number) => NativeResult<M> | Promise<NativeResult<M>> }
interface Watched { caller: number; folder: FolderId; root: string }
interface SharedWatch { watch: FolderWatch; users: Map<string, Watched>; started: Promise<void> }

export class NativeShell {
    private readonly locks = new Locks()
    private readonly platform: NodeJS.Platform
    private readonly folderFiles: FolderFiles
    readonly openedFiles: OpenedFiles
    private readonly saves = new Saves()
    private readonly watches = new Map<string, SharedWatch>()
    private readonly reached = new Map<FolderId, Reached>()

    constructor(private readonly parts: ShellParts) {
        this.platform = parts.platform ?? process.platform
        this.folderFiles = new FolderFiles(this.locks, this.platform)
        this.openedFiles = new OpenedFiles(parts.grants, this.locks)
    }

    async call(caller: number, method: unknown, args: unknown): Promise<NativeReply> {
        if (!isNativeMethod(method)) return { ok: false, name: 'NotSupportedError', message: 'The shell has no such method.' }
        try {
            const handler = this.handlers[method] as (args: unknown, caller: number) => unknown
            return { ok: true, value: await handler(checkedArguments(method, args), caller) }
        } catch (error) {
            const failure = failureOf(error)
            // The log has the system's own words and the path. The page has the name and a plain sentence.
            if (isFault(error)) this.parts.host.log(`${method} failed.`, error)
            return { ok: false, name: failure.failure, message: failure.message }
        }
    }

    /** A window went away, or its page did. */
    async release(caller: number): Promise<void> {
        for (const shared of [...this.watches.values()]) {
            for (const [id, watched] of [...shared.users]) if (watched.caller === caller) this.unwatch(id)
        }
        await this.saves.release(caller)
        for (const [id, reach] of [...this.reached]) if (reach.caller === caller) this.reached.delete(id)
    }

    /** Give the app a folder the person chose. */
    async addFolder(path: string): Promise<FolderInfo> {
        await realRoot(path)
        return this.folderInfo(await this.parts.grants.add('folder', path))
    }

    private folderInfo(id: FolderId): FolderInfo {
        const path = this.folder(id)
        return { id, name: folderName(path), displayPath: path }
    }

    private folder(id: FolderId): string {
        return this.reached.get(id)?.path ?? this.parts.grants.path('folder', id)
    }

    /**
     * Refuse a change a reached folder may not make: nothing is made, moved or removed there, and a
     * mirror's files are not written. A folder the person chose may make every change.
     */
    private async mayChange(id: FolderId, path: string, how: 'write' | 'make'): Promise<void> {
        const reach = this.reached.get(id)
        if (!reach) return
        if (!reach.readOnly && how === 'write' && (await this.folderFiles.stat(reach.path, path))?.kind === 'file') return
        throw new NativeFailure('NoModificationAllowedError', 'The folder of a file opened on its own cannot be changed until the person opens it.')
    }

    /** Reach the folder of a file the person opened, for this window, or null when it is too wide to reach unasked. */
    private async reach(caller: number, file: FileId): Promise<{ folder: FolderInfo; path: string[]; readOnly: boolean } | null> {
        const real = await this.openedFiles.realPath(file)
        const offered = await folderOfFile(real)
        if (!mayReach(offered.path, this.parts.home ?? homedir(), this.platform)) return null
        const path = pathBelow(offered.path, real, this.platform)
        if (path === null) return null
        const id = `reach-${randomBytes(16).toString('hex')}`
        const readOnly = offered.kind === 'mirror'
        this.reached.set(id, { path: await realRoot(offered.path), readOnly, caller })
        return { folder: this.folderInfo(id), path, readOnly }
    }

    private async folderIfThere(id: FolderId): Promise<FolderInfo | null> {
        const path = this.reached.get(id)?.path ?? this.parts.grants.find('folder', id)
        if (path === null) return null
        const stats = await stat(path).catch(() => null)
        return stats?.isDirectory() ? this.folderInfo(id) : null
    }

    private async relation(a: FolderId, b: FolderId): Promise<{ same: boolean; path: string[] | null }> {
        const [above, below] = [await realRoot(this.folder(a)), await realRoot(this.folder(b))]
        if (!isInside(above, below)) return { same: false, path: null }
        const path = relative(above, below)
        return path === '' ? { same: true, path: [] } : { same: false, path: path.split(sep).map((name) => name.normalize('NFC')) }
    }

    private async child(folder: FolderId, path: string): Promise<FolderInfo> {
        const place = await placeOf(await realRoot(this.folder(folder)), segmentsOf(path, this.platform))
        const dir = await followed(place)
        if (!(await stat(dir)).isDirectory()) throw new NativeFailure('TypeMismatchError', 'It is a file.')
        // A folder inside a reached one is reached as it is, never granted.
        const reach = this.reached.get(folder)
        if (reach) {
            const id = `reach-${randomBytes(16).toString('hex')}`
            this.reached.set(id, { ...reach, path: dir })
            return this.folderInfo(id)
        }
        return this.addFolder(dir)
    }

    private async pick(caller: number, title?: string): Promise<FolderInfo> {
        const path = await this.parts.host.pickFolder(caller, title)
        if (path === null) throw new NativeFailure('AbortError', 'The person cancelled.')
        return this.addFolder(path)
    }

    /** The folder to offer for a file the person opened. A shared file has no place on the disk to tell of. */
    private async fileFolder(file: FileId): Promise<OfferedFolder> {
        return folderOfFile(await this.openedFiles.realPath(file))
    }

    /** Ask whether to open the folder of a file, and give the app the folder on yes. */
    private async openFileFolder(caller: number, file: FileId): Promise<{ folder: FolderInfo; path: string[] | null }> {
        const real = await this.openedFiles.realPath(file)
        const offered = await folderOfFile(real)
        if (!(await this.parts.host.confirmFolder(caller, offered, real))) throw new NativeFailure('AbortError', 'The person said no.')
        return { folder: await this.addFolder(offered.path), path: pathBelow(offered.path, real, this.platform) }
    }

    /** Where a file the person opened is inside a folder they granted, or null. */
    private async fileRelation(file: FileId, folder: FolderId): Promise<{ path: string[] | null }> {
        const real = await this.openedFiles.realPath(file)
        return { path: pathBelow(await realRoot(this.folder(folder)), real, this.platform) }
    }

    private async openSave(caller: number, name: string): Promise<{ save: string; name: string }> {
        const path = await this.parts.host.pickSave(caller, offeredName(name))
        if (path === null) throw new NativeFailure('AbortError', 'The person cancelled.')
        return this.saves.open(caller, path)
    }

    private async openExternal(url: string): Promise<void> {
        const openable = openableUrl(url)
        if (openable === null) throw new NativeFailure('SecurityError', 'That kind of address is not opened.')
        await this.parts.host.openExternal(openable)
    }

    private async showInFileManager(folder: FolderId, path: string): Promise<void> {
        const place = await placeOf(await realRoot(this.folder(folder)), segmentsOf(path, this.platform))
        if (!place.exists) throw new NativeFailure('NotFoundError', 'Nothing is there.')
        this.parts.host.showInFileManager(path === '' ? join(place.root, '.') : place.path)
    }

    /** One watch for each real folder, however many ask, and an id for each who asked. */
    private async watch(caller: number, folder: FolderId): Promise<string> {
        const root = await realRoot(this.folder(folder))
        const id = `watch-${randomBytes(16).toString('hex')}`
        let shared = this.watches.get(root)
        if (!shared) {
            shared = this.startWatch(root)
            this.watches.set(root, shared)
        }
        shared.users.set(id, { caller, folder, root })
        try {
            await shared.started
        } catch (error) {
            if (this.watches.get(root) === shared) this.watches.delete(root)
            throw error
        }
        return id
    }

    private startWatch(root: string): SharedWatch {
        const users = new Map<string, Watched>()
        const each = (tell: (watched: Watched) => void) => {
            // A window that asked twice for one folder is told once.
            const told = new Set<string>()
            for (const watched of users.values()) {
                const key = `${watched.caller} ${watched.folder}`
                if (!told.has(key)) tell(watched)
                told.add(key)
            }
        }
        const watch = new FolderWatch(root, {
            changed: (paths) => each(({ caller, folder }) => this.parts.host.emit(caller, 'fsChanged', { folder, paths })),
            lost: () => {
                this.watches.delete(root)
                each(({ caller, folder }) => this.parts.host.emit(caller, 'watchLost', { folder }))
            },
        })
        return { watch, users, started: watch.start() }
    }

    private unwatch(id: string): void {
        for (const [root, shared] of this.watches) {
            if (!shared.users.delete(id) || shared.users.size > 0) continue
            shared.watch.close()
            this.watches.delete(root)
        }
    }

    private readonly handlers: Handlers = {
        'shell.openExternal': ({ url }) => this.openExternal(url),
        'shell.showInFileManager': ({ folder, path }) => this.showInFileManager(folder, path),
        'shell.print': (_args, caller) => this.parts.host.print(caller),
        'shell.setTheme': ({ scheme }) => this.parts.host.setTheme(scheme),
        'shell.closeAnswer': ({ allow }, caller) => this.parts.host.closeAnswer(caller, allow),
        'shell.defaultApp': async () => ({ state: await this.parts.host.defaultApp() }),
        'shell.makeDefault': async () => ({ outcome: await this.parts.host.makeDefault() }),
        'clipboard.readText': (_args, caller) => this.parts.host.readClipboard(caller),

        'folders.pick': ({ title }, caller) => this.pick(caller, title),
        'folders.get': ({ folder }) => this.folderIfThere(folder),
        'folders.forget': ({ folder }) => (this.reached.delete(folder) ? undefined : this.parts.grants.forget('folder', folder)),
        'folders.relation': ({ a, b }) => this.relation(a, b),
        'folders.child': ({ folder, path }) => this.child(folder, path),

        'fs.list': ({ folder, path, stamps }) => this.folderFiles.list(this.folder(folder), path, stamps),
        'fs.stat': ({ folder, path }) => this.folderFiles.stat(this.folder(folder), path),
        'fs.canonicalPath': ({ folder, path }) => this.folderFiles.canonicalPath(this.folder(folder), path),
        'fs.read': ({ folder, path }) => this.folderFiles.read(this.folder(folder), path),
        'fs.readMany': ({ folder, paths }) => this.folderFiles.readMany(this.folder(folder), paths),
        'fs.write': async ({ folder, path, bytes, ...options }) => {
            await this.mayChange(folder, path, 'write')
            return this.folderFiles.write(this.folder(folder), path, bytes, options)
        },
        'fs.createDirectory': async ({ folder, path }) => {
            await this.mayChange(folder, path, 'make')
            return this.folderFiles.createDirectory(this.folder(folder), path)
        },
        'fs.remove': async ({ folder, path }) => {
            await this.mayChange(folder, path, 'make')
            return this.folderFiles.remove(this.folder(folder), path)
        },
        'fs.move': async ({ folder, from, to }) => {
            await this.mayChange(folder, from, 'make')
            return this.folderFiles.move(this.folder(folder), from, to)
        },
        'fs.walk': ({ folder, path, skip, limit }) => this.folderFiles.walk(this.folder(folder), path, skip, limit),
        'fs.watch': ({ folder }, caller) => this.watch(caller, folder),
        'fs.unwatch': ({ watch }) => this.unwatch(watch),

        'files.read': ({ file }) => this.openedFiles.read(file),
        'files.stat': ({ file }) => this.openedFiles.info(file),
        'files.readPart': ({ file, offset, length }) => this.openedFiles.readPart(file, offset, length),
        'files.write': ({ file, bytes, ifStamp }) => this.openedFiles.write(file, bytes, ifStamp),
        'files.release': ({ file }) => this.openedFiles.release(file),
        'files.folder': async ({ file }) => {
            const { name, displayPath, kind, graphName } = await this.fileFolder(file)
            return { name, displayPath, kind, graphName }
        },
        'files.openFolder': ({ file }, caller) => this.openFileFolder(caller, file),
        'files.relation': ({ file, folder }) => this.fileRelation(file, folder),
        'files.reach': ({ file }, caller) => this.reach(caller, file),

        'save.open': ({ name }, caller) => this.openSave(caller, name),
        'save.write': ({ save, bytes }, caller) => this.saves.write(caller, save, bytes),
        'save.commit': ({ save }, caller) => this.saves.commit(caller, save),
        'save.abort': ({ save }, caller) => this.saves.abort(caller, save),

        'launches.take': (_args, caller) => this.parts.host.takeLaunches(caller),
        'auth.signIn': () => this.parts.signIn.signIn(),
        'auth.accessToken': ({ forceRefresh }) => this.parts.signIn.accessToken(forceRefresh ?? false),
        'auth.signedIn': () => this.parts.signIn.signedIn(),
        'auth.signOut': () => this.parts.signIn.signOut(),
        'passcode.remember': ({ key }) => this.parts.passcode.remember(key),
        'passcode.recall': () => this.parts.passcode.recall(),
        'passcode.forget': () => this.parts.passcode.forget(),
        // Electron's own WebAuthn serves the desktop app's pages, so the shell makes no passkeys.
        'passkeys.create': () => { throw new NativeFailure('NotSupportedError', 'The desktop app makes passkeys in the page.') },
        'passkeys.get': () => { throw new NativeFailure('NotSupportedError', 'The desktop app makes passkeys in the page.') },
        'updates.status': () => this.parts.updates.status(),
        'updates.check': () => this.parts.updates.check(),
        'updates.install': () => this.parts.updates.install(),
        'extensionFrames.put': (args) => {
            const page = checkedFramePage(args)
            if (!page) throw new NativeFailure('OperationError', 'That is not a frame page this app may keep.')
            this.parts.framePages.put(page)
        },
        'extensionFrames.remove': (args) => {
            const release = checkedRelease(args)
            if (!release) throw new NativeFailure('OperationError', 'That names no release of an extension.')
            this.parts.framePages.remove(release)
        },
    }
}
