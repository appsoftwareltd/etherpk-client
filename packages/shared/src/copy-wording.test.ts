import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { describeCopyViolations, scanCopyWording } from './testing/copy-wording'

describe('copy wording', () => {
    it('says device, create and Block, and no retired name, in the pages and messages the apps share', () => {
        const source = fileURLToPath(new URL('.', import.meta.url))
        // `testing` holds the scanner, whose patterns spell out the words it refuses. A test is not
        // copy: the scan skips one inside a folder, and a file named here is read whatever it is.
        const roots = readdirSync(source).filter((name) => name !== 'testing' && !/\.(?:test|spec)\.ts$/.test(name))
        const violations = scanCopyWording(roots.map((name) => `${source}${name}`))
        expect(violations, describeCopyViolations(violations)).toEqual([])
    })
})
