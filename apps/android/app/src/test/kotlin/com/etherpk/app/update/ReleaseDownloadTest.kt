package com.etherpk.app.update

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseDownloadTest {
    private val dir = Files.createTempDirectory("etherpk-download").toFile()
    private val bytes = "an apk of no consequence".toByteArray()

    @After fun clear() { dir.deleteRecursively() }

    private fun releaseOf(content: ByteArray, size: Long = content.size.toLong()) =
        Release("1.1.0", "1.0.0", "https://downloads.example/1.1.0", "https://downloads.example/1.1.0/EtherPK-android.apk", size, ReleaseDownload.sha512(ByteArrayInputStream(content)))

    private class Serve(var body: ByteArray, var status: Int = 200, var finalUrl: String = "https://objects.example/apk") : Fetch {
        var asked = 0
        override fun open(url: String): Fetched {
            asked++
            return Fetched(status, finalUrl, ByteArrayInputStream(body)) {}
        }
    }

    @Test fun theNamedFileIsKeptAndProgressHeard() {
        val heard = ArrayList<Long>()
        val file = ReleaseDownload(dir, Serve(bytes)).get(releaseOf(bytes)) { heard.add(it) }
        assertArrayEquals(bytes, file.readBytes())
        assertEquals(bytes.size.toLong(), heard.last())
        assertFalse("The name is the checksum, not the server's", file.name.contains("EtherPK"))
    }

    @Test fun aFileFetchedBeforeIsNotFetchedAgain() {
        val serve = Serve(bytes)
        val download = ReleaseDownload(dir, serve)
        download.get(releaseOf(bytes)) {}
        download.get(releaseOf(bytes)) {}
        assertEquals(1, serve.asked)
    }

    @Test fun anythingButTheNamedBytesIsRefusedAndLeftNowhere() {
        val release = releaseOf(bytes)
        for (serve in listOf(
            Serve("another apk of the same length!!".toByteArray().copyOf(bytes.size)),
            Serve(bytes + byteArrayOf(1)),
            Serve(bytes.copyOf(bytes.size - 1)),
            Serve(bytes, status = 404),
            Serve(bytes, finalUrl = "http://objects.example/apk"),
        )) {
            assertThrows(IOException::class.java) { ReleaseDownload(dir, serve).get(release) {} }
            assertEquals(emptyList<String>(), dir.list()!!.toList())
        }
    }

    @Test fun anOlderDownloadIsClearedForANewerOne() {
        val download = ReleaseDownload(dir, Serve(bytes))
        val first = download.get(releaseOf(bytes)) {}
        val newer = "a newer apk".toByteArray()
        val second = ReleaseDownload(dir, Serve(newer)).get(releaseOf(newer)) {}
        assertFalse(first.exists())
        assertTrue(second.exists())
    }

    /** Property: a download is kept exactly when its bytes are the release's, however they differ. */
    @Test fun onlyTheNamedBytesAreEverKept() {
        val random = kotlin.random.Random(20261211)
        repeat(System.getenv("ANDROID_FUZZ_RUNS")?.toInt() ?: 300) { run ->
            val named = random.nextBytes(random.nextInt(0, 300))
            val served = when (random.nextInt(4)) {
                0 -> named
                1 -> named.copyOf().also { if (it.isNotEmpty()) it[random.nextInt(it.size)] = (it[random.nextInt(it.size)] + 1).toByte() }
                2 -> named + random.nextBytes(random.nextInt(1, 10))
                else -> named.copyOf(maxOf(0, named.size - random.nextInt(1, 10)))
            }
            val place = File(dir, "run-$run")
            val kept = try {
                ReleaseDownload(place, Serve(served)).get(releaseOf(named)) {}.readBytes()
            } catch (_: IOException) {
                null
            }
            if (served.contentEquals(named)) assertArrayEquals(named, kept) else assertEquals(null, kept)
            if (kept == null) assertEquals(emptyList<String>(), place.list()!!.toList())
        }
    }
}
