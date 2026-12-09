package com.inkcard.sender

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Ports send_inkcard.py to Android: MTU 517, discovery, conn priority
 * high (7.5 ms) then balanced (~45 ms), 2M PHY, CCCD subscribe,
 * START AC 00 00 CA, wait state, stream 500 x 240 B paced ~9 ms
 * with max 3 in flight, wait done, disconnect.
 * All blocking calls run on the caller's thread; callbacks arrive
 * on an internal handler thread.
 */
class BleSender(private val ctx: Context) {

    companion object {
        // Card's actual UUIDs (vendor-modified Nordic UART, note the "ca"):
        // svc 6e400001-b5a3-f393-e0a9-e50e24dcca9e, RX ...02, TX ...03.
        // Found by shape instead of hardcoding (see findNus).
        val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        val START = byteArrayOf(0xAC.toByte(), 0x00, 0x00, 0xCA.toByte())
        val STATE = byteArrayOf(
            0x91.toByte(), 0x00, 0x01, 0x04, 0x01, 0x90.toByte(), 0x02,
            0x58, 0x00, 0xF0.toByte(), 0x64, 0x19
        )
        val DONE = byteArrayOf(0x91.toByte(), 0x02, 0x00, 0x19)
        const val PACE_MS = 9L
        const val MAX_IN_FLIGHT = 3
    }

    interface Listener {
        fun onLog(s: String)
        fun onProgress(sent: Int, total: Int)
        fun onBattery(pct: Int) {}
    }

    private fun ByteArray.startsWith(prefix: ByteArray): Boolean {
        if (size < prefix.size) return false
        for (i in prefix.indices) if (this[i] != prefix[i]) return false
        return true
    }

    data class ScanHit(
        val name: String?,
        val address: String,
        var rssi: Int,
        var uuids: List<String> = emptyList()
    ) {
        fun isCard(): Boolean = uuids.any { it.startsWith("0000dd0a", ignoreCase = true) }
    }

    /** Scan all nearby LE devices, return name/address/RSSI list.
     *  onHit fires immediately per discovery for live UI updates. */
    @SuppressLint("MissingPermission")
    fun scanAll(
        listener: Listener,
        onHit: (ScanHit) -> Unit = {},
        timeoutMs: Long = 12000
    ): List<ScanHit> {
        val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val scanner = mgr.adapter?.bluetoothLeScanner
            ?: throw RuntimeException("no scanner (bluetooth off?)")
        val hits = java.util.concurrent.ConcurrentHashMap<String, ScanHit>()
        val cb = object : ScanCallback() {
            override fun onScanResult(ct: Int, r: ScanResult) {
                val a = r.device.address ?: return
                val uuids = r.scanRecord?.serviceUuids?.map { it.toString() } ?: emptyList()
                val h = hits[a]
                if (h == null) {
                    val hit = ScanHit(r.device.name ?: r.scanRecord?.deviceName, a, r.rssi, uuids)
                    hits[a] = hit
                    listener.onLog("found ${hit.name ?: "?"} $a (${r.rssi} dBm) card=${hit.isCard()}")
                    onHit(hit)
                } else {
                    h.rssi = r.rssi
                    if (h.uuids.isEmpty() && uuids.isNotEmpty()) h.uuids = uuids
                    onHit(h)
                }
            }

            override fun onBatchScanResults(results: List<ScanResult>) {
                results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
            }

            override fun onScanFailed(code: Int) {
                listener.onLog("scan failed: $code")
            }
        }
        try {
            scanner.startScan(null, ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                .build(), cb)
        } catch (e: SecurityException) {
            throw RuntimeException("scan needs permission: ${e.message}")
        }
        try {
            Thread.sleep(timeoutMs)
        } finally {
            try {
                scanner.stopScan(cb)
            } catch (_: Exception) {
            }
        }
        return hits.values.sortedByDescending { it.rssi }
    }

    private val handler = Handler(Looper.getMainLooper())
    private val events = LinkedBlockingQueue<ByteArray>()
    private var sent = 0
    private var acked = 0
    @Volatile private var pendingMtu = 0
    private var gatt: BluetoothGatt? = null
    private var rxChar: BluetoothGattCharacteristic? = null
    @Volatile private var failed: String? = null

    private var connectLatch = CountDownLatch(0)

    private val gattCb = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, st: Int) {
            if (st == BluetoothProfile.STATE_CONNECTED) {
                connectLatch.countDown()
                // small settle like the 0.5 s PHY wait in the Python sender
                handler.postDelayed({ safe { g.discoverServices() } }, 300)
            } else if (st == BluetoothProfile.STATE_DISCONNECTED) {
                failed = "disconnected"
                events.offer(byteArrayOf(0x00)) // wake waiters
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            events.offer(byteArrayOf(0x01))
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            val e = byteArrayOf(0x02, status.toByte())
            // stash mtu in the queue alongside (little payload, parsed by waiter)
            pendingMtu = mtu
            events.offer(e)
        }

        override fun onCharacteristicWrite(
            g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int
        ) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failed = "write failed status=$status"
            }
            synchronized(this@BleSender) {
                acked++
                (this@BleSender as java.lang.Object).notifyAll()
            }
        }

        override fun onDescriptorWrite(
            g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int
        ) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failed = "CCCD write failed status=$status"
            }
            events.offer(byteArrayOf(0x03, status.toByte()))
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt, c: BluetoothGattCharacteristic
        ) {
            events.offer(byteArrayOf(0x04) + c.value)
        }

        @Suppress("MissingPermission")
        override fun onPhyUpdate(g: BluetoothGatt, tx: Int, rx: Int, status: Int) {
            events.offer(byteArrayOf(0x05))
        }
    }

    private fun safe(b: () -> Unit) {
        try {
            b()
        } catch (e: SecurityException) {
            failed = "missing permission: ${e.message}"
        }
    }

    /** NUS shape: one characteristic writable both ways (RX, START uses
     *  write-with-response, chunks use write-without-response) and one
     *  notifiable with a CCCD (TX). Returns the pair, or null. */
    private fun findNus(
        g: BluetoothGatt,
        listener: Listener
    ): Pair<BluetoothGattCharacteristic, BluetoothGattCharacteristic>? {
        val w = BluetoothGattCharacteristic.PROPERTY_WRITE or
                BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE
        for (s in g.services ?: emptyList()) {
            var rx: BluetoothGattCharacteristic? = null
            var tx: BluetoothGattCharacteristic? = null
            for (c in s.characteristics) {
                if (c.properties and w == w) rx = c
                if (c.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0 &&
                    c.getDescriptor(CCCD) != null
                ) tx = c
            }
            listener.onLog("svc ${s.uuid} rx=${rx?.uuid} tx=${tx?.uuid}")
            if (rx != null && tx != null) return Pair(rx, tx)
        }
        return null
    }

    private fun take(kind: Byte, timeoutMs: Long, what: String): ByteArray {
        val deadline = System.currentTimeMillis() + timeoutMs
        val parked = ArrayDeque<ByteArray>()
        try {
            while (true) {
                failed?.let { throw RuntimeException(it) }
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) throw RuntimeException("timeout waiting for $what")
                val e = events.poll(left, TimeUnit.MILLISECONDS) ?: continue
                if (e[0] == 0.toByte()) throw RuntimeException("disconnected")
                if (e[0] == kind) return e
                parked.add(e)
            }
        } finally {
            parked.forEach { events.offer(it) }
        }
    }

    @SuppressLint("MissingPermission")
    fun send(mac: String, image: ByteArray, listener: Listener) {
        val chunks = ImagePack.chunks(image)
        val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter: BluetoothAdapter = mgr.adapter
            ?: throw RuntimeException("no bluetooth adapter")
        val device: BluetoothDevice = try {
            adapter.getRemoteDevice(mac)
        } catch (e: IllegalArgumentException) {
            throw RuntimeException("bad MAC: $mac")
        }

        listener.onLog("connecting $mac ...")
        connectLatch = CountDownLatch(1)
        gatt = device.connectGatt(ctx, false, gattCb, BluetoothDevice.TRANSPORT_LE)
        if (!connectLatch.await(30, TimeUnit.SECONDS)) {
            throw RuntimeException("connect timeout (is the card awake? phone BT off?)")
        }
        val g = gatt ?: throw RuntimeException("no gatt")
        listener.onLog("connected, discovering ...")
        g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
        take(0x01, 15000, "services")

        val all = g.services ?: emptyList()
        listener.onLog("discovered ${all.size} service(s)")
        for (s in all) {
            listener.onLog("svc ${s.uuid}")
            for (c in s.characteristics) listener.onLog("  char ${c.uuid}")
        }
        val (rx, tx) = findNus(g, listener) ?: throw RuntimeException("no NUS-shaped service")
        rxChar = rx
        val txChar = tx

        listener.onLog("MTU 517 ...")
        if (!g.requestMtu(517)) throw RuntimeException("MTU request rejected")
        val mtuEv = take(0x02, 8000, "MTU")
        if (mtuEv[1] != 0.toByte()) throw RuntimeException("MTU failed status=${mtuEv[1]}")
        listener.onLog("MTU = ${pendingMtu}")
        if (pendingMtu < 247) throw RuntimeException("MTU too small: ${pendingMtu}")

        // recipe: balanced priority (~45 ms) + 2M PHY for streaming
        g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_BALANCED)
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                g.setPreferredPhy(
                    BluetoothDevice.PHY_LE_2M, BluetoothDevice.PHY_LE_2M,
                    BluetoothDevice.PHY_OPTION_NO_PREFERRED
                )
            } catch (e: Exception) {
                listener.onLog("PHY 2M not available: ${e.message}")
            }
        }
        Thread.sleep(500) // phone waits out the PHY switch before CCCD

        listener.onLog("subscribe CCCD ...")
        g.setCharacteristicNotification(txChar, true)
        val cccd = txChar.getDescriptor(CCCD) ?: throw RuntimeException("no CCCD")
        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        if (!g.writeDescriptor(cccd)) throw RuntimeException("CCCD write rejected")
        take(0x03, 8000, "CCCD write")

        listener.onLog("START AC 00 00 CA ...")
        val writeBase = acked
        rxChar!!.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
        rxChar!!.value = START
        if (!g.writeCharacteristic(rxChar)) throw RuntimeException("START write rejected")
        waitWriteAck(writeBase)
        val state = waitNotify(8000, "state")
        // Layout: 91 00 01 04 | width-BE | height-BE | chunk-BE | battery | tail.
        // Byte 10 is the battery level (100, 99, ...), so match the fixed
        // prefix only, not the whole 12 bytes.
        if (state.size != 12 || !state.startsWith(byteArrayOf(0x91.toByte(), 0x00, 0x01, 0x04))) {
            throw RuntimeException("unexpected state: ${state.joinToString(" ") { "%02x".format(it) }}")
        }
        val sw = ((state[4].toInt() and 0xFF) shl 8) or (state[5].toInt() and 0xFF)
        val sh = ((state[6].toInt() and 0xFF) shl 8) or (state[7].toInt() and 0xFF)
        val chunk = ((state[8].toInt() and 0xFF) shl 8) or (state[9].toInt() and 0xFF)
        val battery = state[10].toInt() and 0xFF
        listener.onLog(ImagePack.stateLog(sw, sh, chunk, battery, state[11]))
        listener.onBattery(battery)

        rxChar!!.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        for ((seq, ch) in chunks.withIndex()) {
            failed?.let { throw RuntimeException(it) }
            // value only: stack adds opcode + handle itself
            val cmd = ByteArray(4 + 240) // AC 02 seqHi seqLo + 240 B
            cmd[0] = 0xAC.toByte()
            cmd[1] = 0x02
            cmd[2] = (seq shr 8).toByte()
            cmd[3] = (seq and 0xFF).toByte()
            System.arraycopy(ch, 0, cmd, 4, 240)
            synchronized(this) {
                while (sent - acked >= MAX_IN_FLIGHT) {
                    (this as java.lang.Object).wait(50)
                    failed?.let { throw RuntimeException(it) }
                }
            }
            rxChar!!.value = cmd
            // The stack returns false while busy: wait for a completion
            // and retry the same chunk instead of advancing.
            var tries = 0
            while (!g.writeCharacteristic(rxChar)) {
                synchronized(this) {
                    val base = acked
                    val deadline = System.currentTimeMillis() + 2000
                    while (acked <= base) {
                        failed?.let { throw RuntimeException(it) }
                        val left = deadline - System.currentTimeMillis()
                        if (left <= 0) break
                        (this as java.lang.Object).wait(left)
                    }
                }
                failed?.let { throw RuntimeException(it) }
                if (++tries > 20) throw RuntimeException("chunk $seq rejected repeatedly")
            }
            synchronized(this) { sent++ }
            if (seq % 50 == 0) listener.onProgress(seq, chunks.size)
            Thread.sleep(PACE_MS)
        }
        listener.onProgress(chunks.size, chunks.size)
        val done = waitNotify(30000, "done")
        if (done.size != 4 || !done.startsWith(byteArrayOf(0x91.toByte(), 0x02))) {
            throw RuntimeException("unexpected done: ${done.joinToString(" ") { "%02x".format(it) }}")
        }
        listener.onLog("done, disconnecting")
        try {
            g.disconnect()
        } catch (_: Exception) {
        }
    }

    private fun waitWriteAck(base: Int) {
        val deadline = System.currentTimeMillis() + 8000
        synchronized(this) {
            while (acked <= base) {
                failed?.let { throw RuntimeException(it) }
                val left = deadline - System.currentTimeMillis()
                if (left <= 0) throw RuntimeException("no write response")
                (this as java.lang.Object).wait(left)
            }
        }
    }

    private fun waitNotify(timeoutMs: Long, what: String): ByteArray {
        val n = take(0x04, timeoutMs, what)
        return n.copyOfRange(1, n.size)
    }

    @SuppressLint("MissingPermission")
    fun close() {
        try {
            gatt?.close()
        } catch (_: Exception) {
        }
        gatt = null
    }

    data class CardInfo(val battery: Int, val width: Int, val height: Int, val chunk: Int)

    /** Short probe connection: MTU, discover, CCCD, START, read the state
     *  notify (resolution, chunk size, battery), hang up. No image sent. */
    @SuppressLint("MissingPermission")
    fun probe(mac: String, listener: Listener): CardInfo {
        val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter = mgr.adapter ?: throw RuntimeException("no bluetooth adapter")
        val device: BluetoothDevice = try {
            adapter.getRemoteDevice(mac)
        } catch (e: IllegalArgumentException) {
            throw RuntimeException("bad MAC: $mac")
        }
        listener.onLog("probing $mac ...")
        connectLatch = CountDownLatch(1)
        gatt = device.connectGatt(ctx, false, gattCb, BluetoothDevice.TRANSPORT_LE)
        if (!connectLatch.await(30, TimeUnit.SECONDS)) throw RuntimeException("connect timeout")
        val g = gatt ?: throw RuntimeException("no gatt")
        try {
            g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
            take(0x01, 15000, "services")
            if (!g.requestMtu(517)) throw RuntimeException("MTU request rejected")
            val mtuEv = take(0x02, 8000, "MTU")
            if (mtuEv[1] != 0.toByte()) throw RuntimeException("MTU failed")
            val (rx, tx) = findNus(g, listener) ?: throw RuntimeException("no NUS-shaped service")
            g.setCharacteristicNotification(tx, true)
            val cccd = tx.getDescriptor(CCCD) ?: throw RuntimeException("no CCCD")
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            if (!g.writeDescriptor(cccd)) throw RuntimeException("CCCD write rejected")
            take(0x03, 8000, "CCCD write")
            val writeBase = acked
            rx.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
            rx.value = START
            if (!g.writeCharacteristic(rx)) throw RuntimeException("START write rejected")
            waitWriteAck(writeBase)
            val state = waitNotify(8000, "state")
            if (state.size != 12 || !state.startsWith(byteArrayOf(0x91.toByte(), 0x00, 0x01, 0x04))) {
                throw RuntimeException("unexpected state: ${state.joinToString(" ") { "%02x".format(it) }}")
            }
            val w = ((state[4].toInt() and 0xFF) shl 8) or (state[5].toInt() and 0xFF)
            val h = ((state[6].toInt() and 0xFF) shl 8) or (state[7].toInt() and 0xFF)
            val ch = ((state[8].toInt() and 0xFF) shl 8) or (state[9].toInt() and 0xFF)
            val batt = state[10].toInt() and 0xFF
            listener.onLog("card: ${w}x${h} chunk=$ch battery=$batt%")
            listener.onBattery(batt)
            return CardInfo(batt, w, h, ch)
        } finally {
            try {
                g.disconnect()
            } catch (_: Exception) {
            }
            close()
        }
    }

    @SuppressLint("MissingPermission")
    fun scanAndConnect(
        mac: String,
        image: ByteArray,
        listener: Listener,
        timeoutS: Long = 25
    ) {
        // Direct connect by MAC is enough (card advertises alone);
        // scanning first only to wake the stack like the phone does.
        val mgr = ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val scanner = mgr.adapter.bluetoothLeScanner
            ?: throw RuntimeException("no LE scanner (bluetooth off?)")
        val filter = ScanFilter.Builder()
            .setServiceUuid(ParcelUuid(UUID.fromString("0000dd0a-0000-1000-8000-00805f9b34fb")))
            .build()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        listener.onLog("scanning for Inkcard ...")
        val found = CountDownLatch(1)
        val cb = object : ScanCallback() {
            override fun onScanResult(ct: Int, r: ScanResult) {
                if (r.device.address.equals(mac, ignoreCase = true)) {
                    found.countDown()
                }
            }
        }
        try {
            scanner.startScan(listOf(filter), settings, cb)
            found.await(timeoutS, TimeUnit.SECONDS)
        } catch (e: SecurityException) {
            throw RuntimeException("scan needs permission: ${e.message}")
        } finally {
            try {
                scanner.stopScan(cb)
            } catch (_: Exception) {
            }
        }
        send(mac, image, listener)
    }
}
