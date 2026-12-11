package com.etherpk.app.update

import com.etherpk.app.auth.Http
import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure
import com.etherpk.app.folders.replaceFile
import java.io.File

/** Hands a checked APK to Android's installer. The build downloaded from the release page has one. */
interface ApkInstaller {
    /** Whether Android lets this app install apps. False until the person allows it in Android's settings. */
    fun allowed(): Boolean

    /** Open Android's setting where the person allows this app to install apps. */
    fun askToAllow()

    /**
     * Hand [file] to Android's installer, checking on the way in that its bytes are [release]'s. Android
     * asks the person where it must, then replaces the app, which ends this process. Any other ending
     * comes to [AppUpdates.installEnded].
     */
    fun install(file: File, release: Release)
}

/**
 * Whether a newer EtherPK is out, from the signed feed, and with an [installer], fetching it and
 * installing it when the person asks. Without one, the person downloads it from the release's page.
 * Off when the build has no feed address or no key to trust.
 */
class Updates(
    private val feedUrl: String,
    private val keys: List<UpdateKey>,
    private val current: String,
    private val sequenceFile: File,
    private val http: Http,
    private val changed: (Map<String, Any?>) -> Unit,
    private val log: (String, Throwable) -> Unit = { _, _ -> },
    private val now: () -> Long = System::currentTimeMillis,
    /** Fetches the release and checks it, reporting the bytes received ([ReleaseDownload.get]). */
    private val download: ((Release, (Long) -> Unit) -> File)? = null,
    private val installer: ApkInstaller? = null,
) : AppUpdates {
    private val on = feedUrl.isNotEmpty() && keys.isNotEmpty()
    private val installs = installer != null && download != null
    private val turn = Any()
    @Volatile private var status: Map<String, Any?> = mapOf("state" to if (on) "idle" else "off")
    @Volatile private var release: Release? = null
    @Volatile private var fetched: File? = null
    /** Android's setting for installing apps was opened, and the install goes on once it is allowed. */
    @Volatile private var waitingForPermission = false

    override fun status(): Map<String, Any?> = status

    private fun set(next: Map<String, Any?>): Map<String, Any?> {
        status = next
        changed(next)
        return next
    }

    /**
     * One check, download or install at a time. A second asker waits, and acts only if the first left
     * the status as it found it (or, for a check, failed), so a second press of Update never also
     * installs what the first one fetched.
     */
    private fun alone(retry: Boolean, body: () -> Map<String, Any?>): Map<String, Any?> {
        val asked = status
        return synchronized(turn) {
            if (status !== asked && !(retry && status["state"] == "failed")) status else body()
        }
    }

    override fun check(): Map<String, Any?> {
        if (!on) return status
        // Something fetched and waiting stays so. The next start checks again.
        if (status["state"] == "ready") return status
        return alone(retry = true, ::look)
    }

    private fun look(): Map<String, Any?> {
        val before = status
        set(mapOf("state" to "checking"))
        return try {
            val newer = newer()
            release = newer
            set(newer?.let(::available) ?: mapOf("state" to "idle"))
        } catch (error: Exception) {
            log("The update feed was not taken.", error)
            // An update already on offer stays on offer when a later look fails.
            set(if (before["state"] == "available") before else mapOf("state" to "failed", "message" to CHECK_FAILED))
        }
    }

    private fun available(release: Release): Map<String, Any?> = mapOf(
        "state" to "available",
        "version" to release.version,
        "install" to installs,
        "required" to (UpdateFeed.compare(current, release.minimumVersion) < 0),
        "page" to release.page,
    )

    private fun newer(): Release? {
        val answer = http.ask(feedUrl, mapOf("Cache-Control" to "no-cache"), null, BUDGET_MS)
        if (answer.status != 200) throw IllegalStateException("The feed was answered with ${answer.status}.")
        val highest = highestSequence()
        val payload = UpdateFeed.read(answer.body, keys, highest, now())
        if (payload.sequence > highest) replaceFile(sequenceFile, payload.sequence.toString().toByteArray())
        val release = payload.channels["stable"]?.get("android") ?: return null
        return release.takeIf { UpdateFeed.compare(it.version, current) > 0 }
    }

    private fun highestSequence(): Long = if (sequenceFile.exists()) sequenceFile.readText().toLongOrNull() ?: 0 else 0

    /** From `available`: fetch and check the file. From `ready`: hand it to Android's installer. */
    override fun install() {
        if (!installs) throw BridgeFailure(Failure.NOT_SUPPORTED, "The person downloads this one.")
        when (status["state"]) {
            "available" -> alone(retry = false, ::fetch)
            "ready" -> alone(retry = false, ::hand)
            // A second press while the first fetches waits for it, and does no more.
            "downloading" -> synchronized(turn) { status }
            else -> throw BridgeFailure(Failure.BUSY, "There is no update to install.")
        }
    }

    private fun fetch(): Map<String, Any?> {
        val release = this.release ?: return status
        var told = 0L
        fun downloading(received: Long) = mapOf("state" to "downloading", "version" to release.version, "received" to received, "total" to release.size)
        set(downloading(0))
        return try {
            fetched = download!!(release) { received ->
                // Four times a second is as often as anyone can read.
                if (now() - told >= 250) {
                    told = now()
                    set(downloading(received))
                }
            }
            set(mapOf("state" to "ready", "version" to release.version))
        } catch (error: Exception) {
            log("The update was not downloaded.", error)
            set(mapOf("state" to "failed", "message" to DOWNLOAD_FAILED))
        }
    }

    /** Give the fetched file to Android's installer, once Android lets this app install apps. */
    private fun hand(): Map<String, Any?> {
        val file = fetched
        val release = release
        if (file == null || release == null) return status
        if (!installer!!.allowed()) {
            waitingForPermission = true
            installer.askToAllow()
            return status
        }
        try {
            installer.install(file, release)
        } catch (error: Exception) {
            installEnded(InstallOutcome.Failed(error.message ?: error.javaClass.simpleName))
        }
        return status
    }

    /** Back from Android's setting: install if the person allowed it there, and otherwise wait for the next press. */
    override fun resumed() {
        val waited = waitingForPermission
        waitingForPermission = false
        if (waited && installer?.allowed() == true && status["state"] == "ready") alone(retry = false, ::hand)
    }

    override fun installEnded(outcome: InstallOutcome) {
        when (outcome) {
            // The file is still fetched and checked. Restart and update asks again.
            InstallOutcome.Cancelled -> set(status)
            is InstallOutcome.Failed -> {
                log("The update was not installed.", IllegalStateException(outcome.reason))
                fetched = null
                set(mapOf("state" to "failed", "message" to INSTALL_FAILED))
            }
        }
    }

    private companion object {
        const val BUDGET_MS = 30_000
    }
}
