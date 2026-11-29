package com.etherpk.app.auth

import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Device Passcode's key kept on the phone: sealed, back after a restart, gone when forgotten. */
class PasscodeStoreTest {
    private val dir = Files.createTempDirectory("passcode").toFile()
    private val file = File(dir, "passcode")
    private val logged = ArrayList<String>()

    // A stand-in for the Keystore: reversible here, not the plain key on disk all the same.
    private val sealer = object : Sealer {
        override fun seal(plain: ByteArray) = plain.reversedArray().map { (it.toInt() xor 0x5a).toByte() }.toByteArray()
        override fun open(sealed: ByteArray) = sealed.map { (it.toInt() xor 0x5a).toByte() }.toByteArray().reversedArray()
    }

    @After fun clean() { dir.deleteRecursively() }

    @Test fun keepsTheKeySealedAndGivesItBackAfterARestart() {
        val key = "a2V5LW9mLXRoZS1wYXNzY29kZQ"
        PasscodeStore(file, sealer) { message, _ -> logged.add(message) }.remember(key)
        assertFalse(String(file.readBytes()).contains(key))
        val restarted = PasscodeStore(file, sealer) { message, _ -> logged.add(message) }
        assertEquals(key, restarted.recall())
        restarted.forget()
        assertNull(restarted.recall())
        assertTrue(logged.isEmpty())
    }

    @Test fun aFileTheKeystoreCannotOpenIsNothingKeptAndIsLogged() {
        file.writeBytes(byteArrayOf(1, 2, 3))
        val broken = object : Sealer {
            override fun seal(plain: ByteArray) = plain
            override fun open(sealed: ByteArray): ByteArray = throw IllegalStateException("key gone")
        }
        assertNull(PasscodeStore(file, broken) { message, _ -> logged.add(message) }.recall())
        assertEquals(listOf("The kept passcode could not be opened."), logged)
    }

    @Test fun refusesAnythingButAKey() {
        val store = PasscodeStore(file, sealer) { _, _ -> }
        for (wrong in listOf("", "not base64url!", "x".repeat(200))) {
            val thrown = runCatching { store.remember(wrong) }.exceptionOrNull()
            assertEquals(Failure.TYPE_MISMATCH, (thrown as BridgeFailure).failure)
        }
    }
}
