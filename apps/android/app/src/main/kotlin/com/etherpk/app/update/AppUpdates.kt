package com.etherpk.app.update

/** What a person reads when the check fails. The log has the reason. */
const val CHECK_FAILED = "Could not check for an update. Check your connection and try again."
const val DOWNLOAD_FAILED = "The update could not be downloaded. Check your connection and try again."
const val INSTALL_FAILED = "The update could not be installed. Try again, or download it from the EtherPK website."

/**
 * Keeping the app current, as the page sees it through `updates.*` (UpdateStatus in
 * packages/native-bridge). The build downloaded from the release page reads the signed feed
 * ([Updates]); the build for Google Play asks Google Play ([PlayUpdates]). Each build makes its own in
 * its source set's `appUpdates`.
 */
interface AppUpdates {
    /** The status as the page reads it: `state`, and what goes with that state. */
    fun status(): Map<String, Any?>

    /** Look for a newer version. It waits for the network, so it runs away from the main thread. */
    fun check(): Map<String, Any?>

    /**
     * From `available`: fetch it. From `ready`: hand it to the system, which asks the person where it
     * must and then replaces the app. Runs away from the main thread.
     */
    fun install()

    /** The app came to the front, as after the person answered one of Android's own screens. */
    fun resumed() {}

    /** Android's installer said how a [install] ended ([ApkInstaller]). */
    fun installEnded(outcome: InstallOutcome) {}
}

/** How Android's installer ended an install the app asked for. */
sealed interface InstallOutcome {
    /** The person closed the question, so the update waits as it was. */
    data object Cancelled : InstallOutcome

    /** It failed. [reason] is the installer's own words, for the log. */
    data class Failed(val reason: String) : InstallOutcome
}

/** A status that answers the question, which a failed check does not. */
fun answered(status: Map<String, Any?>): Boolean = status["state"] != "failed" && status["state"] != "off"
