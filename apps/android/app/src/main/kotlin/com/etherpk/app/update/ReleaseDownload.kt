package com.etherpk.app.update

import java.io.Closeable
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** An answer to a GET: its status, the address it came from after redirects, and its body. */
class Fetched(val status: Int, val finalUrl: String, val body: InputStream, private val close: () -> Unit) : Closeable {
    override fun close() = close.invoke()
}

/** Asks for a file. Redirects are followed, as a release's address on GitHub is one. */
fun interface Fetch {
    fun open(url: String): Fetched
}

/** [Fetch] over HttpURLConnection, which follows a redirect only to the same scheme: https stays https. */
class UrlConnectionFetch(private val stalledAfterMs: Int = STALLED_AFTER_MS) : Fetch {
    override fun open(url: String): Fetched {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = true
        connection.useCaches = false
        // No bytes for this long ends the download. It can be started again.
        connection.connectTimeout = stalledAfterMs
        connection.readTimeout = stalledAfterMs
        val status = connection.responseCode
        val body = if (status < 400) connection.inputStream else connection.errorStream ?: java.io.ByteArrayInputStream(ByteArray(0))
        return Fetched(status, connection.url.toString(), body) { connection.disconnect() }
    }

    private companion object {
        const val STALLED_AFTER_MS = 60_000
    }
}

/**
 * Fetching a release to the app's own folder, and proving it is the file the signed feed named: the
 * size and the SHA-512 must both match ([Release]). The file is named by its checksum, so nothing the
 * server chose is in the name, and a file fetched before and still whole is not fetched again.
 */
class ReleaseDownload(private val dir: File, private val fetch: Fetch) {
    /** The checked file. [progress] hears the bytes received so far. */
    fun get(release: Release, progress: (Long) -> Unit): File {
        dir.mkdirs()
        val name = "${release.sha512.take(32)}.apk"
        // One update at a time is kept: an older download is of no use once a newer one is named.
        dir.listFiles()?.filter { it.name != name }?.forEach(File::deleteRecursively)
        val file = File(dir, name)
        if (isRelease(file, release)) return file
        try {
            fetchInto(file, release, progress)
            if (!isRelease(file, release)) throw IOException("The download is not the file the feed names.")
            return file
        } catch (error: Exception) {
            file.delete()
            throw error
        }
    }

    private fun fetchInto(file: File, release: Release, progress: (Long) -> Unit) {
        fetch.open(release.url).use { answer ->
            if (answer.status != 200) throw IOException("The download was answered with ${answer.status}.")
            if (!answer.finalUrl.startsWith("https://")) throw IOException("The download was sent somewhere other than https.")
            FileOutputStream(file).use { out ->
                val buffer = ByteArray(64 * 1024)
                var received = 0L
                while (true) {
                    val count = answer.body.read(buffer)
                    if (count < 0) break
                    received += count
                    if (received > release.size) throw IOException("The download is longer than the feed says.")
                    out.write(buffer, 0, count)
                    progress(received)
                }
                out.fd.sync()
            }
        }
    }

    companion object {
        fun isRelease(file: File, release: Release): Boolean =
            file.isFile && file.length() == release.size && FileInputStream(file).use(::sha512) == release.sha512

        /** The SHA-512 of everything [stream] gives, as lower-case hex. */
        fun sha512(stream: InputStream): String {
            val digest = MessageDigest.getInstance("SHA-512")
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
