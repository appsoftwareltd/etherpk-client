import { describe, expect, it } from 'vitest'
import { defaultAppState, type DefaultAppParts, linuxState, makeDefault, MARKDOWN_TYPES, WINDOWS_DEFAULT_APPS, windowsState } from './default-app.ts'

function parts(platform: NodeJS.Platform, answers: Record<string, { code: number; stdout: string } | Error> = {}) {
    const ran: string[] = []
    const opened: string[] = []
    let ensured = 0
    const it: DefaultAppParts = {
        platform,
        run: async (program, args) => {
            ran.push([program, ...args].join(' '))
            const answer = answers[program]
            if (answer instanceof Error) throw answer
            return answer ?? { code: 0, stdout: '' }
        },
        openExternal: async (url) => { opened.push(url) },
        ensureEntry: async () => { ensured++ },
    }
    return { parts: it, ran, opened, ensured: () => ensured }
}

describe('the default app for markdown', () => {
    it('reads what xdg-mime says on Linux', () => {
        expect(linuxState({ code: 0, stdout: 'etherpk.desktop\n' })).toBe('default')
        expect(linuxState({ code: 0, stdout: 'org.gnome.TextEditor.desktop\n' })).toBe('other')
        expect(linuxState({ code: 0, stdout: '\n' })).toBe('unknown')
        expect(linuxState({ code: 4, stdout: '' })).toBe('unknown')
        expect(linuxState(null)).toBe('unknown')
    })

    it('reads the person’s own choice on Windows', () => {
        const query = (progId: string) => ({ code: 0, stdout: `\r\nHKEY_CURRENT_USER\\...\\.md\\UserChoice\r\n    ProgId    REG_SZ    ${progId}\r\n\r\n` })
        expect(windowsState(query('EtherPK.Markdown'))).toBe('default')
        expect(windowsState(query('Applications\\notepad.exe'))).toBe('other')
        expect(windowsState({ code: 1, stdout: '' })).toBe('unknown')
        expect(windowsState({ code: 0, stdout: 'nothing like it' })).toBe('unknown')
    })

    it('asks the system it runs on, and says unknown when the program cannot start', async () => {
        const linux = parts('linux', { 'xdg-mime': { code: 0, stdout: 'etherpk.desktop' } })
        expect(await defaultAppState(linux.parts)).toBe('default')
        expect(linux.ran).toEqual(['xdg-mime query default text/markdown'])
        expect(await defaultAppState(parts('linux', { 'xdg-mime': new Error('ENOENT') }).parts)).toBe('unknown')
        expect(await defaultAppState(parts('darwin').parts)).toBe('unknown')
    })

    it('on Linux writes the menu entry first, then sets both names of markdown', async () => {
        const linux = parts('linux')
        expect(await makeDefault(linux.parts)).toBe('done')
        expect(linux.ensured()).toBe(1)
        expect(linux.ran).toEqual([`xdg-mime default etherpk.desktop ${MARKDOWN_TYPES.join(' ')}`])
    })

    it('on Linux says so when xdg-mime fails or is missing', async () => {
        await expect(makeDefault(parts('linux', { 'xdg-mime': { code: 2, stdout: '' } }).parts)).rejects.toMatchObject({ failure: 'OperationError' })
        await expect(makeDefault(parts('linux', { 'xdg-mime': new Error('ENOENT') }).parts)).rejects.toMatchObject({ failure: 'NotSupportedError' })
    })

    it('on Windows opens Default apps at EtherPK, which only the person can change', async () => {
        const windows = parts('win32')
        expect(await makeDefault(windows.parts)).toBe('settings')
        expect(windows.opened).toEqual([WINDOWS_DEFAULT_APPS])
        expect(windows.ran).toEqual([])
    })
})
