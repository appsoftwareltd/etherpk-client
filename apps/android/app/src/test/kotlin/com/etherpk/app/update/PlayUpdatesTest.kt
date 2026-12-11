package com.etherpk.app.update

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The build for Google Play asking Google Play, through a stand-in for its In-App Updates library. */
class PlayUpdatesTest {
    private class FakeStore(var state: PlayState = PlayState(false, 0, PlayInstall.NONE)) : PlayStore {
        var agrees = true
        var started = 0
        var completed = 0
        var failing = false
        var listener: ((PlayState) -> Unit)? = null
        override fun state(): PlayState = if (failing) throw IOException("Google Play did not answer") else state
        override fun start(): Boolean { started++; return agrees }
        override fun complete() { completed++ }
        override fun listen(changed: (PlayState) -> Unit) { listener = changed }
    }

    private val current = VersionCode.of("1.15.0")
    private val told = ArrayList<Map<String, Any?>>()
    private fun updates(store: PlayStore) = PlayUpdates(store, current, { told.add(it) })

    @Test fun aNewerVersionOnGooglePlayIsOffered() {
        val updates = updates(FakeStore(PlayState(true, VersionCode.of("1.16.2"), PlayInstall.NONE)))
        assertEquals(
            mapOf("state" to "available", "version" to "1.16.2", "install" to true, "required" to false, "page" to PlayUpdates.PLAY_PAGE),
            updates.check(),
        )
        assertEquals(listOf("checking", "available"), told.map { it["state"] })
    }

    @Test fun nothingNewerIsNothingToSay() {
        assertEquals("idle", updates(FakeStore()).check()["state"])
        assertEquals("idle", updates(FakeStore(PlayState(true, current, PlayInstall.NONE))).check()["state"])
    }

    @Test fun aFailureSaysSoAndAnOfferOutlastsIt() {
        val store = FakeStore(PlayState(true, VersionCode.of("1.16.0"), PlayInstall.NONE)).apply { failing = true }
        val updates = updates(store)
        assertEquals(mapOf("state" to "failed", "message" to CHECK_FAILED), updates.check())
        store.failing = false
        assertEquals("available", updates.check()["state"])
        store.failing = true
        assertEquals("available", updates.check()["state"])
    }

    @Test fun updateAsksGooglePlayThenFollowsTheFetchToReady() {
        val store = FakeStore(PlayState(true, VersionCode.of("1.16.0"), PlayInstall.NONE))
        val updates = updates(store)
        updates.check()
        updates.install()
        assertEquals(1, store.started)
        assertEquals("downloading", updates.status()["state"])
        store.listener!!(PlayState(true, 0, PlayInstall.DOWNLOADING, 10, 100))
        assertEquals(mapOf("state" to "downloading", "version" to "1.16.0", "received" to 10L, "total" to 100L), updates.status())
        store.listener!!(PlayState(true, 0, PlayInstall.DOWNLOADED, 100, 100))
        assertEquals(mapOf("state" to "ready", "version" to "1.16.0"), updates.status())
        // A check while it waits leaves it waiting.
        assertEquals("ready", updates.check()["state"])
        updates.install()
        assertEquals(1, store.completed)
    }

    @Test fun sayingNoToGooglePlayLeavesTheOffer() {
        val store = FakeStore(PlayState(true, VersionCode.of("1.16.0"), PlayInstall.NONE)).apply { agrees = false }
        val updates = updates(store)
        updates.check()
        updates.install()
        assertEquals("available", updates.status()["state"])
    }

    @Test fun aFailedOrStoppedFetchIsSaid() {
        val store = FakeStore(PlayState(true, VersionCode.of("1.16.0"), PlayInstall.NONE))
        val updates = updates(store)
        updates.check()
        updates.install()
        store.listener!!(PlayState(true, 0, PlayInstall.FAILED))
        assertEquals(mapOf("state" to "failed", "message" to DOWNLOAD_FAILED), updates.status())
        store.listener!!(PlayState(true, 0, PlayInstall.CANCELLED))
        assertEquals("available", updates.status()["state"])
        assertEquals("1.16.0", updates.status()["version"])
    }

    @Test fun aFetchThatFinishedWhileAwayIsReadyOnReturn() {
        val store = FakeStore(PlayState(true, VersionCode.of("1.16.0"), PlayInstall.NONE))
        val updates = updates(store)
        updates.check()
        store.state = PlayState(true, VersionCode.of("1.16.0"), PlayInstall.DOWNLOADED)
        updates.resumed()
        assertEquals(mapOf("state" to "ready", "version" to "1.16.0"), updates.status())
        // And after the app was ended and opened again, the check finds it waiting.
        assertEquals("ready", updates(store).check()["state"])
    }

    @Test fun theVersionCodeOfAReleaseNamesItsVersion() {
        assertEquals(1002003, VersionCode.of("1.2.3"))
        assertEquals("1.2.3", VersionCode.name(1002003))
        assertEquals(VersionCode.of("1.15.0"), VersionCode.of("1.15.0-rc.1"))
    }

    /** Property: a version code names its version, and orders as the versions do. */
    @Test fun versionCodesRoundTripAndKeepTheOrder() {
        val random = kotlin.random.Random(20261211)
        fun version() = "${random.nextInt(0, 2000)}.${random.nextInt(0, 1000)}.${random.nextInt(0, 1000)}"
        repeat(System.getenv("ANDROID_FUZZ_RUNS")?.toInt() ?: 300) {
            val (a, b) = version() to version()
            assertEquals(a, VersionCode.name(VersionCode.of(a)))
            val order = UpdateFeed.compare(a, b).coerceIn(-1, 1)
            assertEquals("$a $b", order, VersionCode.of(a).compareTo(VersionCode.of(b)).coerceIn(-1, 1))
            assertTrue(VersionCode.of(a) >= 0)
        }
    }
}
