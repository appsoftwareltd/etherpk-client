package com.etherpk.app.web

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** The frame pages of directory extensions (ADR 0243), against the cases every shell is checked against. */
class ExtensionFramePagesTest {
    private val vectors = org.json.JSONObject(
        java.io.File(System.getProperty("etherpk.repository")!!, "packages/native-bridge/test-vectors/extension-frame-pages.json").readText(),
    )

    private fun pageOf(args: org.json.JSONObject): ExtensionFramePages.Page? {
        val fields = listOf("id", "key", "page", "policy")
        if (fields.any { !args.has(it) }) return null
        return ExtensionFramePages.checked(args.getString("id"), args.getString("key"), args.getString("page"), args.getString("policy"))
    }

    @Test fun keepsWhatEveryShellKeeps() {
        val cases = vectors.getJSONArray("put")
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            assertEquals(case.getString("note"), case.getBoolean("kept"), pageOf(case.getJSONObject("args")) != null)
        }
    }

    @Test fun readsTheReleaseFromAPathAsEveryShellDoes() {
        val cases = vectors.getJSONArray("paths")
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            val path = case.getString("path")
            val release = ExtensionFramePages.releaseOf(path)
            if (case.isNull("release")) {
                assertNull(path, release)
            } else {
                val expected = case.getJSONObject("release")
                assertEquals(path, expected.getString("id") to expected.getString("key"), release)
            }
        }
    }

    private fun kept(): ExtensionFramePages.Page {
        val cases = vectors.getJSONArray("put")
        for (at in 0 until cases.length()) {
            val case = cases.getJSONObject(at)
            if (case.getBoolean("kept")) return pageOf(case.getJSONObject("args"))!!
        }
        throw AssertionError("No case keeps a page.")
    }

    @Test fun theHostAnswersAKeptPageWithItsPolicyAndTheBuildComesFirst() {
        val files = mapOf(
            "index.html" to "<p>shell</p>", "csp.txt" to "default-src 'self'",
            "__etherpk-extension/graph-view/1.18.0/frame.html" to "<p>built in</p>",
            "__etherpk-extension/graph-view/1.18.0/frame.html.csp.txt" to "sandbox allow-scripts; default-src 'none'; frame-ancestors 'self'",
        )
        val build = InstalledBuild { files[it]?.byteInputStream() }
        val pages = ExtensionFramePages()
        val page = kept()
        val path = "/__etherpk-extension/${page.id}/${page.key}/frame.html"
        assertEquals(404, build.serve("GET", path, false, pages).status)
        pages.put(page)
        val served = build.serve("GET", path, false, pages)
        assertEquals(200, served.status)
        assertEquals("text/html", served.mime)
        assertEquals(page.policy, served.headers["Content-Security-Policy"])
        assertEquals(page.page, served.body!!.readBytes().decodeToString())
        assertEquals(405, build.serve("POST", path, false, pages).status)
        pages.remove(page.id, page.key)
        assertEquals(404, build.serve("GET", path, false, pages).status)

        pages.put(ExtensionFramePages.Page("graph-view", "1.18.0", "<!doctype html><title>Put</title>", page.policy))
        val builtIn = build.serve("GET", "/__etherpk-extension/graph-view/1.18.0/frame.html", false, pages)
        assertEquals("<p>built in</p>", builtIn.body!!.readBytes().decodeToString())
        assertNotNull(builtIn.headers["Content-Security-Policy"])
    }
}
