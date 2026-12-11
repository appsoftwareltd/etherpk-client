/**
 * What the Windows installer script writes, read as text: this computer cannot run it. A run under
 * Wine (Desktop App.md, "The installer's registry keys") checks what it does.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARKDOWN_PROG_ID, WINDOWS_DEFAULT_APPS } from './default-app.ts'

const scriptPath = join(import.meta.dirname, '../../resources/installer.nsh')
const script = readFileSync(scriptPath, 'utf8')
const makensis = spawnSync('makensis', ['-VERSION']).status === 0
const macro = (name: string) => {
    const found = new RegExp(`!macro ${name}\\n([\\s\\S]*?)!macroend`).exec(script)
    if (!found) throw new Error(`No ${name} in installer.nsh`)
    return found[1]
}
/** The keys a part of the script writes under HKCU, as `Software\…`. */
const keysWritten = (text: string) => [...text.matchAll(/WriteReg(?:Expand)?Str HKCU "([^"]+)"/g)].map((found) => found[1])

describe('the Windows installer script', () => {
    const install = macro('customInstall')
    const uninstall = macro('customUnInstall')

    it('lists EtherPK in Default apps under the name the setting opens, for every markdown name', () => {
        expect(install).toContain(`WriteRegStr HKCU "Software\\RegisteredApplications" "EtherPK" "Software\\EtherPK\\Capabilities"`)
        expect(new URL(WINDOWS_DEFAULT_APPS).searchParams.get('registeredAppUser')).toBe('EtherPK')
        for (const extension of ['.md', '.markdown', '.mdown', '.mkd']) {
            expect(install).toContain(`"Software\\EtherPK\\Capabilities\\FileAssociations" "${extension}" "${MARKDOWN_PROG_ID}"`)
            expect(script).toContain(`!insertmacro \${MACRO} "${extension}" "${MARKDOWN_PROG_ID}"`)
        }
    })

    it('offers the other types under Open with only, never as the default', () => {
        for (const extension of ['.pdf', '.epub', '.png', '.csv', '.txt']) {
            expect(script).toContain(`!insertmacro \${MACRO} "${extension}" "EtherPK.File"`)
            expect(install).not.toContain(`FileAssociations" "${extension}"`)
        }
        // A ProgID of the extension's own default ("Software\Classes\.md" with no subkey) is never written.
        expect(keysWritten(install).filter((key) => /^Software\\Classes\\\.[a-z]+$/.test(key))).toEqual([])
    })

    it('opens a folder from its menu and from the space inside one', () => {
        expect(install).toContain(`"Software\\Classes\\Directory\\shell\\EtherPK\\command" "" '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "%1"'`)
        expect(install).toContain(`"Software\\Classes\\Directory\\Background\\shell\\EtherPK\\command" "" '"$INSTDIR\\\${APP_EXECUTABLE_FILENAME}" "%V"'`)
    })

    it('adds its folder to the Path on install and takes it out on uninstall, and leaves a Path it could not read whole', () => {
        expect(install).toContain('Call etherpkAddToPath')
        expect(uninstall).toContain('Call un.etherpkRemoveFromPath')
        for (const fn of ['etherpkAddToPath', 'un.etherpkRemoveFromPath']) {
            const body = new RegExp(`Function ${fn.replace('.', '\\.')}\\n([\\s\\S]*?)FunctionEnd`).exec(script)![1]
            expect(body).toMatch(/ReadRegStr \$R0 HKCU "Environment" "Path"\n {2}\$\{If\} \$\{Errors\}\n {4}Return/)
            expect(body).toContain('${If} $R1 >= ${ETHERPK_PATH_LIMIT}')
            expect(body).toContain('WriteRegExpandStr HKCU "Environment" "Path"')
        }
    })

    it('takes away on uninstall every key it wrote', () => {
        const removed = [...uninstall.matchAll(/DeleteRegKey(?: \/ifempty)? HKCU "([^"]+)"/g)].map((found) => found[1])
        const valuesRemoved = [...uninstall.matchAll(/DeleteRegValue HKCU "([^"]+)" "([^"]+)"/g)].map((found) => `${found[1]}|${found[2]}`)
        for (const key of keysWritten(install)) {
            if (key === 'Environment') continue
            const under = removed.some((one) => key === one || key.startsWith(`${one}\\`))
            expect(under || valuesRemoved.some((one) => one.startsWith(`${key}|`)), key).toBe(true)
        }
    })
})

describe('the Windows installer script compiles', () => {
    // electron-builder includes the script before its own LogicLib in the uninstaller pass, so a
    // `${If}` there is an unknown command unless the script includes LogicLib itself.
    it('includes LogicLib before its first ${If}', () => {
        const include = script.indexOf('!include "LogicLib.nsh"')
        expect(include, 'Add !include "LogicLib.nsh" at the top of installer.nsh').toBeGreaterThanOrEqual(0)
        expect(include).toBeLessThan(script.indexOf('${If}'))
    })

    // Where makensis is on the PATH (`nix-shell -p nsis` on NixOS), each pass is compiled as
    // electron-builder compiles it: the script first, before anything else is included.
    for (const pass of ['installer', 'uninstaller'] as const) {
        it.skipIf(!makensis)(`compiles in the ${pass} pass`, () => {
            const dir = mkdtempSync(join(tmpdir(), 'etherpk-nsis-'))
            try {
                const call = pass === 'installer' ? 'Call etherpkAddToPath' : 'Call un.etherpkRemoveFromPath'
                writeFileSync(join(dir, 'main.nsi'), [
                    'Unicode true',
                    ...(pass === 'uninstaller' ? ['!define BUILD_UNINSTALLER'] : []),
                    '!define APP_EXECUTABLE_FILENAME etherpk.exe',
                    `!include "${scriptPath}"`,
                    `OutFile "${join(dir, 'out.exe')}"`,
                    // makensis refuses a script with no installer section.
                    ...(pass === 'uninstaller' ? ['Section "main"', 'SectionEnd'] : []),
                    `Section "${pass === 'installer' ? 'main' : 'uninstall'}"`,
                    `  ${call}`,
                    'SectionEnd',
                    '',
                ].join('\n'))
                const run = spawnSync('makensis', ['-V1', join(dir, 'main.nsi')], { encoding: 'utf8' })
                expect(run.status, run.stderr + run.stdout).toBe(0)
            } finally {
                rmSync(dir, { recursive: true, force: true })
            }
        })
    }
})
