package com.inkcard.sender

import android.graphics.Bitmap

/** 6-color palette conversion (400x600). Ordered Bayer 2/4/8, several
 *  error-diffusion kernels (serpentine scan), or plain nearest. */
object Dither {
    const val W = 400
    const val H = 600
    private val RGB = intArrayOf(
        0xFF000000.toInt(),
        0xFFFFFFFF.toInt(),
        0xFFFFFF00.toInt(),
        0xFFFF0000.toInt(),
        0,
        0xFF0000FF.toInt(),
        0xFF00A000.toInt()
    )
    private val IDS = intArrayOf(0, 1, 2, 3, 5, 6)

    enum class Mode { BAYER4, BAYER2, BAYER8, NONE, FS, JARVIS, STUCKI, ATKINSON, BURKES, SIERRA }

    private val BAYER2 = arrayOf(intArrayOf(0, 2), intArrayOf(3, 1))
    private val BAYER4 = arrayOf(
        intArrayOf(0, 8, 2, 10),
        intArrayOf(12, 4, 14, 6),
        intArrayOf(3, 11, 1, 9),
        intArrayOf(15, 7, 13, 5)
    )
    private val BAYER8 = arrayOf(
        intArrayOf(0, 32, 8, 40, 2, 34, 10, 42),
        intArrayOf(48, 16, 56, 24, 50, 18, 58, 26),
        intArrayOf(12, 44, 4, 36, 14, 46, 6, 38),
        intArrayOf(60, 28, 52, 20, 62, 30, 54, 22),
        intArrayOf(3, 35, 11, 43, 1, 33, 9, 41),
        intArrayOf(51, 19, 59, 27, 49, 17, 57, 25),
        intArrayOf(15, 47, 7, 39, 13, 45, 5, 37),
        intArrayOf(63, 31, 55, 23, 61, 29, 53, 21)
    )

    // (dx, dy, weight), divisor below; applied serpentine (x mirrored on odd rows)
    private val K_FS = listOf(Triple(1, 0, 7f), Triple(-1, 1, 3f), Triple(0, 1, 5f), Triple(1, 1, 1f)) to 16f
    private val K_JARVIS = listOf(
        Triple(1, 0, 7f), Triple(2, 0, 5f),
        Triple(-2, 1, 3f), Triple(-1, 1, 5f), Triple(0, 1, 7f), Triple(1, 1, 5f), Triple(2, 1, 3f),
        Triple(-2, 2, 1f), Triple(-1, 2, 3f), Triple(0, 2, 5f), Triple(1, 2, 3f), Triple(2, 2, 1f)
    ) to 48f
    private val K_STUCKI = listOf(
        Triple(1, 0, 8f), Triple(2, 0, 4f),
        Triple(-2, 1, 2f), Triple(-1, 1, 4f), Triple(0, 1, 8f), Triple(1, 1, 4f), Triple(2, 1, 2f),
        Triple(-2, 2, 1f), Triple(-1, 2, 2f), Triple(0, 2, 4f), Triple(1, 2, 2f), Triple(2, 2, 1f)
    ) to 42f
    private val K_ATKINSON = listOf(
        Triple(1, 0, 1f), Triple(2, 0, 1f),
        Triple(-1, 1, 1f), Triple(0, 1, 1f), Triple(1, 1, 1f),
        Triple(0, 2, 1f)
    ) to 8f
    private val K_BURKES = listOf(
        Triple(1, 0, 8f), Triple(2, 0, 4f),
        Triple(-2, 1, 2f), Triple(-1, 1, 4f), Triple(0, 1, 8f), Triple(1, 1, 4f), Triple(2, 1, 2f)
    ) to 32f
    private val K_SIERRA = listOf(
        Triple(1, 0, 5f), Triple(2, 0, 3f),
        Triple(-2, 1, 2f), Triple(-1, 1, 4f), Triple(0, 1, 5f), Triple(1, 1, 4f), Triple(2, 1, 2f),
        Triple(-2, 2, 2f), Triple(-1, 2, 3f), Triple(0, 2, 2f), Triple(1, 2, 3f), Triple(2, 2, 2f)
    ) to 32f

    fun nearest(r: Int, g: Int, b: Int): Int {
        var bi = 0
        var bd = Int.MAX_VALUE
        for (i in IDS) {
            val c = RGB[i]
            val dr = r - ((c shr 16) and 0xFF)
            val dg = g - ((c shr 8) and 0xFF)
            val db = b - (c and 0xFF)
            val d = dr * dr + dg * dg + db * db
            if (d < bd) {
                bd = d
                bi = i
            }
        }
        return bi
    }

    private fun nearestPx(px: Int): Int = nearest((px shr 16) and 0xFF, (px shr 8) and 0xFF, px and 0xFF)

    /** Returns palette indices (400x600). */
    fun quantize(argb: IntArray, mode: Mode): ByteArray {
        val idx = ByteArray(W * H)
        when (mode) {
            Mode.NONE -> for (i in argb.indices) idx[i] = nearestPx(argb[i]).toByte()
            Mode.BAYER2 -> ordered(argb, idx, BAYER2)
            Mode.BAYER4 -> ordered(argb, idx, BAYER4)
            Mode.BAYER8 -> ordered(argb, idx, BAYER8)
            Mode.FS -> diffuse(argb, idx, K_FS)
            Mode.JARVIS -> diffuse(argb, idx, K_JARVIS)
            Mode.STUCKI -> diffuse(argb, idx, K_STUCKI)
            Mode.ATKINSON -> diffuse(argb, idx, K_ATKINSON)
            Mode.BURKES -> diffuse(argb, idx, K_BURKES)
            Mode.SIERRA -> diffuse(argb, idx, K_SIERRA)
        }
        return idx
    }

    private fun ordered(argb: IntArray, idx: ByteArray, m: Array<IntArray>) {
        val n = m.size
        val amp = 12f * (15f / (n * n - 1))
        for (y in 0 until H) for (x in 0 until W) {
            val i = y * W + x
            val off = ((m[y and (n - 1)][x and (n - 1)] - (n * n - 1) / 2f) * amp).toInt()
            val px = argb[i]
            idx[i] = nearest(
                ((px shr 16) and 0xFF) + off,
                ((px shr 8) and 0xFF) + off,
                (px and 0xFF) + off
            ).toByte()
        }
    }

    private fun diffuse(
        argb: IntArray, idx: ByteArray,
        kernel: Pair<List<Triple<Int, Int, Float>>, Float>
    ) {
        val (tabs, div) = kernel
        val fr = FloatArray(W * H)
        val fg = FloatArray(W * H)
        val fb = FloatArray(W * H)
        for (i in argb.indices) {
            fr[i] = ((argb[i] shr 16) and 0xFF).toFloat()
            fg[i] = ((argb[i] shr 8) and 0xFF).toFloat()
            fb[i] = (argb[i] and 0xFF).toFloat()
        }
        for (y in 0 until H) {
            val ltr = y % 2 == 0
            val xs = if (ltr) 0 until W else (W - 1) downTo 0
            for (x in xs) {
                val i = y * W + x
                val ci = nearest(fr[i].toInt(), fg[i].toInt(), fb[i].toInt())
                idx[i] = ci.toByte()
                val c = RGB[ci]
                val er = (fr[i] - ((c shr 16) and 0xFF)) / div
                val eg = (fg[i] - ((c shr 8) and 0xFF)) / div
                val eb = (fb[i] - (c and 0xFF)) / div
                for ((dx, dy, wgt) in tabs) {
                    val xx = if (ltr) x + dx else x - dx
                    val yy = y + dy
                    if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue
                    val j = yy * W + xx
                    fr[j] += er * wgt
                    fg[j] += eg * wgt
                    fb[j] += eb * wgt
                }
            }
        }
    }

    fun pack(idx: ByteArray): ByteArray {
        require(idx.size == W * H)
        val out = ByteArray(W * H / 2)
        var o = 0
        var i = 0
        while (i < idx.size) {
            out[o++] = ((idx[i].toInt() shl 4) or idx[i + 1].toInt()).toByte()
            i += 2
        }
        return out
    }

    fun preview(idx: ByteArray): Bitmap {
        val px = IntArray(W * H) { RGB[idx[it].toInt() and 0xFF] }
        return Bitmap.createBitmap(px, W, H, Bitmap.Config.ARGB_8888)
    }

    /** Render a packed .icp file straight to a Bitmap preview.
     *  The card masks nibbles with 0x07 and shows index 4 as white. */
    fun previewPacked(packed: ByteArray): Bitmap {
        require(packed.size == W * H / 2) { "need 120000 bytes" }
        val px = IntArray(W * H)
        for (i in px.indices) {
            val raw = if (i % 2 == 0) (packed[i / 2].toInt() shr 4) and 0xF
                      else packed[i / 2].toInt() and 0xF
            val nib = raw and 0x07
            px[i] = if (nib == 4) RGB[1] else RGB[nib]
        }
        return Bitmap.createBitmap(px, W, H, Bitmap.Config.ARGB_8888)
    }
}
