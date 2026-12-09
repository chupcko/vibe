package com.inkcard.sender

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.util.AttributeSet
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import kotlin.math.atan2
import kotlin.math.sqrt

/** 400x600 crop frame: 1 finger always pans.
 *  A mode button switches two fingers between zoom and rotate,
 *  so the rotation center can be chosen with the fingers.
 *  Never upscaled past 1:1 on reset; smaller images stay
 *  centered with background around them.
 *  Double-tap toggles fit-whole / 1:1 and zeroes rotation. */
class CropView @JvmOverloads constructor(
    ctx: Context, attrs: AttributeSet? = null
) : View(ctx, attrs) {

    var src: Bitmap? = null
        set(v) {
            field = v
            reset()
            invalidate()
        }
    var onCropChanged: (() -> Unit)? = null
    var bgColor = 0xFFFFFFFF.toInt()

    private var viewScale = 1f // view px per frame px
    private var zoom = 1f // uniform scale, for the pinch clamp
    private val img = Matrix() // source bitmap -> frame coords

    var rotateMode = false // true: two fingers rotate, false: two fingers zoom

    private var pCount = 0
    private var lastX = 0f
    private var lastY = 0f
    private var lastDist = 0f
    private var lastAngle = 0f
    private var lastMidX = 0f
    private var lastMidY = 0f

    private val tapper = GestureDetector(ctx, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDoubleTap(e: MotionEvent): Boolean {
            toggleZoom()
            return true
        }
    })

    /** Reset: fit-whole (never upscaled), no rotation, centered. */
    fun reset() {
        val s = src ?: return
        val fit = minOf(1f, minOf(400f / s.width, 600f / s.height))
        applyAbsolute(fit, (400f - s.width * fit) / 2, (600f - s.height * fit) / 2)
        onCropChanged?.invoke()
        invalidate()
    }

    private fun applyAbsolute(s: Float, tx: Float, ty: Float) {
        img.reset()
        img.preScale(s, s)
        img.preTranslate(tx, ty)
        zoom = s
    }

    /** Double-tap toggles fit-whole / 1:1 and zeroes rotation. */
    fun toggleZoom() {
        val s = src ?: return
        if (zoom < 1f) {
            applyAbsolute(1f, (400f - s.width) / 2, (600f - s.height) / 2)
        } else {
            reset()
            return
        }
        onCropChanged?.invoke()
        invalidate()
    }

    /** Full source->frame transform (frame coords, no view scale). */
    fun outputMatrix(): Matrix = Matrix(img)

    fun cropState(): FloatArray {
        val v = FloatArray(9)
        img.getValues(v)
        return v
    }

    fun restoreCrop(st: FloatArray) {
        img.setValues(st)
        val v = FloatArray(9)
        img.getValues(v)
        zoom = sqrt((v[Matrix.MSCALE_X] * v[Matrix.MSCALE_X] + v[Matrix.MSKEW_X] * v[Matrix.MSKEW_X]).toDouble()).toFloat()
        invalidate()
    }

    private fun pinchFloor(): Float {
        val s = src ?: return 0.01f
        return 4f / maxOf(s.width, s.height)
    }

    private fun changed() {
        onCropChanged?.invoke()
        invalidate()
    }

    override fun onMeasure(wms: Int, hms: Int) {
        val w = MeasureSpec.getSize(wms)
        val h = (w * 1.5f).toInt()
        setMeasuredDimension(w, h)
        viewScale = w / 400f
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        // Don't let the parent ScrollView steal our gestures.
        if (e.actionMasked == MotionEvent.ACTION_DOWN ||
            e.actionMasked == MotionEvent.ACTION_POINTER_DOWN
        ) {
            parent?.requestDisallowInterceptTouchEvent(true)
        }
        tapper.onTouchEvent(e)
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                pCount = 1
                lastX = e.x
                lastY = e.y
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                if (e.pointerCount == 2) {
                    pCount = 2
                    val x1 = e.getX(0)
                    val y1 = e.getY(0)
                    val x2 = e.getX(1)
                    val y2 = e.getY(1)
                    lastDist = dist(x1, y1, x2, y2)
                    lastAngle = angle(x1, y1, x2, y2)
                    lastMidX = (x1 + x2) / 2
                    lastMidY = (y1 + y2) / 2
                }
            }
            MotionEvent.ACTION_MOVE -> {
                if (e.pointerCount == 1 && pCount == 1) {
                    img.preTranslate((e.x - lastX) / viewScale, (e.y - lastY) / viewScale)
                    lastX = e.x
                    lastY = e.y
                    changed()
                } else if (e.pointerCount >= 2 && pCount == 2) {
                    val x1 = e.getX(0)
                    val y1 = e.getY(0)
                    val x2 = e.getX(1)
                    val y2 = e.getY(1)
                    val d = dist(x1, y1, x2, y2)
                    val a = angle(x1, y1, x2, y2)
                    val mx = (x1 + x2) / 2 / viewScale
                    val my = (y1 + y2) / 2 / viewScale
                    // follow fingers in both modes, then zoom or rotate
                    // about the finger midpoint (the chosen center).
                    img.preTranslate(mx - lastMidX / viewScale, my - lastMidY / viewScale)
                    if (rotateMode) {
                        var da = a - lastAngle
                        while (da > 180f) da -= 360f
                        while (da < -180f) da += 360f
                        img.preTranslate(-mx, -my)
                        img.preRotate(da)
                        img.preTranslate(mx, my)
                    } else {
                        var f = if (lastDist > 0) d / lastDist else 1f
                        val nz = (zoom * f).coerceIn(pinchFloor(), 8f)
                        f = if (zoom > 0) nz / zoom else 1f
                        img.preTranslate(-mx, -my)
                        img.preScale(f, f)
                        img.preTranslate(mx, my)
                        zoom = nz
                    }
                    lastDist = d
                    lastAngle = a
                    lastMidX = (x1 + x2) / 2
                    lastMidY = (y1 + y2) / 2
                    changed()
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> pCount = 0
            MotionEvent.ACTION_POINTER_UP -> {
                pCount = 1
                val idx = if (e.actionIndex == 0 && e.pointerCount > 1) 1 else 0
                if (idx < e.pointerCount) {
                    lastX = e.getX(idx)
                    lastY = e.getY(idx)
                }
            }
        }
        return true
    }

    override fun onDraw(c: Canvas) {
        super.onDraw(c)
        c.drawColor(bgColor)
        val s = src ?: return
        c.save()
        c.scale(viewScale, viewScale)
        c.concat(img)
        c.drawBitmap(s, 0f, 0f, null)
        c.restore()
    }

    private fun dist(x1: Float, y1: Float, x2: Float, y2: Float): Float {
        val dx = x2 - x1
        val dy = y2 - y1
        return sqrt((dx * dx + dy * dy).toDouble()).toFloat()
    }

    private fun angle(x1: Float, y1: Float, x2: Float, y2: Float): Float {
        return Math.toDegrees(atan2((y2 - y1).toDouble(), (x2 - x1).toDouble())).toFloat()
    }
}
