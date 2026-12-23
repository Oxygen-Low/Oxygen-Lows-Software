package com.oxygenlow.oxygen_lows_software

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.util.zip.GZIPInputStream
import kotlin.math.min

/**
 * Extracts upstream llama.cpp Android archives safely. Every entry must stay
 * inside the destination directory; links and special entries are rejected.
 */
object LlamaArchiveExtractor {
    private const val MAX_TAR_ENTRIES = 10000

    fun extractTarGz(archive: File, dest: File) {
        val destCanonical = dest.canonicalFile
        val rootPrefix = destCanonical.path + File.separator
        var totalBytes = 0L
        var entryCount = 0
        var pendingName: String? = null
        val header = ByteArray(512)
        GZIPInputStream(FileInputStream(archive).buffered()).use { input ->
            while (true) {
                val read = readBlock(input, header)
                if (read == 0) break
                if (read != 512) throw IOException("Truncated TAR header")
                if (header.all { it.toInt() == 0 }) break

                var name = readTarString(header, 0, 100)
                val prefix = readTarString(header, 345, 155)
                if (prefix.isNotEmpty()) name = "$prefix/$name"
                pendingName?.let { name = it; pendingName = null }
                val size = parseTarOctal(header, 124, 12)
                if (size < 0 || size > LlamaReleasePolicy.MAX_EXTRACTED) {
                    throw IOException("Invalid TAR entry size")
                }
                val type = header[156].toInt().toChar()
                val padding = (512L - (size % 512L)) % 512L

                if (type == 'L') {
                    if (size > 4096) throw IOException("TAR entry name is too long")
                    val nameBytes = ByteArray(size.toInt())
                    if (!readExact(input, nameBytes)) throw IOException("Truncated TAR archive")
                    pendingName = String(nameBytes, Charsets.UTF_8).trimEnd('\u0000')
                    if (!skipExact(input, padding)) throw IOException("Truncated TAR archive")
                    continue
                }
                if (type == 'x' || type == 'g' || type == 'K') {
                    if (!skipExact(input, size + padding)) throw IOException("Truncated TAR archive")
                    continue
                }
                if (type == '1' || type == '2') {
                    throw IOException("Links are not allowed in TAR archive")
                }

                var normalized = name.replace('\\', '/')
                while (normalized.startsWith("./")) normalized = normalized.substring(2)
                if (normalized.isEmpty() || normalized == ".") {
                    if (!skipExact(input, size + padding)) throw IOException("Truncated TAR archive")
                    continue
                }
                if (normalized.startsWith("/") || normalized.split('/').any { it == ".." }) {
                    throw IOException("Invalid path in TAR archive")
                }
                val out = File(dest, normalized).canonicalFile
                if (!out.path.startsWith(rootPrefix)) {
                    throw IOException("Invalid path in TAR archive")
                }
                if (++entryCount > MAX_TAR_ENTRIES) throw IOException("Too many TAR entries")
                if (totalBytes + size > LlamaReleasePolicy.MAX_EXTRACTED) {
                    throw IOException("TAR archive expands beyond the size limit")
                }

                when (type) {
                    '5' -> {
                        if (!out.mkdirs() && !out.isDirectory) {
                            throw IOException("Could not create TAR directory")
                        }
                        if (!skipExact(input, size + padding)) throw IOException("Truncated TAR archive")
                    }
                    '0', '\u0000', '7' -> {
                        if (out == destCanonical) throw IOException("Invalid path in TAR archive")
                        out.parentFile?.mkdirs()
                        FileOutputStream(out).use { output ->
                            var remaining = size
                            val buffer = ByteArray(64 * 1024)
                            while (remaining > 0) {
                                val want = min(remaining, buffer.size.toLong()).toInt()
                                val n = input.read(buffer, 0, want)
                                if (n <= 0) throw IOException("Truncated TAR archive")
                                output.write(buffer, 0, n)
                                remaining -= n
                                totalBytes += n
                            }
                        }
                        if (!skipExact(input, padding)) throw IOException("Truncated TAR archive")
                    }
                    else -> {
                        if (!skipExact(input, size + padding)) throw IOException("Truncated TAR archive")
                    }
                }
            }
        }
    }

    private fun readBlock(input: InputStream, buffer: ByteArray): Int {
        var total = 0
        while (total < buffer.size) {
            val read = input.read(buffer, total, buffer.size - total)
            if (read <= 0) break
            total += read
        }
        return total
    }

    private fun readExact(input: InputStream, buffer: ByteArray): Boolean {
        var offset = 0
        while (offset < buffer.size) {
            val read = input.read(buffer, offset, buffer.size - offset)
            if (read <= 0) return false
            offset += read
        }
        return true
    }

    private fun skipExact(input: InputStream, count: Long): Boolean {
        var remaining = count
        val buffer = ByteArray(64 * 1024)
        while (remaining > 0) {
            val want = min(remaining, buffer.size.toLong()).toInt()
            val read = input.read(buffer, 0, want)
            if (read <= 0) return false
            remaining -= read
        }
        return true
    }

    private fun readTarString(header: ByteArray, offset: Int, length: Int): String {
        var end = offset
        val limit = offset + length
        while (end < limit && header[end].toInt() != 0) end++
        return String(header, offset, end - offset, Charsets.UTF_8)
    }

    private fun parseTarOctal(header: ByteArray, offset: Int, length: Int): Long {
        var end = offset
        val limit = offset + length
        while (end < limit && header[end].toInt() != 0) end++
        val text = String(header, offset, end - offset, Charsets.US_ASCII).trim()
        if (text.isEmpty()) return 0
        return try {
            text.toLong(8)
        } catch (_: NumberFormatException) {
            throw IOException("Invalid TAR entry size")
        }
    }
}
