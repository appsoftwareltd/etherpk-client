package com.etherpk.app.files

import com.etherpk.app.bridge.Arguments
import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure
import java.io.ByteArrayInputStream
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

/** The calls about one file the person opened, as the contract suite says them (ADR 0234). */
class OpenedFilesTest {
    private val parent = Files.createTempDirectory("etherpk-opened").toFile()
    private val opened = OpenedFiles()

    @After fun clear() { parent.deleteRecursively() }

    private fun call(method: String, args: Map<String, Any?>) = opened.handlers.getValue(method)(Arguments(args))

    private fun added(): String {
        val shared = SharedFiles(java.io.File(parent, "shares")).receive(listOf(Offered("notes.md", "text/markdown") { ByteArrayInputStream("- water the beans".toByteArray()) }))
        @Suppress("UNCHECKED_CAST")
        return opened.add(shared.files.single())["id"] as String
    }

    @Test fun statSaysWhatReadSaysWithoutTheBytes() {
        val id = added()
        @Suppress("UNCHECKED_CAST")
        val stat = call("files.stat", mapOf("file" to id)) as Map<String, Any?>
        assertEquals("notes.md", stat["name"])
        assertEquals("- water the beans".length.toLong(), stat["size"])
        assertEquals(id, stat["id"])
    }

    @Test fun namesNoFolderAboveAFileAndNoPlaceInAFolder() {
        val id = added()
        assertNull(call("files.folder", mapOf("file" to id)))
        assertEquals(mapOf("path" to null), call("files.relation", mapOf("file" to id, "folder" to "any")))
        assertEquals(null, call("files.reach", mapOf("file" to id)))
        // A shared file is the app's own copy: a folder dialog has nowhere of the person's to start.
        assertNull(opened.locationOf(id))
    }

    @Test fun refusesAFileItWasNotGiven() {
        for (method in listOf("files.stat", "files.folder")) {
            val failure = assertThrows(BridgeFailure::class.java) { call(method, mapOf("file" to "made-up")) }
            assertEquals(Failure.NOT_ALLOWED, failure.failure)
        }
        assertEquals(Failure.NOT_ALLOWED, assertThrows(BridgeFailure::class.java) { opened.locationOf("made-up") }.failure)
    }
}
