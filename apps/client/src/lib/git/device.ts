/** Chrome on Android opens a folder, and has no terminal to run the Git Bridge in. */
export const ON_PHONE = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
