package com.inkcard.sender

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.ImageView
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** Screen 4: pick a dither method, preview, undo, save .icp to disk
 *  or use it (back to the send screen). */
class DitherActivity : AppCompatActivity() {

    private data class Applied(
        val mode: Dither.Mode,
        val idx: ByteArray,
        val preview: Bitmap
    )

    private val methods = listOf(
        Dither.Mode.NONE, Dither.Mode.ATKINSON,
        Dither.Mode.BAYER2, Dither.Mode.BAYER4, Dither.Mode.BAYER8,
        Dither.Mode.BURKES, Dither.Mode.FS, Dither.Mode.JARVIS,
        Dither.Mode.SIERRA, Dither.Mode.STUCKI
    )
    private val labels = listOf(
        "None", "Atkinson",
        "Bayer 2x2", "Bayer 4x4", "Bayer 8x8",
        "Burkes", "Floyd-Steinberg", "Jarvis",
        "Sierra", "Stucki"
    )

    private lateinit var preview: ImageView
    private lateinit var methodSpinner: Spinner
    private lateinit var status: TextView
    private lateinit var undoButton: Button
    private lateinit var useButton: Button

    private var base: Bitmap? = null
    private var mode = Dither.Mode.NONE
    private var dirty = true
    private var current: Applied? = null
    private val history = ArrayDeque<Applied>()
    private var job: Job? = null
    private val scope = CoroutineScope(Dispatchers.Default)

    private val saveFile =
        registerForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri: Uri? ->
            val cur = current
            if (uri == null || cur == null) return@registerForActivityResult
            try {
                contentResolver.openOutputStream(uri).use { it!!.write(Dither.pack(cur.idx)) }
                status.text = "saved"
            } catch (e: Exception) {
                status.text = "save failed: ${e.message}"
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_dither)
        preview = findViewById(R.id.preview)
        methodSpinner = findViewById(R.id.methodSpinner)
        status = findViewById(R.id.status)
        undoButton = findViewById(R.id.undoButton)
        useButton = findViewById(R.id.useButton)
        methodSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels)
        methodSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: android.widget.AdapterView<*>?, v: android.view.View?, pos: Int, id: Long) {
                mode = methods[pos]
                dirty = true
            }

            override fun onNothingSelected(p: android.widget.AdapterView<*>?) {}
        }
        try {
            base = BitmapFactory.decodeFile(File(filesDir, "crop.png").absolutePath)
        } catch (e: Exception) {
            Log.d("InkcardSender", "crop load failed: ${e.message}")
        }
        if (base == null) {
            status.text = "no crop image"
            finish()
            return
        }
        apply()

        findViewById<Button>(R.id.applyButton).setOnClickListener { apply() }
        undoButton.setOnClickListener {
            val prev = if (history.isEmpty()) null else history.removeLast()
            if (prev == null) {
                status.text = "nothing to undo"
                return@setOnClickListener
            }
            current = prev
            mode = prev.mode
            methodSpinner.setSelection(methods.indexOf(mode).coerceAtLeast(0))
            dirty = false
            undoButton.isEnabled = history.isNotEmpty()
            preview.setImageBitmap(prev.preview)
            useButton.isEnabled = true
            status.text = "undone"
        }
        findViewById<Button>(R.id.saveButton).setOnClickListener {
            if (current == null) return@setOnClickListener
            saveFile.launch("image.icp")
        }
        useButton.setOnClickListener {
            if (current == null || dirty) {
                apply(thenUse = true)
                return@setOnClickListener
            }
            useCurrent()
        }
        findViewById<Button>(R.id.backButton).setOnClickListener {
            setResult(RESULT_CANCELED)
            finish()
        }
    }

    private fun apply(thenUse: Boolean = false) {
        val bmp = base ?: return
        status.text = "rendering ..."
        useButton.isEnabled = false
        job?.cancel()
        job = scope.launch {
            val px = IntArray(400 * 600)
            bmp.getPixels(px, 0, 400, 0, 0, 400, 600)
            val idx = Dither.quantize(px, mode)
            val a = Applied(mode, idx, Dither.preview(idx))
            withContext(Dispatchers.Main) {
                current?.let { history.addLast(it) }
                if (history.size > 20) history.removeFirst()
                current = a
                dirty = false
                undoButton.isEnabled = history.isNotEmpty()
                preview.setImageBitmap(a.preview)
                status.text = "preview ready"
                useButton.isEnabled = true
                if (thenUse) useCurrent()
            }
        }
    }

    private fun useCurrent() {
        val cur = current ?: return
        try {
            File(filesDir, "current.icp").writeBytes(Dither.pack(cur.idx))
            setResult(RESULT_OK)
            finish()
        } catch (e: Exception) {
            status.text = "use failed: ${e.message}"
        }
    }

    override fun onDestroy() {
        job?.cancel()
        super.onDestroy()
    }
}
