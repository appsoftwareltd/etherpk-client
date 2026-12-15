package com.etherpk.app.web

import java.util.concurrent.ConcurrentHashMap

/**
 * The frame pages of the extensions the app installed from the Extension Directory (ADR 0243): what
 * packages/native-bridge/src/extension-frame-pages.ts says, in Kotlin, checked against the same cases
 * in packages/native-bridge/test-vectors/extension-frame-pages.json.
 *
 * The page writes each one with the app's own Frame Runtime and the policy its release's manifest gives,
 * and hands it over (`extensionFrames.put`) as the extension starts. The shell keeps it while it runs and
 * answers the page's address with it. It writes no policy and changes none, and refuses one that would let
 * a frame have an origin, leave the sandbox, or be framed by another site.
 */
class ExtensionFramePages {
    class Page(val id: String, val key: String, val page: String, val policy: String)

    private val pages = ConcurrentHashMap<String, Page>()

    fun put(page: Page) {
        pages["${page.id}/${page.key}"] = page
    }

    fun remove(id: String, key: String) {
        pages.remove("$id/$key")
    }

    /** The page a request's path (as it was sent) is for, or null. GET and HEAD only. */
    fun answerFor(method: String, path: String): Page? {
        if (method != "GET" && method != "HEAD") return null
        val release = releaseOf(path) ?: return null
        return pages["${release.first}/${release.second}"]
    }

    val size: Int get() = pages.size

    companion object {
        private const val PREFIX = "__etherpk-extension/"
        private const val PAGE_NAME = "frame.html"
        private val SEGMENT = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
        private const val LONGEST_PAGE = 2_000_000
        private const val LONGEST_POLICY = 8_192
        private val SANDBOX_TOKENS = setOf("allow-scripts", "allow-forms")
        private val DOCTYPE = Regex("^<!doctype html>", RegexOption.IGNORE_CASE)

        /** A page as `extensionFrames.put` sent it, when the shell may keep it, or null. */
        fun checked(id: String, key: String, page: String, policy: String): Page? {
            if (!isSegment(id) || !isSegment(key)) return null
            if (page.length > LONGEST_PAGE || !DOCTYPE.containsMatchIn(page)) return null
            if (!isFramePolicy(policy)) return null
            return Page(id, key, page, policy)
        }

        fun isSegment(value: String) = SEGMENT.matches(value)

        /**
         * Sandboxed with no origin (only `allow-scripts` and `allow-forms`), framed by the app alone
         * (`frame-ancestors 'self'`), nothing allowed by default, and one line.
         */
        fun isFramePolicy(policy: String): Boolean {
            if (policy.isEmpty() || policy.length > LONGEST_POLICY) return false
            if (policy.any { it < ' ' || it == '\u007f' }) return false
            val directives = HashMap<String, List<String>>()
            for (written in policy.split(';')) {
                val parts = written.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                if (parts.isEmpty()) continue
                val name = parts[0].lowercase()
                // A directive named twice is read by its first, by a browser: refuse it rather than guess.
                if (directives.containsKey(name)) return false
                directives[name] = parts.drop(1)
            }
            val sandbox = directives["sandbox"] ?: return false
            if (sandbox.any { it.lowercase() !in SANDBOX_TOKENS }) return false
            if (directives["frame-ancestors"] != listOf("'self'")) return false
            return directives["default-src"] == listOf("'none'")
        }

        /** The release (id, key) a request's path names, or null. */
        fun releaseOf(path: String): Pair<String, String>? {
            val decoded = InstalledBuild.decoded(path) ?: return null
            if (!decoded.startsWith(PREFIX)) return null
            val parts = decoded.removePrefix(PREFIX).split('/')
            if (parts.size != 3 || parts[2] != PAGE_NAME) return null
            return if (isSegment(parts[0]) && isSegment(parts[1])) parts[0] to parts[1] else null
        }
    }
}
