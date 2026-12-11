package com.etherpk.app.update

/** What Google Play says about this app's updates, in the words of its In-App Updates library. */
data class PlayState(
    /** Google Play has a newer version, and lets this app ask for it in the app. */
    val available: Boolean,
    /** The newer version's version code, or 0 with none. */
    val versionCode: Int,
    val install: PlayInstall,
    val received: Long = 0,
    val total: Long = 0,
)

/** Where an update Google Play fetches for this app stands. */
enum class PlayInstall { NONE, PENDING, DOWNLOADING, DOWNLOADED, INSTALLING, FAILED, CANCELLED }

/** Google Play's In-App Updates, behind the calls the app makes (PlayCoreStore in the `play` source set). */
interface PlayStore {
    /** Ask Google Play. It waits for an answer, so it runs away from the main thread. */
    fun state(): PlayState

    /**
     * Show Google Play's own question about the update over the app, and if the person agrees, fetch
     * it in the background. True when they agreed. It waits for the answer.
     */
    fun start(): Boolean

    /** Install what was fetched. Google Play ends the app, installs, and opens it again. */
    fun complete()

    /** Hear about a fetch as it goes, until the app ends. */
    fun listen(changed: (PlayState) -> Unit)
}

/**
 * The build for Google Play: Google Play updates the app, by itself on most phones. This asks Google
 * Play whether a newer version is out, so the app can say so and offer to fetch it as the downloaded
 * build does (ADR 0233). The app never fetches or installs anything itself: Google Play does both.
 */
class PlayUpdates(
    private val store: PlayStore,
    private val currentCode: Int,
    private val changed: (Map<String, Any?>) -> Unit,
    private val log: (String, Throwable) -> Unit = { _, _ -> },
) : AppUpdates {
    private val turn = Any()
    @Volatile private var status: Map<String, Any?> = mapOf("state" to "idle")
    @Volatile private var listening = false
    /** The version code Google Play last offered. Its reports of a fetch under way do not name one. */
    @Volatile private var offered = 0

    override fun status(): Map<String, Any?> = status

    private fun set(next: Map<String, Any?>): Map<String, Any?> {
        status = next
        changed(next)
        return next
    }

    override fun check(): Map<String, Any?> = synchronized(turn) {
        val before = status
        // A fetch under way, or one waiting to install, says so itself. The check would only repeat it.
        if (before["state"] == "downloading" || before["state"] == "ready") return before
        set(mapOf("state" to "checking"))
        try {
            set(statusOf(store.state()) ?: mapOf("state" to "idle"))
        } catch (error: Exception) {
            log("Google Play did not say whether there is an update.", error)
            set(if (before["state"] == "available") before else mapOf("state" to "failed", "message" to CHECK_FAILED))
        }
    }

    /** What the page is told for [state], or null where there is nothing to tell. */
    private fun statusOf(reported: PlayState): Map<String, Any?>? {
        val state = if (reported.versionCode > 0) reported.also { offered = it.versionCode } else reported.copy(versionCode = offered)
        if (state.versionCode <= 0) return null
        val version = VersionCode.name(state.versionCode)
        return when {
            state.install == PlayInstall.DOWNLOADED -> mapOf("state" to "ready", "version" to version)
            state.install == PlayInstall.PENDING || state.install == PlayInstall.DOWNLOADING ->
                mapOf("state" to "downloading", "version" to version, "received" to state.received, "total" to state.total)
            state.available && state.versionCode > currentCode -> mapOf(
                "state" to "available",
                "version" to version,
                "install" to true,
                // Google Play has no minimum version this app reads. Nothing it offers is called important.
                "required" to false,
                "page" to PLAY_PAGE,
            )
            else -> null
        }
    }

    override fun install() {
        when (status["state"]) {
            "available" -> {
                follow()
                // The person may say no to Google Play's question, and the update stays on offer.
                if (!store.start()) return
                if (status["state"] == "available") set(mapOf("state" to "downloading", "version" to status["version"], "received" to 0L, "total" to 0L))
            }
            "ready" -> store.complete()
            else -> throw com.etherpk.app.bridge.BridgeFailure(com.etherpk.app.bridge.Failure.BUSY, "There is no update to install.")
        }
    }

    /** Hear the fetch as Google Play makes it. Once is enough: the listener lasts as long as the app. */
    private fun follow() {
        if (listening) return
        listening = true
        store.listen { state ->
            when (state.install) {
                PlayInstall.FAILED -> set(mapOf("state" to "failed", "message" to DOWNLOAD_FAILED))
                // The person stopped the fetch in Google Play's notification. Look again.
                PlayInstall.CANCELLED -> set(statusOf(state.copy(install = PlayInstall.NONE, available = true)) ?: mapOf("state" to "idle"))
                else -> statusOf(state)?.let(::set)
            }
        }
    }

    /** A fetch finished while the app was away shows as ready when it comes back. */
    override fun resumed() {
        if (status["state"] == "downloading" || status["state"] == "ready") return
        try {
            val state = store.state()
            if (state.install == PlayInstall.DOWNLOADED) statusOf(state)?.let(::set)
        } catch (error: Exception) {
            log("Google Play did not say whether an update was fetched.", error)
        }
    }

    companion object {
        const val PLAY_PAGE = "https://play.google.com/store/apps/details?id=com.etherpk.app"
    }
}

/** The version code a release has (app/build.gradle.kts): 1.2.3 is 1002003. */
object VersionCode {
    fun of(version: String): Int {
        val (major, minor, patch) = version.substringBefore('-').split('.').map(String::toInt)
        require(minor < 1000 && patch < 1000) { "Version $version does not fit a version code." }
        return major * 1_000_000 + minor * 1000 + patch
    }

    /** The version a version code was made from. */
    fun name(code: Int): String = "${code / 1_000_000}.${code / 1000 % 1000}.${code % 1000}"
}
