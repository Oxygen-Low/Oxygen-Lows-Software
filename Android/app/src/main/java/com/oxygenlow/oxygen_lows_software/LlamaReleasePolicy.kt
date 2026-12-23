package com.oxygenlow.oxygen_lows_software

import java.net.URI

/**
 * Policy for downloading llama-server from the official ggml-org/llama.cpp
 * GitHub releases. No artifact built or signed by this project is accepted.
 */
object LlamaReleasePolicy {
    const val RELEASES_API =
        "https://api.github.com/repos/ggml-org/llama.cpp/releases/latest"
    const val RELEASES_TAG_PREFIX =
        "https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/"
    const val RELEASE_PAGE =
        "https://github.com/ggml-org/llama.cpp/releases"
    const val MAX_ASSET = 2L * 1024 * 1024 * 1024
    const val MAX_EXTRACTED = 4L * 1024 * 1024 * 1024

    private val tagPattern = Regex("^[A-Za-z0-9][A-Za-z0-9._-]*$")
    private val digestPattern = Regex("^sha256:[0-9a-fA-F]{64}$")

    fun isValidTag(tag: String?): Boolean =
        !tag.isNullOrBlank() && tag.length <= 64 && tagPattern.matches(tag)

    fun parseNightlyTag(text: String?): String? {
        val tag = text?.trim().orEmpty()
        return if (isValidTag(tag)) tag else null
    }

    fun expectedAndroidAsset(tag: String): String =
        "llama-$tag-bin-android-arm64.tar.gz"

    fun releaseTagUrl(tag: String): String = RELEASES_TAG_PREFIX + tag

    fun versionFromTag(tag: String): String = tag.trimStart('v', 'b')

    fun isValidSha256Digest(digest: String?): Boolean =
        !digest.isNullOrBlank() && digestPattern.matches(digest)

    fun isReleaseAssetUrl(value: String?): Boolean {
        if (value.isNullOrBlank()) return false
        return try {
            val uri = URI(value)
            if (!uri.scheme.equals("https", true) || uri.rawUserInfo != null) return false
            if (uri.port != -1 && uri.port != 443) return false
            val host = uri.host?.lowercase() ?: return false
            when (host) {
                "github.com" -> uri.rawPath.startsWith("/ggml-org/llama.cpp/releases/download/")
                "objects.githubusercontent.com", "release-assets.githubusercontent.com" -> true
                else -> false
            }
        } catch (_: Exception) {
            false
        }
    }

    fun isNewer(latest: String, current: String): Boolean {
        if (latest.isBlank()) return false
        if (current.isBlank()) return true
        val a = normalize(latest).split('.', '-').map { it.toIntOrNull() ?: 0 }
        val b = normalize(current).split('.', '-').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(a.size, b.size)) {
            val av = a.getOrElse(i) { 0 }
            val bv = b.getOrElse(i) { 0 }
            if (av != bv) return av > bv
        }
        return false
    }

    private fun normalize(value: String): String {
        var v = value.trim()
        if (v.startsWith("hy4-", ignoreCase = true)) v = v.substring(4)
        return v.trimStart('v', 'b')
    }

    fun versionDirectoryName(version: String): String =
        "llama-" + version.map { if (it.isLetterOrDigit() || it == '-' || it == '_' || it == '.') it else '_' }
            .joinToString("")
}
