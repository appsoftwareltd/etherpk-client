/**
 * The build this page runs: its release version, the commit it was made from and when it was
 * made, frozen into the bundle by the `define` in vite.config.ts (the same values as the build
 * stamp at the top of every page's source).
 */
import type { RunningBuild } from './update-reload'

export const RUNNING_BUILD: RunningBuild = __BUILD_INFO__
