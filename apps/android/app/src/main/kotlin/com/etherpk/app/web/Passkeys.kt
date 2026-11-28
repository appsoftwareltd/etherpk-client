package com.etherpk.app.web

import android.annotation.SuppressLint
import android.webkit.WebSettings
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.etherpk.app.BuildConfig

/**
 * Passkeys for protected documents in the WebView. They are off in a WebView until the app turns them on,
 * and then Android lets the app use passkeys only for a domain whose `/.well-known/assetlinks.json` names
 * the app. The build names that domain (the web Client's, `passkeyDomain` in the Installed Build's
 * settings), and the page is told it as `ShellInfo.passkeyDomain`, since its own address serves no file.
 */
object Passkeys {
    /**
     * The domain the page's passkeys belong to, or null for none. WebAuthn takes only the page's own host
     * or a domain it ends in.
     */
    fun domain(built: String = BuildConfig.PASSKEY_DOMAIN, supported: () -> Boolean = { WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION) }): String? =
        built.takeIf { it.isNotEmpty() && (APP_HOST == it || APP_HOST.endsWith(".$it")) && supported() }

    /** Lets the page create and use passkeys, as the app, when there is a domain for them. */
    // domain() has checked WebViewFeature.WEB_AUTHENTICATION, which lint cannot see through.
    @SuppressLint("RequiresFeature")
    fun turnOn(settings: WebSettings) {
        if (domain() == null) return
        WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
    }
}
