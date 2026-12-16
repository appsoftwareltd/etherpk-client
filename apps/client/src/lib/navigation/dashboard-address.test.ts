import { describe, expect, it } from 'vitest'

import { loadsAgainAfterSignIn } from '#lib/auth/managed-sign-in.js'
import { isWorkspaceAddress } from '#lib/install/launch-target.js'
import { isAppPagePath } from '#lib/offline/app-shell.js'

import { DASHBOARD_PATH, FORMER_DASHBOARD_PATH, movedDashboardAddress } from './dashboard-address'

describe('the Dashboard address', () => {
    it('is /dashboard, and the page was at /graphs before', () => {
        expect(DASHBOARD_PATH).toBe('/dashboard')
        expect(FORMER_DASHBOARD_PATH).toBe('/graphs')
    })

    it('a former address leads to the Dashboard with its query and fragment', () => {
        expect(movedDashboardAddress({ search: '', hash: '' })).toBe('/dashboard')
        expect(movedDashboardAddress({ search: '?tab=sync&server=notes.example.org', hash: '' })).toBe('/dashboard?tab=sync&server=notes.example.org')
        expect(movedDashboardAddress({ search: '?tab=agents', hash: '#theme=dark' })).toBe('/dashboard?tab=agents#theme=dark')
    })

    it('both addresses are app pages, so the kept page answers each of them offline and in a Native App', () => {
        expect(isAppPagePath('/dashboard')).toBe(true)
        expect(isAppPagePath('/graphs')).toBe(true)
    })

    it('neither address is a workspace address', () => {
        expect(isWorkspaceAddress('/dashboard')).toBe(false)
        expect(isWorkspaceAddress('/graphs')).toBe(false)
    })

    it('the Dashboard loads again after a sign-in', () => {
        expect(loadsAgainAfterSignIn('/dashboard')).toBe(true)
        expect(loadsAgainAfterSignIn('/dashboard?tab=sync')).toBe(true)
        expect(loadsAgainAfterSignIn('/dashboards')).toBe(false)
    })
})
