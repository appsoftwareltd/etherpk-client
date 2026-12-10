import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { describeDarkStateTextViolations, scanDarkStateText } from '@appsoftwareltd/etherpk-shared/dark-state-text'

describe('state colours in the dark theme', () => {
    // The extensions are drawn in the Client, under its stylesheet.
    it('draws no dark state colour on text that the Client leaves dark in the dark theme', () => {
        const violations = scanDarkStateText(
            [fileURLToPath(new URL('.', import.meta.url)), fileURLToPath(new URL('../../../extensions', import.meta.url))],
            fileURLToPath(new URL('./app.css', import.meta.url)),
        )
        expect(violations, describeDarkStateTextViolations(violations)).toEqual([])
    })
})
