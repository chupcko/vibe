package com.inkcard.sender

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Button
import android.widget.Spinner
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import java.io.File

/** Screen 3: load an image, crop with one finger pan and a mode
 *  toggle for two fingers (zoom vs rotate about the finger midpoint),
 *  pick the letterbox background color. */
class EditorActivity : AppCompatActivity() {

    private lateinit var cropView: CropView
    private lateinit var bgSpinner: Spinner
    private lateinit var nextButton: Button
    private var full: Bitmap? = null

    private val bgIds = intArrayOf(1, 0, 2, 3, 5, 6)
    private val bgNames = arrayOf("white", "black", "yellow", "red", "blue", "green")
    private val bgRgb = mapOf(0 to 0xFF000000.toInt(), 1 to 0xFFFFFFFF.toInt(),
        2 to 0xFFFFFF00.toInt(), 3 to 0xFFFF0000.toInt(),
        5 to 0xFF0000FF.toInt(), 6 to 0xFF00A000.toInt())

    private val pickImage =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            if (uri == null) {
                finish()
                return@registerForActivityResult
            }
            try {
                contentResolver.takePersistableUriPermission(
                    uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (_: Exception) {
            }
            val bmp = loadBounded(uri)
            if (bmp == null) {
                Log.d("InkcardSender", "cannot decode image")
                finish()
                return@registerForActivityResult
            }
            full = bmp
            cropView.src = bmp
            nextButton.isEnabled = true
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_editor)
        cropView = findViewById(R.id.cropView)
        bgSpinner = findViewById(R.id.bgSpinner)
        nextButton = findViewById(R.id.nextButton)
        bgSpinner.adapter = android.widget.ArrayAdapter(
            this, android.R.layout.simple_spinner_item, bgNames.toList()
        )
        bgSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(
                p: android.widget.AdapterView<*>?, v: android.view.View?, pos: Int, id: Long
            ) {
                cropView.bgColor = bgRgb[bgIds[pos]] ?: 0xFFFFFFFF.toInt()
                cropView.invalidate()
            }

            override fun onNothingSelected(p: android.widget.AdapterView<*>?) {}
        }
        findViewById<Button>(R.id.loadButton).setOnClickListener {
            pickImage.launch(arrayOf("image/png", "image/svg+xml"))
        }
        val modeButton = findViewById<Button>(R.id.rotateModeButton)
        modeButton.setOnClickListener {
            cropView.rotateMode = !cropView.rotateMode
            modeButton.text =
                if (cropView.rotateMode) "Two fingers: rotate" else "Two fingers: zoom"
        }
        findViewById<Button>(R.id.cancelButton).setOnClickListener {
            setResult(RESULT_CANCELED)
            finish()
        }
        nextButton.setOnClickListener {
            val bmp = full ?: return@setOnClickListener
            val bg = bgRgb[bgIds[bgSpinner.selectedItemPosition]] ?: 0xFFFFFFFF.toInt()
            val out = Bitmap.createBitmap(400, 600, Bitmap.Config.ARGB_8888)
            val c = Canvas(out)
            c.drawColor(bg)
            c.concat(cropView.outputMatrix())
            c.drawBitmap(bmp, 0f, 0f, null)
            try {
                java.io.FileOutputStream(File(filesDir, "crop.png")).use {
                    out.compress(Bitmap.CompressFormat.PNG, 100, it)
                }
            } catch (e: Exception) {
                Log.d("InkcardSender", "crop save failed: ${e.message}")
                return@setOnClickListener
            }
            val i = android.content.Intent(this, DitherActivity::class.java)
            @Suppress("DEPRECATION")
            startActivityForResult(i, 1)
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == 1) {
            setResult(if (resultCode == RESULT_OK) RESULT_OK else RESULT_CANCELED)
            finish()
        }
    }

    private fun isSvg(uri: Uri): Boolean {
        val name = uri.lastPathSegment ?: return false
        if (name.endsWith(".svg", ignoreCase = true)) return true
        return try {
            contentResolver.getType(uri)?.contains("svg") == true
        } catch (_: Exception) {
            false
        }
    }

    private fun loadBounded(uri: Uri): Bitmap? {
        if (isSvg(uri)) return loadSvg(uri)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (bounds.outWidth / sample > 2048 || bounds.outHeight / sample > 2048) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return contentResolver.openInputStream(uri).use { BitmapFactory.decodeStream(it, null, opts) }
    }

    /** Render vector art to a bitmap (long edge capped for memory). */
    private fun loadSvg(uri: Uri, longEdge: Int = 1600): Bitmap? {
        return try {
            val svg = contentResolver.openInputStream(uri).use { com.caverock.androidsvg.SVG.getFromInputStream(it) }
            var w = svg.documentWidth
            var h = svg.documentHeight
            if (w <= 0 || h <= 0) {
                w = 1000f
                h = 1000f
            }
            val s = longEdge / maxOf(w, h)
            val bw = maxOf(1, (w * s).toInt())
            val bh = maxOf(1, (h * s).toInt())
            svg.documentWidth = bw.toFloat()
            svg.documentHeight = bh.toFloat()
            val bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
            val c = android.graphics.Canvas(bmp)
            c.drawColor(0xFFFFFFFF.toInt())
            svg.renderToCanvas(c)
            bmp
        } catch (e: Exception) {
            android.util.Log.d("InkcardSender", "svg failed: ${e.message}")
            null
        }
    }
}
