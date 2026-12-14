/**
 * What the person approved of each folder, and asking them when it changed (ADR 0202, decision 6).
 *
 * Starting the Git Bridge for a folder it has never served is the approval of what is there, and the
 * terminal lists it, unless a setting there can run a program: then the person is asked first, since
 * a page with the folder open could have written it before the Git Bridge ever started. After that,
 * a repository with other settings, other hooks or another `.git`
 * waits for `approve`, and so do a repository in a folder that had none, one kept in another place
 * that does not name the folder, and a path that led to another folder before.
 *
 * Kept by folder and not by repository: two folders of one repository can have hooks on for one and
 * off for the other, and a folder must not take up what was approved of another.
 */
import type { Folder } from './folders'
import { type Approval, type Difference, type Setting, type Snapshot, describeSetting, difference, forTerminal, namesPlace, namesProgram } from './guard'

export interface ApprovalStore {
    /** Undefined for a folder never served, null for one that had no repository. */
    approval(folder: string): Approval | null | undefined
    approve(folder: string, approval: Approval | null): Promise<void>
    /** The folder a path the person typed led to, or null for one never typed. */
    place(typed: string): string | null
    setPlace(typed: string, folder: string): Promise<void>
}

export interface Approvals {
    /** The Git Bridge starts with this folder, and this repository or none. */
    start(folder: Folder, now: Snapshot | null): Promise<void>
    /** Whether the repository is as it was approved. The person is asked when it is not. */
    check(folder: Folder, now: Snapshot): boolean
    /** Approve what was shown under a number. Answers whether something was. */
    approve(number: number): Promise<boolean>
}

/** A folder is asked about this often at the most, so that one change cannot push another off the screen. */
export const ASK_EVERY_MS = 5_000

/** The others listed at most, so that what can run a program is on the screen with the question. */
const OTHERS_SHOWN = 10

const runsOrConnects = (setting: Setting) => namesProgram(setting) || namesPlace(setting)

/**
 * What changed, as the terminal lists it: the others first, ten at most, then all that can run a
 * program or say where Git connects, just above the question, so a long list cannot push one off
 * the screen.
 */
export function describeDifference(what: Difference): string[] {
    const others = [
        ...what.added.filter((setting) => !runsOrConnects(setting)).map((setting) => `    ${describeSetting(setting)}`),
        ...what.removed.map((key) => `    ${forTerminal(key)} (removed)`),
        ...(what.reordered ? ['    The same settings are in another order'] : []),
    ]
    const check = [
        ...(what.place === null ? [] : [`    The repository is ${forTerminal(what.place)}`]),
        ...(what.alternates ? ['    The repository reads its objects from another place than before'] : []),
        ...what.added.filter(runsOrConnects).map((setting) => `    ${describeSetting(setting)}`),
        ...what.hooks.map((name) => `    hook ${forTerminal(name)}`),
    ]
    const more = others.length - OTHERS_SHOWN
    return [...others.slice(0, OTHERS_SHOWN), ...(more > 0 ? [`    and ${more} more that name no program and no place`] : []), ...(check.length > 0 ? ['These can run a program or say where Git connects:', ...check] : [])]
}

const listOf = (now: Snapshot): string[] => [...now.settings.map((setting) => `    ${describeSetting(setting)}`), ...hooksOf(now)]
const hooksOf = (now: Snapshot): string[] => (now.approval.hooks ?? []).map(([name]) => `    hook ${forTerminal(name)}`)

export function createApprovals(store: ApprovalStore, options: { print(line: string): void; interactive: boolean; now?: () => number }): Approvals {
    const clock = options.now ?? Date.now
    /** What was shown and waits for the person's answer, by folder. */
    const asking = new Map<string, { folder: Folder; now: Approval; number: number }>()
    /** When each folder was last asked about, whether or not that question still waits. */
    const askedAt = new Map<string, number>()
    let last = 0

    /** Where the paths the person typed for a folder led when they last typed them, if that was elsewhere. */
    const placesBefore = (folder: Folder): string[] => folder.typed.map((typed) => store.place(typed)).filter((place) => place !== null && place !== folder.path) as string[]

    function ask(folder: Folder, what: string[], now: Approval, first = false): void {
        const before = asking.get(folder.path)
        // Asked once for one change: the Client reads the status often. The one shown stays the one answered.
        if (before && JSON.stringify(before.now) === JSON.stringify(now)) return
        if (clock() - (askedAt.get(folder.path) ?? -Infinity) < ASK_EVERY_MS) return
        const number = ++last
        asking.set(folder.path, { folder, now, number })
        askedAt.set(folder.path, clock())
        options.print(first ? `\n${forTerminal(folder.path)} has Git settings that can run a program:` : `\nThe Git settings or hooks of ${forTerminal(folder.path)} are not the ones you approved:`)
        for (const line of what) options.print(line)
        const these = first ? 'these settings' : 'the changes'
        options.print(
            options.interactive
                ? `Nothing runs in that folder until you approve ${these}. If you ${first ? 'set them' : 'made the changes'}, type "approve ${number}" and press Enter.`
                : `Nothing runs in that folder. To approve ${these}, start the Git Bridge in a terminal.`,
        )
    }

    function check(folder: Folder, now: Snapshot): boolean {
        const what = difference(store.approval(folder.path) ?? null, now)
        const places = placesBefore(folder)
        if (what === null && places.length === 0) {
            asking.delete(folder.path)
            return true
        }
        const lines = [...places.map((place) => `    The path you typed led to ${forTerminal(place)} before`), ...(what === null ? [] : describeDifference(what)), ...now.elsewhere.map((place) => `    The repository is also kept in ${forTerminal(place)}`)]
        ask(folder, lines, now.approval)
        return false
    }

    const keepPlaces = async (folder: Folder): Promise<void> => {
        for (const typed of folder.typed) if (store.place(typed) !== folder.path) await store.setPlace(typed, folder.path)
    }

    return {
        check,
        async start(folder, now) {
            const approved = store.approval(folder.path)
            const strange = placesBefore(folder).length > 0
            if (now === null) {
                if (strange) return
                if (approved === undefined) await store.approve(folder.path, null)
                return keepPlaces(folder)
            }
            if (approved === undefined && !strange && now.elsewhere.length === 0) {
                // A setting that can run a program may have been written by a page before the Git Bridge first started.
                // Hooks on is the grant of the folder's programs, so hooks in its settings are approved by naming it (decision 7).
                if (now.settings.some((setting) => namesProgram(setting) && !(folder.hooks && /^hook\./.test(setting.key)))) return ask(folder, describeDifference({ place: null, alternates: false, added: now.settings, removed: [], reordered: false, hooks: [] }), now.approval, true)
                for (const line of listOf(now)) options.print(line)
                await store.approve(folder.path, now.approval)
                return keepPlaces(folder)
            }
            // Naming the folder with --hooks approves the hooks it lists, as naming it did its settings.
            if (!strange && approved && approved.hooks === null && now.approval.hooks !== null && difference(approved, { ...now, approval: { ...now.approval, hooks: null } }) === null) {
                for (const line of hooksOf(now)) options.print(line)
                return store.approve(folder.path, now.approval)
            }
            if (check(folder, now)) await keepPlaces(folder)
        },
        async approve(number) {
            const answered = [...asking.values()].find((each) => each.number === number)
            if (!answered) return false
            const { folder, now } = answered
            asking.delete(folder.path)
            // Answered, so the next change is asked about at once.
            askedAt.delete(folder.path)
            // Served without its hooks, the folder keeps what was approved of them.
            await store.approve(folder.path, { ...now, hooks: now.hooks ?? store.approval(folder.path)?.hooks ?? null })
            await keepPlaces(folder)
            return true
        },
    }
}
