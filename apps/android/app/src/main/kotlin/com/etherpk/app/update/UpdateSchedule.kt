package com.etherpk.app.update

import com.etherpk.app.folders.replaceFile
import java.io.File

/**
 * When the app looks for an update by itself: each time it comes to the front, once [everyMs] has
 * passed since the last look that was answered, as the desktop app looks every six hours. A look that
 * failed (no connection) is not counted, so the next time the app comes to the front looks again.
 *
 * The time is kept in [file], so a phone that ends the app in the background does not look at every start.
 */
class UpdateSchedule(
    private val file: File,
    private val everyMs: Long = SIX_HOURS_MS,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** Whether to look now. A time ahead of now (the clock was moved back) counts as never. */
    fun due(): Boolean = isDue(lastAnswered(), now(), everyMs)

    fun answered() {
        file.parentFile?.mkdirs()
        replaceFile(file, now().toString().toByteArray())
    }

    private fun lastAnswered(): Long? = if (file.exists()) file.readText().trim().toLongOrNull() else null

    companion object {
        const val SIX_HOURS_MS = 6 * 60 * 60 * 1000L

        fun isDue(last: Long?, now: Long, everyMs: Long): Boolean = last == null || last > now || now - last >= everyMs
    }
}
