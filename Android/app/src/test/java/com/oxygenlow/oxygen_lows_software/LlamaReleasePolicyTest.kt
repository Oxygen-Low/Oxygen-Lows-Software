package com.oxygenlow.oxygen_lows_software

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LlamaReleasePolicyTest {
    @Test fun selectsOnlyExactOfficialAndroidAsset() {
        assertEquals(
            "llama-b13668-bin-android-arm64.tar.gz",
            LlamaReleasePolicy.expectedAndroidAsset("b13668")
        )
        assertFalse(
            LlamaReleasePolicy.expectedAndroidAsset("b13668")
                .contains("snapdragon")
        )
        assertFalse(LlamaReleasePolicy.expectedAndroidAsset("b13668").endsWith(".zip"))
    }

    @Test fun allowsOnlyOfficialLlamaCppReleaseHosts() {
        assertTrue(
            LlamaReleasePolicy.isReleaseAssetUrl(
                "https://github.com/ggml-org/llama.cpp/releases/download/b13668/llama-b13668-bin-android-arm64.tar.gz"
            )
        )
        assertTrue(
            LlamaReleasePolicy.isReleaseAssetUrl(
                "https://release-assets.githubusercontent.com/github-production-release-asset/file"
            )
        )
        for (url in listOf(
            "https://github.com/Oxygen-Low/Oxygen-Lows-Software/releases/download/v1/llama-android-arm64.zip",
            "https://github.com/attacker/llama.cpp/releases/download/b1/file.tar.gz",
            "http://github.com/ggml-org/llama.cpp/releases/download/b13668/file.tar.gz",
            "https://github.com:444/ggml-org/llama.cpp/releases/download/b13668/file.tar.gz",
            "https://user@github.com/ggml-org/llama.cpp/releases/download/b13668/file.tar.gz",
            "https://evil.example/llama-b13668-bin-android-arm64.tar.gz"
        )) {
            assertFalse(url, LlamaReleasePolicy.isReleaseAssetUrl(url))
        }
    }

    @Test fun requiresSha256Digest() {
        assertTrue(
            LlamaReleasePolicy.isValidSha256Digest(
                "sha256:85ff8bb475b84b972f6c6452bde49615cd93d80df863b8a593e44c800835efe4"
            )
        )
        assertFalse(LlamaReleasePolicy.isValidSha256Digest(""))
        assertFalse(LlamaReleasePolicy.isValidSha256Digest("sha256:abc"))
        assertFalse(
            LlamaReleasePolicy.isValidSha256Digest(
                "md5:85ff8bb475b84b972f6c6452bde49615cd93d80df863b8a593e44c800835efe4"
            )
        )
    }

    @Test fun parsesOnlySafeNightlyTags() {
        assertEquals("b13668", LlamaReleasePolicy.parseNightlyTag("b13668\n"))
        assertNull(LlamaReleasePolicy.parseNightlyTag("../../evil"))
        assertNull(LlamaReleasePolicy.parseNightlyTag(""))
        assertFalse(LlamaReleasePolicy.isValidTag("b13668/../../evil"))
    }

    @Test fun comparesUpstreamVersionsAndMigratesOldAppVersion() {
        assertTrue(LlamaReleasePolicy.isNewer("13669", "13668"))
        assertFalse(LlamaReleasePolicy.isNewer("13668", "13668"))
        assertTrue(LlamaReleasePolicy.isNewer("13668", "1.2.3"))
        assertTrue(LlamaReleasePolicy.isNewer("13668", "hy4-1.2.3"))
    }
}
