package com.etherpk.app.update

import com.etherpk.app.auth.Http
import com.etherpk.app.auth.HttpAnswer
import com.etherpk.app.bridge.BridgeFailure
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.time.Instant
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** The downloaded build fetching an update and handing it to Android's installer (ADR 0233). */
class InstallUpdatesTest {
    private val vectors = JSONObject(File(System.getProperty("etherpk.repository"), "packages/native-bridge/test-vectors/update-feed.json").readText())
    private val keys = vectors.getJSONArray("keys").let { all -> List(all.length()) { all.getJSONObject(it) } }.map { UpdateKey(it.getString("id"), it.getString("publicKey")) }
    private val good = vectors.getJSONArray("cases").let { all -> List(all.length()) { all.getJSONObject(it) } }.first { it.getString("name") == "good" }.getString("feed")
    private val dir = Files.createTempDirectory("etherpk-install-updates").toFile()
    private val now = Instant.parse("2029-01-01T00:00:00.000Z").toEpochMilli()
    private val told = ArrayList<Map<String, Any?>>()

    @After fun clear() { dir.deleteRecursively() }

    private class FakeInstaller(var allowed: Boolean = true) : ApkInstaller {
        val handed = ArrayList<Pair<File, String>>()
        var asked = 0
        var failWith: Exception? = null
        override fun allowed() = allowed
        override fun askToAllow() { asked++ }
        override fun install(file: File, release: Release) {
            failWith?.let { throw it }
            handed.add(file to release.version)
        }
    }

    private val fetchedFile = File(dir, "fetched.apk").apply { writeText("apk") }

    private fun updates(
        installer: ApkInstaller? = FakeInstaller(),
        download: ((Release, (Long) -> Unit) -> File)? = { _, progress -> progress(3); fetchedFile },
    ) = Updates(
        "https://downloads.example/feed.json", keys, "1.0.5", File(dir, "sequence"),
        Http { _, _, _, _ -> HttpAnswer(200, good) }, { told.add(it) }, now = { now }, download = download, installer = installer,
    )

    @Test fun anUpdateIsFetchedThenHandedToTheInstallerOnTheSecondPress() {
        val installer = FakeInstaller()
        val updates = updates(installer)
        assertEquals(true, updates.check()["install"])
        updates.install()
        assertEquals(mapOf("state" to "ready", "version" to "1.1.0"), updates.status())
        assertEquals("Nothing is installed until the person asks again", 0, installer.handed.size)
        updates.install()
        assertEquals(listOf(fetchedFile to "1.1.0"), installer.handed)
    }

    @Test fun withoutAnInstallerThePersonDownloadsIt() {
        val updates = updates(installer = null)
        assertEquals(false, updates.check()["install"])
        assertThrows(BridgeFailure::class.java) { updates.install() }
    }

    @Test fun aFailedDownloadSaysSoAndCanBeTriedAgain() {
        var fail = true
        val updates = updates(download = { _, _ -> if (fail) throw IOException("offline") else fetchedFile })
        updates.check()
        updates.install()
        assertEquals(mapOf("state" to "failed", "message" to DOWNLOAD_FAILED), updates.status())
        fail = false
        assertEquals("available", updates.check()["state"])
        updates.install()
        assertEquals("ready", updates.status()["state"])
    }

    @Test fun androidsSettingIsOpenedFirstAndTheInstallGoesOnOnceAllowed() {
        val installer = FakeInstaller(allowed = false)
        val updates = updates(installer)
        updates.check()
        updates.install()
        updates.install()
        assertEquals(1, installer.asked)
        assertEquals(0, installer.handed.size)
        installer.allowed = true
        updates.resumed()
        assertEquals(1, installer.handed.size)
        // Coming back again installs nothing more.
        updates.resumed()
        assertEquals(1, installer.handed.size)
    }

    @Test fun refusingInAndroidsSettingLeavesTheUpdateWaiting() {
        val installer = FakeInstaller(allowed = false)
        val updates = updates(installer)
        updates.check()
        updates.install()
        updates.install()
        updates.resumed()
        installer.allowed = true
        // Allowed later, by some other way: only the next press installs.
        updates.resumed()
        assertEquals(0, installer.handed.size)
        assertEquals("ready", updates.status()["state"])
        updates.install()
        assertEquals(1, installer.handed.size)
    }

    @Test fun aCancelledInstallWaitsAndAFailedOneSaysSo() {
        val installer = FakeInstaller()
        val updates = updates(installer)
        updates.check()
        updates.install()
        updates.install()
        updates.installEnded(InstallOutcome.Cancelled)
        assertEquals("ready", updates.status()["state"])
        updates.installEnded(InstallOutcome.Failed("-1 INSTALL_FAILED_UPDATE_INCOMPATIBLE"))
        assertEquals(mapOf("state" to "failed", "message" to INSTALL_FAILED), updates.status())
        installer.failWith = IOException("gone")
        updates.check()
        updates.install()
        updates.install()
        assertEquals(mapOf("state" to "failed", "message" to INSTALL_FAILED), updates.status())
    }

    /** Two presses of Update at once fetch once, and the second never installs what the first fetched. */
    @Test fun twoPressesAtOnceFetchOnceAndInstallNothing() {
        val installer = FakeInstaller()
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        var downloads = 0
        val updates = updates(installer, download = { _, _ ->
            downloads++
            started.countDown()
            release.await(5, TimeUnit.SECONDS)
            fetchedFile
        })
        updates.check()
        val pool = Executors.newFixedThreadPool(2)
        val first = pool.submit { updates.install() }
        started.await(5, TimeUnit.SECONDS)
        val second = pool.submit { updates.install() }
        // The second press is waiting on the first.
        Thread.sleep(50)
        release.countDown()
        first.get(5, TimeUnit.SECONDS)
        second.get(5, TimeUnit.SECONDS)
        pool.shutdown()
        assertEquals(1, downloads)
        assertEquals(0, installer.handed.size)
        assertEquals("ready", updates.status()["state"])
    }

    @Test fun theProgressIsToldAsItGoes() {
        val updates = updates()
        updates.check()
        told.clear()
        updates.install()
        assertEquals(listOf("downloading", "downloading", "ready"), told.map { it["state"] })
        assertEquals(3L, told[1]["received"])
        assertEquals(1019L, told[1]["total"])
        assertNull(told.last()["received"])
        assertTrue(told.all { it["version"] == "1.1.0" })
    }
}
