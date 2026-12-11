/** Putting a checked release in the place of the running app, on each platform. */
import { type ChildProcess, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, chmod, copyFile, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PlatformKey } from './feed.ts'
import { type Installer, InstallerNotStarted } from './updates.ts'

/** The app's windows and its end, which an installer needs. */
export interface AppLife {
    /** Close every window the ordinary way, and keep the app running with none. False when one stayed open. */
    closeAll(): Promise<boolean>
    /** Open a window again, after `closeAll`, when the install could not go on. */
    reopen(): void
    quit(): void
    relaunch(executable: string): void
}

export type Spawner = (command: string, args: string[], options: { detached: boolean; stdio: 'ignore' }) => ChildProcess

/** What the .deb installs, by which it installs its own updates as root (resources/linux/install-update). */
export const DEB_UPDATER = '/usr/lib/etherpk/install-update'
export const PKEXEC = '/usr/bin/pkexec'
/** pkexec's exit when the person closed the password question, or was not let in. */
const PKEXEC_REFUSED = 126
/** Where the .deb puts the app, which starts again once it is installed. */
const DEB_EXECUTABLE = '/opt/EtherPK/etherpk'

/** Whether [path] is a file this account may run. */
export type CanRun = (path: string) => Promise<boolean>
const canRun: CanRun = (path) => access(path, constants.X_OK).then(() => true, () => false)

/** The program's exit code. Rejects when the system would not start it. */
function ended(child: ChildProcess): Promise<number | null> {
    return new Promise((resolve, reject) => {
        child.once('exit', (code) => resolve(code))
        child.once('error', reject)
    })
}

/** Resolves once the program is running, and rejects when the system would not start it. */
function started(child: ChildProcess): Promise<void> {
    return new Promise((resolve, reject) => {
        child.once('spawn', () => resolve())
        child.once('error', reject)
    })
}

/** How this copy of the app was installed, or null when it cannot tell: a development run, an unpacked folder. */
export function installedAs(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, arch: string, executable: string, packaged: boolean): PlatformKey | null {
    if (!packaged || arch !== 'x64') return null
    if (platform === 'win32') return 'windows-x64'
    if (platform !== 'linux') return null
    if (env.APPIMAGE) return 'linux-x64-appimage'
    return executable.startsWith('/opt/EtherPK/') ? 'linux-x64-deb' : null
}

/** Write a copy of `source` beside `target` and put it in its place in one rename. */
export async function replaceExecutable(source: string, target: string): Promise<void> {
    const temporary = join(dirname(target), `.${Date.now()}-etherpk-update`)
    try {
        await copyFile(source, temporary, constants.COPYFILE_EXCL)
        await chmod(temporary, 0o755)
        const handle = await open(temporary, 'r')
        await handle.sync().finally(() => handle.close())
        await rename(temporary, target)
    } catch (error) {
        await rm(temporary, { force: true })
        throw error
    }
}

export async function installerFor(platform: PlatformKey, env: NodeJS.ProcessEnv, life: AppLife, spawner: Spawner = spawn, runnable: CanRun = canRun): Promise<Installer> {
    if (platform === 'linux-x64-appimage') {
        const target = env.APPIMAGE!
        // An AppImage in a folder only an administrator writes to cannot replace itself.
        const installs = await access(dirname(target), constants.W_OK).then(() => true, () => false)
        return {
            platform, installs,
            async install(path) {
                // Replaced first, while there is still a window to say so if it fails. The file that is
                // running stays as it is until the app ends.
                await replaceExecutable(path, target)
                if (!(await life.closeAll())) return false
                life.relaunch(target)
                life.quit()
                return true
            },
        }
    }
    if (platform === 'windows-x64') {
        return {
            platform, installs: true,
            async install(path) {
                if (!(await life.closeAll())) return false
                // /S: no questions. --force-run: start the app again when done. The installer is for this
                // account only, so Windows asks for no administrator. It waits for this app to end.
                try {
                    const child = spawner(path, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' })
                    await started(child)
                    child.unref()
                } catch (error) {
                    // Security software, or a file gone from the folder: the app stays, and says so.
                    life.reopen()
                    throw new InstallerNotStarted('The installer did not start.', { cause: error })
                }
                life.quit()
                return true
            },
        }
    }
    if (platform === 'linux-x64-deb') {
        // A .deb from before EtherPK installed its own updates has no updater, and a system without
        // pkexec cannot ask for the password: the person downloads it from the release's page.
        const installs = (await runnable(PKEXEC)) && (await runnable(DEB_UPDATER))
        return {
            platform, installs,
            async install(path, release) {
                // Closed first, so no window runs on files apt is replacing. The password question
                // comes from the desktop's own polkit agent.
                if (!(await life.closeAll())) return false
                let code: number | null
                try {
                    code = await ended(spawner(PKEXEC, [DEB_UPDATER, path, release.sha512], { detached: false, stdio: 'ignore' }))
                } catch (error) {
                    life.reopen()
                    throw new Error('pkexec did not start.', { cause: error })
                }
                if (code === 0) {
                    life.relaunch(DEB_EXECUTABLE)
                    life.quit()
                    return true
                }
                life.reopen()
                // The person closed the password question: the update waits, as after closing a window.
                if (code === PKEXEC_REFUSED) return false
                throw new Error(`The updater ended with ${code}.`)
            },
        }
    }
    return { platform, installs: false, install: async () => false }
}
