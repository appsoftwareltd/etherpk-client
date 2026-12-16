/**
 * Where the focus goes in a menu from item `at` of `count` on `key`, or null for a key that moves
 * nothing. `at` is -1 while the focus is on the menu's button or on the menu itself: Down then goes
 * to the first item and Up to the last. The Dashboard's menus share it: a synced graph's More menu
 * and the Graphs tab's Folder menu.
 */
export function menuStep(key: string, at: number, count: number): number | null {
    if (key === 'ArrowDown') return (at + 1) % count
    if (key === 'ArrowUp') return at <= 0 ? count - 1 : at - 1
    if (key === 'Home') return 0
    if (key === 'End') return count - 1
    return null
}
