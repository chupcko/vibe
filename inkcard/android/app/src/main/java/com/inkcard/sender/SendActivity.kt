package com.inkcard.sender

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.widget.Button
import android.widget.ImageView
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.io.File

/** Screen 2: pick .icp or open the editor, then send to the device. */
class SendActivity : AppCompatActivity() {

    private lateinit var mac: String
    private lateinit var deviceLabel: TextView
    private lateinit var fileInfo: TextView
    private lateinit var preview: ImageView
    private lateinit var sendButton: Button
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView

    private var imageBytes: ByteArray? = null
    private var job: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO)

    private fun curFile(): File = File(filesDir, "current.icp")

    private fun prefs() = getSharedPreferences("inkcard", MODE_PRIVATE)

    private fun displayNameOf(uri: Uri): String {
        return try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME),
                null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else uri.lastPathSegment
            } ?: uri.lastPathSegment ?: "picked file"
        } catch (_: Exception) {
            uri.lastPathSegment ?: "picked file"
        }
    }

    private val pickFile =
        registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
            if (uri == null) return@registerForActivityResult
            try {
                try {
                    contentResolver.takePersistableUriPermission(
                        uri, android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (_: Exception) {
                }
                val data = contentResolver.openInputStream(uri).use { it!!.readBytes() }
                if (data.size != 120000) throw RuntimeException("need 120000 bytes, got ${data.size}")
                data.inputStream().use { ins -> curFile().outputStream().use { ins.copyTo(it) } }
                val name = displayNameOf(uri)
                prefs().edit().putString("image_name", name).apply()
                setImage(data, "icp: $name")
                status("file loaded")
            } catch (e: Exception) {
                status("file error: ${e.message}")
            }
        }

    private val editorResult =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            if (r.resultCode == RESULT_OK) {
                prefs().edit().putString("image_name", "from editor (converted)").apply()
            }
            refreshFromDisk("editor")
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_send)
        mac = intent.getStringExtra("mac") ?: run {
            finish()
            return
        }
        deviceLabel = findViewById(R.id.deviceLabel)
        fileInfo = findViewById(R.id.fileInfo)
        preview = findViewById(R.id.preview)
        sendButton = findViewById(R.id.sendButton)
        progress = findViewById(R.id.progress)
        status = findViewById(R.id.status)
        deviceLabel.text = "Device: $mac"
        findViewById<Button>(R.id.pickButton).setOnClickListener {
            pickFile.launch(arrayOf("*/*"))
        }
        findViewById<Button>(R.id.editorButton).setOnClickListener {
            editorResult.launch(Intent(this, EditorActivity::class.java))
        }
        sendButton.setOnClickListener { doSend() }
        findViewById<Button>(R.id.prevButton).setOnClickListener { finish() }
        refreshFromDisk("ready")
    }

    private fun refreshFromDisk(msg: String = "") {
        val f = curFile()
        if (f.exists() && f.length() == 120000L) {
            try {
                val name = prefs().getString("image_name", null)
                setImage(f.readBytes(), if (name != null) "icp: $name" else "icp ok: 120000 B")
            } catch (e: Exception) {
                setImage(null, "No file loaded")
            }
        } else {
            setImage(null, "No file loaded")
        }
        if (msg.isNotEmpty()) status(msg)
    }

    private fun setImage(data: ByteArray?, info: String) {
        imageBytes = data
        fileInfo.text = info
        if (data != null) {
            try {
                preview.setImageBitmap(Dither.previewPacked(data))
            } catch (e: Exception) {
                status("preview failed: ${e.message}")
            }
        } else {
            preview.setImageDrawable(null)
        }
        refreshSend()
    }

    private fun refreshSend() {
        sendButton.isEnabled = imageBytes != null
    }

    private fun status(s: String) {
        Log.d("InkcardSender", s)
        runOnUiThread { status.text = s }
    }

    private fun doSend() {
        val img = imageBytes ?: return
        sendButton.isEnabled = false
        progress.progress = 0
        status("sending ...")
        job?.cancel()
        job = scope.launch {
            val sender = BleSender(this@SendActivity)
            try {
                sender.scanAndConnect(mac, img, object : BleSender.Listener {
                    override fun onLog(s: String) = status(s)
                    override fun onProgress(sent: Int, total: Int) {
                        runOnUiThread { progress.progress = sent }
                        if (sent % 50 == 0) status("$sent/$total")
                    }
                    override fun onBattery(pct: Int) {
                        val key = "batt_$mac"
                        getSharedPreferences("inkcard", MODE_PRIVATE).edit().putInt(key, pct).apply()
                        runOnUiThread { deviceLabel.text = "Device: $mac (batt $pct%)" }
                    }
                })
                status("done")
            } catch (e: Exception) {
                status("failed: ${e.message}")
            } finally {
                sender.close()
                runOnUiThread { refreshSend() }
            }
        }
    }

    override fun onDestroy() {
        job?.cancel()
        super.onDestroy()
    }
}
