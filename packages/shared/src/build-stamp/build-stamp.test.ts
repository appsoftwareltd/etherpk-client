import { describe, expect, it } from 'vitest'
import { buildStampComment, buildStampDetail, buildStampLabel, decorateHtmlWithBuildStamp } from './build-stamp'

const info = {
    version: '0.8.2',
    commit: '697f1cf5a1b2c3d4e5f60718293a4b5c6d7e8f90',
    builtAt: '2026-08-31T09:15:00.000Z',
}

describe('buildStampComment', () => {
    it('names the app, the release version, the commit and the build instant', () => {
        expect(buildStampComment('etherpk-client', info)).toBe(
            '<!-- etherpk-client version 0.8.2 commit 697f1cf5a1b2c3d4e5f60718293a4b5c6d7e8f90 built 2026-08-31T09:15:00.000Z -->',
        )
    })

    it('cannot be closed early by a hostile GIT_COMMIT value', () => {
        const stamp = buildStampComment('etherpk-client', { ...info, commit: '--><script>alert(1)</script>' })

        expect(stamp).not.toContain('<script>')
        expect(stamp.indexOf('-->')).toBe(stamp.length - 3)
    })

    it('cannot be closed early by a hostile version either', () => {
        const stamp = buildStampComment('etherpk-client', { ...info, version: '1.0.0--><script>' })

        expect(stamp).not.toContain('<script>')
        expect(stamp.indexOf('-->')).toBe(stamp.length - 3)
    })

    it('reports unknown rather than an empty field', () => {
        expect(buildStampComment('etherpk-client', { version: '', commit: '', builtAt: '' })).toBe(
            '<!-- etherpk-client version unknown commit unknown built unknown -->',
        )
    })
})

describe('decorateHtmlWithBuildStamp', () => {
    const stamp = '<!-- etherpk-client version 0.8.2 commit abc built 2026-08-31T09:15:00.000Z -->'

    it('inserts the stamp immediately after the doctype', () => {
        expect(decorateHtmlWithBuildStamp('<!doctype html>\n<html lang="en">', stamp)).toBe(
            `<!doctype html>\n${stamp}\n<html lang="en">`,
        )
    })

    it('stamps only the first doctype it sees', () => {
        const html = '<!doctype html><html lang="en"><body>&lt;!doctype html&gt;<!doctype html></body>'

        expect(html.split(stamp).length - 1).toBe(0)
        expect(decorateHtmlWithBuildStamp(html, stamp).split(stamp).length - 1).toBe(1)
    })

    it('leaves a chunk without a doctype untouched', () => {
        expect(decorateHtmlWithBuildStamp('<div>tail chunk</div>', stamp)).toBe('<div>tail chunk</div>')
    })
})

describe('buildStampLabel', () => {
    it('reads as the version and the first seven characters of the commit', () => {
        expect(buildStampLabel(info)).toBe('Version 0.8.2 (697f1cf)')
    })

    it('leaves the commit out when the build had none to report', () => {
        expect(buildStampLabel({ ...info, commit: 'unknown' })).toBe('Version 0.8.2')
    })

    it('leaves out a commit that is not a commit id, rather than showing what the build passed in', () => {
        expect(buildStampLabel({ ...info, commit: '<b>main</b>' })).toBe('Version 0.8.2')
    })

    it('keeps only the characters a version has', () => {
        expect(buildStampLabel({ ...info, version: '1.0.0<script>' })).toBe('Version 1.0.0script (697f1cf)')
    })
})

describe('buildStampDetail', () => {
    it('names the whole commit and when the build was made', () => {
        expect(buildStampDetail(info)).toBe('Version 0.8.2, commit 697f1cf5a1b2c3d4e5f60718293a4b5c6d7e8f90, built 2026-08-31T09:15:00.000Z')
    })

    it('leaves out a commit the build did not have', () => {
        expect(buildStampDetail({ ...info, commit: 'unknown' })).toBe('Version 0.8.2, built 2026-08-31T09:15:00.000Z')
    })
})
