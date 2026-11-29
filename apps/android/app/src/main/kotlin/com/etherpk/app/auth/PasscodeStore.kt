package com.etherpk.app.auth

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.etherpk.app.bridge.BridgeFailure
import com.etherpk.app.bridge.Failure
import com.etherpk.app.folders.replaceFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Seals bytes under a key kept somewhere else, and opens them again. */
interface Sealer {
    fun seal(plain: ByteArray): ByteArray
    fun open(sealed: ByteArray): ByteArray
}

/**
 * Where the app keeps the Device Passcode's key when the person asks it to remember the passcode
 * (`passcode.*`, ADR 0129 as amended): one private file, sealed by a key that never leaves the
 * Android Keystore. A copy of the file opens nothing on another phone. Only a key is kept, never the
 * passcode: the page stretches the passcode and hands over the result.
 */
class PasscodeStore(private val file: File, private val sealer: Sealer, private val log: (String, Throwable) -> Unit) {
    fun recall(): String? {
        if (!file.exists()) return null
        return try {
            String(sealer.open(file.readBytes()), Charsets.UTF_8).takeIf(KEY_SHAPE::matches)
        } catch (error: Exception) {
            // The Keystore key is gone (a restore, a reset of the lock screen). The page asks for the passcode.
            log("The kept passcode could not be opened.", error)
            null
        }
    }

    fun remember(key: String) {
        if (!KEY_SHAPE.matches(key)) throw BridgeFailure(Failure.TYPE_MISMATCH, "That is not a passcode key.")
        replaceFile(file, sealer.seal(key.toByteArray(Charsets.UTF_8)))
    }

    fun forget() { file.delete() }

    private companion object {
        /** A 32-byte key as base64url is 43 characters. Anything else is not one the page made. */
        val KEY_SHAPE = Regex("^[A-Za-z0-9_-]{16,128}$")
    }
}

/** AES-GCM under a key made in, and never leaving, the Android Keystore. */
class KeystoreSealer(private val alias: String) : Sealer {
    private fun key(): SecretKey {
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        (store.getKey(alias, null) as SecretKey?)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    override fun seal(plain: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        check(cipher.iv.size == IV_BYTES)
        return cipher.iv + cipher.doFinal(plain)
    }

    override fun open(sealed: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
        return cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
    }

    private companion object {
        const val PROVIDER = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
        const val TAG_BITS = 128
        const val IV_BYTES = 12
    }
}
