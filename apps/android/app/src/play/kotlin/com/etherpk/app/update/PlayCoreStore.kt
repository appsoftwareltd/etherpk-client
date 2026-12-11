package com.etherpk.app.update

import android.app.Activity
import com.etherpk.app.BuildConfig
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

/**
 * The build for Google Play asks Google Play about updates, through its In-App Updates library. It
 * never reads the feed and never installs anything itself (Google Play's Device and Network Abuse
 * policy): Google Play fetches and installs (ADR 0233).
 */
fun appUpdates(parts: UpdateParts): AppUpdates =
    PlayUpdates(PlayCoreStore(AppUpdateManagerFactory.create(parts.context), parts.withActivity), BuildConfig.VERSION_CODE, parts.changed, parts.log)

class PlayCoreStore(
    private val manager: AppUpdateManager,
    private val withActivity: (body: (Activity) -> CompletableFuture<Boolean>) -> CompletableFuture<Boolean>,
) : PlayStore {
    override fun state(): PlayState = stateOf(info())

    private fun info(): AppUpdateInfo = Tasks.await(manager.appUpdateInfo, ANSWER_SECONDS, TimeUnit.SECONDS)

    override fun start(): Boolean {
        // Google Play takes each answer about an update once, so the flow starts from a fresh one.
        val info = info()
        if (info.updateAvailability() != UpdateAvailability.UPDATE_AVAILABLE || !info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)) return false
        return withActivity { activity ->
            future(manager.startUpdateFlow(info, activity, AppUpdateOptions.defaultOptions(AppUpdateType.FLEXIBLE))).thenApply { it == Activity.RESULT_OK }
        }.get()
    }

    override fun complete() {
        manager.completeUpdate()
    }

    override fun listen(changed: (PlayState) -> Unit) {
        manager.registerListener(
            InstallStateUpdatedListener { state ->
                changed(PlayState(true, 0, installOf(state.installStatus()), state.bytesDownloaded(), state.totalBytesToDownload()))
            },
        )
    }

    private fun stateOf(info: AppUpdateInfo) = PlayState(
        available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE && info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
        versionCode = info.availableVersionCode(),
        install = installOf(info.installStatus()),
        received = info.bytesDownloaded(),
        total = info.totalBytesToDownload(),
    )

    private fun installOf(status: Int): PlayInstall = when (status) {
        InstallStatus.PENDING -> PlayInstall.PENDING
        InstallStatus.DOWNLOADING -> PlayInstall.DOWNLOADING
        InstallStatus.DOWNLOADED -> PlayInstall.DOWNLOADED
        InstallStatus.INSTALLING -> PlayInstall.INSTALLING
        InstallStatus.FAILED -> PlayInstall.FAILED
        InstallStatus.CANCELED -> PlayInstall.CANCELLED
        else -> PlayInstall.NONE
    }

    private fun <T> future(task: Task<T>): CompletableFuture<T> {
        val answered = CompletableFuture<T>()
        task.addOnCompleteListener { done ->
            if (done.isSuccessful) answered.complete(done.result) else answered.completeExceptionally(done.exception ?: IllegalStateException("Google Play did not answer."))
        }
        return answered
    }

    private companion object {
        const val ANSWER_SECONDS = 30L
    }
}
