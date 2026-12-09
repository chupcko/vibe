package com.inkcard.sender

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DitherTest {
    private val valid = setOf(0, 1, 2, 3, 5, 6)

    private fun gradient(): IntArray {
        val px = IntArray(Dither.W * Dither.H)
        for (y in 0 until Dither.H) for (x in 0 until Dither.W) {
            val r = (x * 255 / Dither.W)
            val g = (y * 255 / Dither.H)
            val b = ((x + y) * 255 / (Dither.W + Dither.H))
            px[y * Dither.W + x] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
        }
        return px
    }

    @Test
    fun allModesProduceValidIndices() {
        val px = gradient()
        for (m in Dither.Mode.values()) {
            val idx = Dither.quantize(px, m)
            assertEquals(Dither.W * Dither.H, idx.size)
            for (v in idx) assertTrue("mode $m produced $v", (v.toInt() and 0xFF) in valid)
            assertEquals(120000, Dither.pack(idx).size)
        }
    }

    @Test
    fun whiteStaysWhite() {
        val px = IntArray(Dither.W * Dither.H) { 0xFFFFFFFF.toInt() }
        for (m in Dither.Mode.values()) {
            val idx = Dither.quantize(px, m)
            assertTrue("mode $m broke on white", idx.all { it == 1.toByte() })
        }
    }

    @Test
    fun packOrder() {
        val idx = ByteArray(Dither.W * Dither.H) { (it % 6).toByte() }
        val packed = Dither.pack(idx)
        assertEquals(120000, packed.size)
        assertEquals(((0 shl 4) or 1).toByte(), packed[0])
    }
}
