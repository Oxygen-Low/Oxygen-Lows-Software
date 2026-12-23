package com.oxygenlow.oxygen_lows_software

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.util.zip.GZIPOutputStream

class LlamaArchiveExtractorTest {
    private data class TarEntry(val name: String, val content: String = "", val type: Char = '0')

    private fun tarHeader(entry: TarEntry): ByteArray {
        val header = ByteArray(512)
        val name = entry.name.toByteArray(Charsets.UTF_8)
        System.arraycopy(name, 0, header, 0, name.size)
        writeAscii(header, 100, 8, "0000755\u0000")
        writeAscii(header, 108, 8, "0000000\u0000")
        writeAscii(header, 116, 8, "0000000\u0000")
        writeAscii(header, 124, 12, "%011o\u0000".format(entry.content.toByteArray().size))
        writeAscii(header, 136, 12, "00000000000\u0000")
        for (i in 148 until 156) header[i] = ' '.code.toByte()
        header[156] = entry.type.code.toByte()
        writeAscii(header, 257, 6, "ustar\u0000")
        writeAscii(header, 263, 2, "00")
        val checksum = header.sumOf { it.toInt() and 0xff }
        writeAscii(header, 148, 8, "%06o\u0000 ".format(checksum))
        return header
    }

    private fun writeAscii(header: ByteArray, offset: Int, length: Int, value: String) {
        val bytes = value.toByteArray(Charsets.US_ASCII)
        System.arraycopy(bytes, 0, header, offset, minOf(bytes.size, length))
    }

    private fun writeArchive(entries: List<TarEntry>): File {
        val dir = Files.createTempDirectory("llama-archive-test").toFile()
        val archive = File(dir, "llama.tar.gz")
        GZIPOutputStream(FileOutputStream(archive)).use { gzip ->
            for (entry in entries) {
                gzip.write(tarHeader(entry))
                val data = entry.content.toByteArray()
                if (data.isNotEmpty()) gzip.write(data)
                val padding = (512 - (data.size % 512)) % 512
                if (padding > 0) gzip.write(ByteArray(padding))
            }
            gzip.write(ByteArray(1024))
        }
        return archive
    }

    @Test fun extractsFullBundleWithSharedLibraries() {
        val archive = writeArchive(listOf(
            TarEntry("llama-b13668/", type = '5'),
            TarEntry("llama-b13668/llama-server", "server"),
            TarEntry("llama-b13668/libllama.so", "library"),
            TarEntry("llama-b13668/libggml-cpu-android_armv8.2_1.so", "cpu-backend")
        ))
        val dest = Files.createTempDirectory("llama-extract-test").toFile()
        LlamaArchiveExtractor.extractTarGz(archive, dest)
        assertEquals("server", File(dest, "llama-b13668/llama-server").readText())
        assertEquals("library", File(dest, "llama-b13668/libllama.so").readText())
        assertEquals("cpu-backend", File(dest, "llama-b13668/libggml-cpu-android_armv8.2_1.so").readText())
    }

    @Test fun rejectsPathTraversal() {
        val archive = writeArchive(listOf(TarEntry("../escape.txt", "bad")))
        val dest = Files.createTempDirectory("llama-extract-test").toFile()
        var rejected = false
        try {
            LlamaArchiveExtractor.extractTarGz(archive, dest)
        } catch (_: IOException) {
            rejected = true
        }
        assertTrue(rejected)
        assertFalse(File(dest.parentFile, "escape.txt").exists())
    }

    @Test fun rejectsSymlinks() {
        val archive = writeArchive(listOf(TarEntry("llama-b13668/llama-server", type = '2')))
        val dest = Files.createTempDirectory("llama-extract-test").toFile()
        var rejected = false
        try {
            LlamaArchiveExtractor.extractTarGz(archive, dest)
        } catch (_: IOException) {
            rejected = true
        }
        assertTrue(rejected)
        assertFalse(File(dest, "llama-b13668/llama-server").exists())
    }

    @Test fun rejectsAbsolutePaths() {
        val archive = writeArchive(listOf(TarEntry("/etc/passwd", "bad")))
        val dest = Files.createTempDirectory("llama-extract-test").toFile()
        var rejected = false
        try {
            LlamaArchiveExtractor.extractTarGz(archive, dest)
        } catch (_: IOException) {
            rejected = true
        }
        assertTrue(rejected)
    }
}
