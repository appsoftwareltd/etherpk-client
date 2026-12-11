package com.etherpk.app.update

import android.app.Activity
import android.content.Context
import com.etherpk.app.auth.Http
import java.util.concurrent.CompletableFuture

/**
 * What a build's `appUpdates` (in its own source set, `direct` or `play`) is made from. The two builds
 * keep their updates apart: only the build from the release page may install apps, and only the build
 * for Google Play carries Google Play's library.
 */
class UpdateParts(
    val context: Context,
    val http: Http,
    /** The public keys the feed may be signed with (apps/desktop/update-keys.json). */
    val keys: List<UpdateKey>,
    val changed: (Map<String, Any?>) -> Unit,
    val log: (String, Throwable) -> Unit,
    /** Runs [body] on the main thread with the activity on the screen, and fails when there is none. */
    val withActivity: (body: (Activity) -> CompletableFuture<Boolean>) -> CompletableFuture<Boolean>,
)
