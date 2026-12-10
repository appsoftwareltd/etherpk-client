package com.etherpk.app

import android.net.Uri
import com.etherpk.app.auth.SignInBrowser
import com.etherpk.app.files.SaveTarget
import java.util.concurrent.CompletableFuture

/** What the shell's methods need of the activity on the screen. Every call is made on the main thread. */
interface Screen {
    fun pickFolder(): CompletableFuture<Uri?>
    fun createDocument(name: String, type: String): CompletableFuture<SaveTarget>
    fun openExternal(url: String)
    /**
     * Open [url], an account page, in a browser tab over this activity (a Custom Tab), whose close
     * button comes back to the app. Falls back to [openExternal] without a browser that has one.
     */
    fun openOverApp(url: String)
    fun print(): CompletableFuture<Unit>
    fun setTheme(dark: Boolean)
    fun closeAnswered(allow: Boolean)
    /** The first item of the clipboard, or null. */
    fun clipboardItem(): android.content.ClipData.Item?
    fun send(message: ByteArray)
    /**
     * Make (`create`) or use a passkey through Android's Credential Manager, which shows its own sheet
     * over this activity: WebAuthn JSON in, the credential as JSON out. Fails with the reason
     * Credential Manager gives (web/Passkeys.kt).
     */
    fun passkey(create: Boolean, request: String): CompletableFuture<String>
    val signInBrowser: SignInBrowser
}
