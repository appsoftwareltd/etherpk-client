package com.etherpk.app.web

import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.domerrors.NotAllowedError
import androidx.credentials.exceptions.domerrors.SecurityError
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import com.etherpk.app.bridge.Failure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The page's passkeys for protected documents belong to the domain the build names (the web Client's),
 * where that domain is the app's own address or one it ends in. Otherwise there are none, and the page
 * unlocks with the passphrase. What Credential Manager refuses with reaches the page by the name a
 * browser's WebAuthn would give.
 */
class PasskeysTest {
    @Test fun theBuildsDomainWhenTheAppsAddressIsUnderIt() {
        assertEquals("app.etherpk.com", Passkeys.domain("app.etherpk.com"))
        assertEquals("etherpk.com", Passkeys.domain("etherpk.com"))
        assertEquals(APP_HOST, Passkeys.domain(APP_HOST))
    }

    @Test fun noneForAnotherDomainOrNoDomain() {
        assertNull(Passkeys.domain("notes.example.com"))
        assertNull(Passkeys.domain("pp.etherpk.com"))
        assertNull(Passkeys.domain(""))
    }

    @Test fun aCancelledPromptAndAnUnknownPasskeyAreRefusals() {
        assertEquals(Failure.NOT_ALLOWED, Passkeys.failure(CreateCredentialCancellationException("dismissed")).failure)
        assertEquals(Failure.NOT_ALLOWED, Passkeys.failure(NoCredentialException("none")).failure)
    }

    @Test fun aDomErrorKeepsItsName() {
        assertEquals(Failure.SECURITY, Passkeys.failure(CreatePublicKeyCredentialDomException(SecurityError(), "rp id")).failure)
        assertEquals(Failure.NOT_ALLOWED, Passkeys.failure(GetPublicKeyCredentialDomException(NotAllowedError(), "denied")).failure)
    }

    @Test fun noPasswordManagerIsNotSupported() {
        assertEquals(Failure.NOT_SUPPORTED, Passkeys.failure(CreateCredentialProviderConfigurationException("no provider")).failure)
    }

    @Test fun theSystemsWordsGoToTheLogWithTheCause() {
        val cause = CreateCredentialCancellationException("dismissed")
        val failure = Passkeys.failure(cause)
        assertEquals("dismissed", failure.message)
        assertEquals(cause, failure.cause)
    }
}
