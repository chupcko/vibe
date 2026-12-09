package com.inkcard.sender

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.ListView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Screen 1: bluetooth status, scan, pick a card, Next. */
class MainActivity : AppCompatActivity() {

    private lateinit var btStatus: TextView
    private lateinit var enableBtButton: Button
    private lateinit var scanButton: Button
    private lateinit var deviceList: ListView
    private lateinit var selectedDevice: TextView
    private lateinit var nextButton: Button

    private var selectedMac: String? = null
    private var job: Job? = null
    private val scope = CoroutineScope(Dispatchers.IO)
    private val shown = LinkedHashMap<String, BleSender.ScanHit>()
    private val shownMacs = mutableListOf<String>()

    private val btReceiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            if (i.action == BluetoothAdapter.ACTION_STATE_CHANGED) updateBtStatus()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        btStatus = findViewById(R.id.btStatus)
        enableBtButton = findViewById(R.id.enableBtButton)
        scanButton = findViewById(R.id.scanButton)
        deviceList = findViewById(R.id.deviceList)
        selectedDevice = findViewById(R.id.selectedDevice)
        nextButton = findViewById(R.id.nextButton)
        registerReceiver(btReceiver, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED))
        updateBtStatus()

        enableBtButton.setOnClickListener {
            startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
        }
        scanButton.setOnClickListener {
            if (!ensurePermissions()) return@setOnClickListener
            if (!btOn()) {
                startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
                return@setOnClickListener
            }
            doScan()
        }
        selectedMac = getSharedPreferences("inkcard", MODE_PRIVATE).getString("mac", null)
        if (selectedMac != null) {
            selectedDevice.text = "Selected: $selectedMac"
            nextButton.isEnabled = true
        }
        deviceList.onItemClickListener =
            android.widget.AdapterView.OnItemClickListener { _, _, pos, _ ->
                selectDevice(shownMacs[pos])
            }
        nextButton.setOnClickListener {
            val mac = selectedMac ?: return@setOnClickListener
            val i = Intent(this, SendActivity::class.java)
            i.putExtra("mac", mac)
            startActivity(i)
        }
    }

    override fun onResume() {
        super.onResume()
        updateBtStatus()
    }

    override fun onDestroy() {
        try {
            unregisterReceiver(btReceiver)
        } catch (_: Exception) {
        }
        job?.cancel()
        probeJob?.cancel()
        super.onDestroy()
    }

    private var probeJob: Job? = null

    /** Select a card and read its params with a short probe connection. */
    private fun selectDevice(address: String) {
        if (probeJob?.isActive == true) return
        selectedMac = address
        getSharedPreferences("inkcard", MODE_PRIVATE).edit().putString("mac", address).apply()
        Log.d("InkcardSender", "selected $address")
        deviceList.isEnabled = false
        nextButton.isEnabled = false
        selectedDevice.text = "Selected: $address — reading ..."
        probeJob = scope.launch {
            val sender = BleSender(this@MainActivity)
            try {
                val info = sender.probe(address, object : BleSender.Listener {
                    override fun onLog(s: String) {
                        Log.d("InkcardSender", s)
                    }
                    override fun onProgress(s: Int, t: Int) {}
                    override fun onBattery(pct: Int) {}
                })
                getSharedPreferences("inkcard", MODE_PRIVATE).edit()
                    .putInt("batt_$address", info.battery).apply()
                withContext(Dispatchers.Main) {
                    selectedDevice.text =
                        "Selected: $address [${info.battery}% ${info.width}x${info.height}]"
                    nextButton.isEnabled = true
                    deviceList.isEnabled = true
                    renderScanList()
                }
            } catch (e: Exception) {
                Log.d("InkcardSender", "probe failed: ${e.message}")
                withContext(Dispatchers.Main) {
                    selectedDevice.text = "Selected: $address (read failed)"
                    nextButton.isEnabled = true
                    deviceList.isEnabled = true
                }
            } finally {
                sender.close()
            }
        }
    }

    private fun doScan() {
        job?.cancel()
        shown.clear()
        renderScanList()
        job = scope.launch {
            val sender = BleSender(this@MainActivity)
            try {
                val hits = sender.scanAll(object : BleSender.Listener {
                    override fun onLog(s: String) {
                        Log.d("InkcardSender", s)
                    }
                    override fun onProgress(s: Int, t: Int) {}
                }, onHit = { hit ->
                    runOnUiThread {
                        shown[hit.address] = hit
                        renderScanList()
                    }
                })
                Log.d("InkcardSender", "scan done: ${hits.size} device(s)")
                runOnUiThread {
                    renderScanList()
                    val cards = shown.values.filter { it.isCard() }
                    if (cards.size == 1 && selectedMac == null) {
                        selectDevice(cards[0].address)
                    } else if (cards.isEmpty()) {
                        selectedDevice.text = "No card found — is it awake?"
                    }
                }
            } catch (e: Exception) {
                Log.d("InkcardSender", "scan failed: ${e.message}")
            } finally {
                sender.close()
            }
        }
    }

    private fun renderScanList() {
        // Only cards (0xDD0A advertisers); stable insertion order.
        val ordered = shown.values.filter { it.isCard() }
        shownMacs.clear()
        shownMacs.addAll(ordered.map { it.address })
        val prefs = getSharedPreferences("inkcard", MODE_PRIVATE)
        deviceList.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_list_item_single_choice,
            ordered.map {
                val batt = prefs.getInt("batt_${it.address}", -1)
                val bs = if (batt >= 0) " [$batt%]" else ""
                "★ ${it.name ?: "?"}  ${it.address}  (${it.rssi} dBm)$bs"
            }
        )
        deviceList.choiceMode = ListView.CHOICE_MODE_SINGLE
        val pos = shownMacs.indexOf(selectedMac)
        if (pos >= 0) deviceList.setItemChecked(pos, true)
    }

    private fun perms(): Array<String> {
        return if (Build.VERSION.SDK_INT >= 31) {
            arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT
            )
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    private fun ensurePermissions(): Boolean {
        val missing = perms().filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, missing.toTypedArray(), 1)
            return false
        }
        return true
    }

    private fun btOn(): Boolean {
        val mgr = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        return mgr.adapter?.isEnabled == true
    }

    private fun updateBtStatus() {
        val on = btOn()
        btStatus.text = if (on) "BT: ON" else "BT: OFF"
        enableBtButton.isEnabled = !on
    }
}
