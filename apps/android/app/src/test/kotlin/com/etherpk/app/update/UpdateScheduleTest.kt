package com.etherpk.app.update

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateScheduleTest {
    private val dir = Files.createTempDirectory("etherpk-schedule").toFile()
    private var now = 1_000_000_000L

    @After fun clear() { dir.deleteRecursively() }

    private fun schedule() = UpdateSchedule(File(dir, "update-checked"), everyMs = 100, now = { now })

    @Test fun theFirstLookIsDueAndTheNextAfterTheInterval() {
        assertTrue(schedule().due())
        schedule().answered()
        assertFalse(schedule().due())
        now += 99
        assertFalse(schedule().due())
        now += 1
        assertTrue(schedule().due())
    }

    @Test fun aClockMovedBackDoesNotStopTheLooks() {
        schedule().answered()
        now -= 1
        assertTrue(schedule().due())
    }

    @Test fun anUnreadableRecordCountsAsNone() {
        File(dir, "update-checked").writeText("not a time")
        assertTrue(schedule().due())
    }

    /** Property: a look is due exactly when none was answered, the clock went back, or the interval has passed. */
    @Test fun dueIsExactlyTheRule() {
        val random = kotlin.random.Random(20261211)
        repeat(System.getenv("ANDROID_FUZZ_RUNS")?.toInt() ?: 300) {
            val every = random.nextLong(1, 1_000_000)
            val at = random.nextLong(0, Long.MAX_VALUE / 4)
            // Often near the edge, where an off-by-one would show.
            val gap = if (random.nextBoolean()) every + random.nextLong(-2, 3) else random.nextLong(-every, 3 * every)
            val due = UpdateSchedule.isDue(at, at + gap, every)
            assertEquals("$at $gap $every", gap < 0 || gap >= every, due)
            assertTrue(UpdateSchedule.isDue(null, at, every))
        }
    }
}
