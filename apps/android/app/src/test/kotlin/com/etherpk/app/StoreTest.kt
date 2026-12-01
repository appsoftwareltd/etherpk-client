package com.etherpk.app

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The store a build is for, as the page reads it from ShellInfo.store. */
class StoreTest {
    @Test fun thePlayBuildNamesGooglePlayAndTheDirectBuildNoStore() {
        assertEquals(if (BuildConfig.FLAVOR == "play") "google-play" else null, shellStore())
    }

    @Test fun theStoreIsOneTheInterfaceNames() {
        val text = File(File(System.getProperty("etherpk.repository")!!), "packages/native-bridge/src/index.ts").readText()
        assertTrue(text.contains("export type AppStore = 'google-play'\n"))
    }
}
