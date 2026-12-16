import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { homePath } from './home-path'

// A shell reads `~` in a bare path and leaves one in double quotes as it is, and an agent's settings
// file is read by no shell at all. So the Headless Client reads `~` itself.
describe('a path that starts with ~', () => {
    it('is read from the home folder', () => {
        expect(homePath('~', '/home/sam')).toBe('/home/sam')
        expect(homePath('~/src/garden', '/home/sam')).toBe(join('/home/sam', 'src', 'garden'))
        expect(homePath('~/', '/home/sam')).toBe(join('/home/sam', '.'))
    })

    it('is left as it is when ~ is only the start of a name', () => {
        for (const path of ['~garden', '~sam/src', './~/src', '/srv/~/src', 'src/~', '', '-']) expect(homePath(path, '/home/sam'), path).toBe(path)
    })
})
