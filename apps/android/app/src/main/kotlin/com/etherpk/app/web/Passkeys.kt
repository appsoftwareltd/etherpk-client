package com.etherpk.app.web

import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialNoCreateOptionException
import androidx.credentials.exceptions.CreateCredentialProviderConfigurationException
import androidx.credentials.exceptions.CreateCredentialUnsupportedException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import androidx.credentials.exceptions.publickeycredential.CreatePublicKeyCredentialDomException
import androidx.credentials.exceptions.publickeycredential.GetPublicKeyCredentialDomException
import com.etherpk.app.BuildConfig
import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure

/**
 * Passkeys for protected documents. The WebView runs no WebAuthn on the app's own pages: they are
 * served from inside the app with no TLS certificate, and Chromium refuses with "WebAuthn is not
 * supported on sites with TLS certificate errors". So the page asks the shell (`passkeys.*`), and the
 * activity asks Android's Credential Manager with the page's WebAuthn JSON. Android lets the app use
 * passkeys only for a domain whose `/.well-known/assetlinks.json` names it: the build names that
 * domain (the web Client's, `passkeyDomain` in the Installed Build's settings, ADR 0215), the page is
 * told it as `ShellInfo.passkeyDomain`, and the manifest's `asset_statements` points at its file.
 */
object Passkeys {
    /** The domain the page's passkeys belong to, or null for none. WebAuthn takes only the app's own host or a domain it ends in. */
    fun domain(built: String = BuildConfig.PASSKEY_DOMAIN): String? =
        built.takeIf { it.isNotEmpty() && (APP_HOST == it || APP_HOST.endsWith(".$it")) }

    /**
     * What the page is told when Credential Manager refuses, by the names a browser's WebAuthn uses,
     * so the page words it as it would in a browser. The system's own message goes to the log.
     */
    fun failure(error: Throwable): BridgeFailure {
        val name = when (error) {
            is CreateCredentialCancellationException, is GetCredentialCancellationException -> Failure.NOT_ALLOWED
            is CreatePublicKeyCredentialDomException -> domName(error.domError.javaClass.simpleName)
            is GetPublicKeyCredentialDomException -> domName(error.domError.javaClass.simpleName)
            // No passkey on this phone for the request, said apart from a refusal so the page can wait
            // for one just made to appear.
            is NoCredentialException -> Failure.NOT_FOUND
            is CreateCredentialNoCreateOptionException,
            is CreateCredentialProviderConfigurationException, is GetCredentialProviderConfigurationException,
            is CreateCredentialUnsupportedException, is GetCredentialUnsupportedException,
            -> Failure.NOT_SUPPORTED
            else -> Failure.NOT_ALLOWED
        }
        return BridgeFailure(name, error.message ?: error.javaClass.simpleName, error)
    }

    /** A WebAuthn DOM error's name, where the bridge has one; any other is a refusal. */
    private fun domName(simpleName: String): String = when (simpleName) {
        "NotAllowedError" -> Failure.NOT_ALLOWED
        "SecurityError" -> Failure.SECURITY
        "NotSupportedError" -> Failure.NOT_SUPPORTED
        "InvalidStateError" -> Failure.BUSY
        "AbortError" -> Failure.ABORT
        else -> Failure.NOT_ALLOWED
    }
}
