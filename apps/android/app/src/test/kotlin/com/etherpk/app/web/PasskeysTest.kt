package com.etherpk.app.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The page's passkeys for protected documents belong to the domain the build names (the web Client's),
 * where that domain is the app's own address or one it ends in, and the device's WebView can let the app
 * use passkeys. Otherwise there are none, and the page unlocks with the passphrase.
 */
class PasskeysTest {
    @Test fun theBuildsDomainWhenTheAppsAddressIsUnderIt() {
        assertEquals("app.etherpk.com", Passkeys.domain("app.etherpk.com") { true })
        assertEquals("etherpk.com", Passkeys.domain("etherpk.com") { true })
        assertEquals(APP_HOST, Passkeys.domain(APP_HOST) { true })
    }

    @Test fun noneForAnotherDomainNoDomainOrAWebViewWithoutPasskeys() {
        assertNull(Passkeys.domain("notes.example.com") { true })
        assertNull(Passkeys.domain("pp.etherpk.com") { true })
        assertNull(Passkeys.domain("") { true })
        assertNull(Passkeys.domain("app.etherpk.com") { false })
    }
}
