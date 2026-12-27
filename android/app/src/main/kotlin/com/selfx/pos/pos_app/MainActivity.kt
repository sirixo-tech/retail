package com.selfx.pos.pos_app

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.display.DisplayManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.InputDevice
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.PI
import kotlin.math.sin

/**
 * SelfX POS Native Android Hardware & OS Bridge:
 *  - MethodChannel `com.selfx.pos/hardware`
 *  - EventChannel  `com.selfx.pos/hardware_events`
 *
 * Dedicated single-thread executors isolate printing, weighing scale reads,
 * audio chimes, and Bluetooth discovery so no peripheral ever blocks another.
 */
class MainActivity : FlutterActivity() {
    companion object {
        private const val CHANNEL = "com.selfx.pos/hardware"
        private const val EVENT_CHANNEL = "com.selfx.pos/hardware_events"
        private const val ACTION_USB_PERMISSION = "com.selfx.pos.USB_PERMISSION"
        private const val REQ_BT_PERMS = 4012
        private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    }

    private val printExecutor = Executors.newSingleThreadExecutor()
    private val scaleExecutor = Executors.newSingleThreadExecutor()
    private val soundExecutor = Executors.newSingleThreadExecutor()
    private val discoveryExecutor = Executors.newSingleThreadExecutor()

    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile
    private var hardwareEventSink: EventChannel.EventSink? = null
    private var hotPlugReceiverRegistered = false
    private var displayListenerRegistered = false

    private var customerPresentation: CustomerPresentation? = null
    private var presentationDisplayId: Int = -1
    private var pendingPermissionResult: MethodChannel.Result? = null

    private val hotPlugReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val action = intent?.action ?: return
            when (action) {
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> {
                    val dev = getParcelableExtraCompat(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    emitHardwareEvent("attached", "usb", dev?.productName ?: dev?.deviceName)
                }
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    val dev = getParcelableExtraCompat(intent, UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
                    emitHardwareEvent("detached", "usb", dev?.productName ?: dev?.deviceName)
                }
                BluetoothDevice.ACTION_ACL_CONNECTED -> {
                    val dev = getParcelableExtraCompat(intent, BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    emitHardwareEvent("attached", "bluetooth", safeBluetoothName(dev))
                }
                BluetoothDevice.ACTION_ACL_DISCONNECTED -> {
                    val dev = getParcelableExtraCompat(intent, BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    emitHardwareEvent("detached", "bluetooth", safeBluetoothName(dev))
                }
                BluetoothAdapter.ACTION_STATE_CHANGED -> {
                    emitHardwareEvent("changed", "bluetooth", null)
                }
            }
        }
    }

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) {
            emitHardwareEvent("attached", "display", "display-$displayId")
        }

        override fun onDisplayRemoved(displayId: Int) {
            if (displayId == presentationDisplayId) {
                dismissCustomerPresentation()
            }
            emitHardwareEvent("detached", "display", "display-$displayId")
        }

        override fun onDisplayChanged(displayId: Int) {
            emitHardwareEvent("changed", "display", "display-$displayId")
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        registerHotPlugMonitors()

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, EVENT_CHANNEL)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    hardwareEventSink = events
                }

                override fun onCancel(arguments: Any?) {
                    hardwareEventSink = null
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "requestHardwarePermissions" -> {
                        requestHardwarePermissionsAsync(result)
                    }
                    "listUsbPrinters" -> {
                        try {
                            result.success(listUsbPrinters())
                        } catch (e: Exception) {
                            result.error("USB_LIST_ERROR", e.message, null)
                        }
                    }
                    "printUsb", "writeRawPrinter" -> {
                        val deviceName = call.argument<String>("deviceName")
                            ?: call.argument<String>("printerName")
                            ?: ""
                        val bytes = call.argument<ByteArray>("bytes")
                        if (bytes == null || bytes.isEmpty()) {
                            result.error("INVALID_BYTES", "Empty ESC/POS payload", null)
                            return@setMethodCallHandler
                        }
                        printExecutor.execute {
                            try {
                                printUsb(deviceName, bytes)
                                runOnUiThread { result.success(true) }
                            } catch (e: Exception) {
                                runOnUiThread { result.error("USB_PRINT_ERROR", e.message, null) }
                            }
                        }
                    }
                    "listBluetoothPrinters" -> {
                        val discoverUnpaired = call.argument<Boolean>("discoverUnpaired") ?: true
                        discoveryExecutor.execute {
                            try {
                                val devices = listBluetoothPrinters(discoverUnpaired)
                                runOnUiThread { result.success(devices) }
                            } catch (e: Exception) {
                                runOnUiThread { result.error("BT_LIST_ERROR", e.message, null) }
                            }
                        }
                    }
                    "printBluetooth" -> {
                        val address = call.argument<String>("address") ?: ""
                        val bytes = call.argument<ByteArray>("bytes")
                        if (address.isBlank() || bytes == null || bytes.isEmpty()) {
                            result.error("INVALID_ARGS", "Bluetooth address and ESC/POS bytes required", null)
                            return@setMethodCallHandler
                        }
                        printExecutor.execute {
                            try {
                                printBluetooth(address, bytes)
                                runOnUiThread { result.success(true) }
                            } catch (e: Exception) {
                                runOnUiThread { result.error("BT_PRINT_ERROR", e.message, null) }
                            }
                        }
                    }
                    "playSound" -> {
                        val effect = call.argument<String>("effect") ?: "cartAdd"
                        val vol = (call.argument<Double>("volume") ?: 0.75).toFloat().coerceIn(0.05f, 1.0f)
                        soundExecutor.execute {
                            try {
                                playPosTone(effect, vol)
                            } catch (_: Exception) {
                            }
                        }
                        result.success(true)
                    }
                    "playBeep" -> {
                        val effect = call.argument<String>("effect")
                        val durationMs = (call.argument<Int>("durationMs") ?: 70).coerceIn(20, 1500)
                        val vol = (call.argument<Double>("volume") ?: 0.8).toFloat().coerceIn(0.05f, 1.0f)
                        soundExecutor.execute {
                            try {
                                playToneGeneratorBeep(effect ?: "cartAdd", durationMs, vol)
                            } catch (_: Exception) {
                            }
                        }
                        result.success(true)
                    }
                    "listHidScanners" -> {
                        try {
                            result.success(listHidScanners())
                        } catch (e: Exception) {
                            result.error("HID_LIST_ERROR", e.message, null)
                        }
                    }
                    "listSerialScales", "listSerialPorts" -> {
                        try {
                            result.success(listSerialScales())
                        } catch (e: Exception) {
                            result.error("SCALE_LIST_ERROR", e.message, null)
                        }
                    }
                    "openSerialScale", "closeSerialScale" -> {
                        result.success(true)
                    }
                    "readUsbSerialLine", "readSerialWeight" -> {
                        val deviceName = call.argument<String>("deviceName")
                            ?: call.argument<String>("port")
                            ?: ""
                        val reqCmd = call.argument<String>("command") ?: ""
                        scaleExecutor.execute {
                            try {
                                val line = readUsbSerialLine(deviceName, reqCmd)
                                runOnUiThread { result.success(line) }
                            } catch (e: Exception) {
                                runOnUiThread { result.error("SCALE_READ_ERROR", e.message, null) }
                            }
                        }
                    }
                    "listDisplays", "listExternalDisplays" -> {
                        try {
                            result.success(listDisplays())
                        } catch (e: Exception) {
                            result.error("DISPLAY_LIST_ERROR", e.message, null)
                        }
                    }
                    "showCfdPayload" -> {
                        @Suppress("UNCHECKED_CAST")
                        val payload = call.argument<Map<String, Any?>>("payload")
                            ?: (call.arguments as? Map<String, Any?>)
                            ?: emptyMap()
                        runOnUiThread {
                            try {
                                val shown = showCfdOnSecondaryDisplay(payload)
                                result.success(shown)
                            } catch (e: Exception) {
                                result.error("CFD_SHOW_ERROR", e.message, null)
                            }
                        }
                    }
                    "dismissCfd" -> {
                        runOnUiThread {
                            dismissCustomerPresentation()
                            result.success(true)
                        }
                    }
                    "getAutoStart" -> {
                        val prefs = getSharedPreferences(BootReceiver.PREFS_NAME, Context.MODE_PRIVATE)
                        result.success(prefs.getBoolean(BootReceiver.PREF_KEY_AUTO_START, false))
                    }
                    "setAutoStart" -> {
                        val enabled = call.argument<Boolean>("enabled") ?: false
                        val prefs = getSharedPreferences(BootReceiver.PREFS_NAME, Context.MODE_PRIVATE)
                        prefs.edit().putBoolean(BootReceiver.PREF_KEY_AUTO_START, enabled).apply()
                        result.success(enabled)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onDestroy() {
        pendingPermissionResult?.let {
            try {
                it.success(false)
            } catch (_: Exception) {
            }
        }
        pendingPermissionResult = null
        unregisterHotPlugMonitors()
        dismissCustomerPresentation()
        hardwareEventSink = null
        printExecutor.shutdownNow()
        scaleExecutor.shutdownNow()
        soundExecutor.shutdownNow()
        discoveryExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun registerHotPlugMonitors() {
        if (!hotPlugReceiverRegistered) {
            val filter = IntentFilter().apply {
                addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
                addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
                addAction(BluetoothDevice.ACTION_ACL_CONNECTED)
                addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
                addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(hotPlugReceiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(hotPlugReceiver, filter)
            }
            hotPlugReceiverRegistered = true
        }
        if (!displayListenerRegistered) {
            val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
            dm.registerDisplayListener(displayListener, mainHandler)
            displayListenerRegistered = true
        }
    }

    private fun unregisterHotPlugMonitors() {
        if (hotPlugReceiverRegistered) {
            try {
                unregisterReceiver(hotPlugReceiver)
            } catch (_: Exception) {
            }
            hotPlugReceiverRegistered = false
        }
        if (displayListenerRegistered) {
            try {
                val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
                dm.unregisterDisplayListener(displayListener)
            } catch (_: Exception) {
            }
            displayListenerRegistered = false
        }
    }

    private fun emitHardwareEvent(event: String, transport: String, deviceName: String?) {
        val payload = mapOf(
            "type" to "hardware_changed",
            "event" to event,
            "transport" to transport,
            "deviceName" to (deviceName ?: ""),
            "platform" to "android",
            "timestampMs" to System.currentTimeMillis(),
        )
        runOnUiThread {
            try {
                hardwareEventSink?.success(payload)
            } catch (_: Exception) {
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun <T> getParcelableExtraCompat(intent: Intent, key: String, clazz: Class<T>): T? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(key, clazz)
        } else {
            intent.getParcelableExtra(key)
        }
    }

    @SuppressLint("MissingPermission")
    private fun safeBluetoothName(device: BluetoothDevice?): String? {
        if (device == null) return null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            return device.address
        }
        return try {
            device.name ?: device.address
        } catch (_: Exception) {
            null
        }
    }

    private fun missingHardwarePermissions(): List<String> {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT)
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_SCAN)
            }
        } else {
            // Android <=11 (API <=30) requires ACCESS_FINE_LOCATION for Bluetooth discovery (F-37).
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
            }
        }
        return needed
    }

    private fun requestHardwarePermissionsAsync(result: MethodChannel.Result) {
        val needed = missingHardwarePermissions()
        if (needed.isEmpty()) {
            result.success(true)
            return
        }
        pendingPermissionResult?.let { previous ->
            try {
                previous.success(false)
            } catch (_: Exception) {
            }
        }
        pendingPermissionResult = result
        ActivityCompat.requestPermissions(this, needed.toTypedArray(), REQ_BT_PERMS)
    }

    private fun requestBluetoothPermissionsIfNeeded() {
        val needed = missingHardwarePermissions()
        if (needed.isNotEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toTypedArray(), REQ_BT_PERMS)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_BT_PERMS) {
            val pending = pendingPermissionResult
            pendingPermissionResult = null
            val allGranted = grantResults.isNotEmpty() &&
                grantResults.all { it == PackageManager.PERMISSION_GRANTED }
            pending?.success(allGranted)
        }
    }

    private fun hasBluetoothScanPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun safeUsbProductName(device: UsbDevice, fallback: String = "USB Thermal Printer"): String {
        return try {
            device.productName?.takeIf { it.isNotBlank() }?.trim() ?: fallback
        } catch (_: SecurityException) {
            fallback
        } catch (_: Exception) {
            fallback
        }
    }

    private fun safeUsbManufacturerName(device: UsbDevice, fallback: String = "USB"): String {
        return try {
            device.manufacturerName?.takeIf { it.isNotBlank() }?.trim() ?: fallback
        } catch (_: SecurityException) {
            fallback
        } catch (_: Exception) {
            fallback
        }
    }

    private fun listUsbPrinters(): List<Map<String, Any?>> {
        val usbManager = getSystemService(Context.USB_SERVICE) as? UsbManager ?: return emptyList()
        val list = mutableListOf<Map<String, Any?>>()
        val devices = try {
            usbManager.deviceList.values
        } catch (_: Exception) {
            return emptyList()
        }
        for (device in devices) {
            try {
                var hasBulkOut = false
                var isPrinterClass = device.deviceClass == UsbConstants.USB_CLASS_PRINTER
                for (i in 0 until device.interfaceCount) {
                    val iface = device.getInterface(i)
                    if (iface.interfaceClass == UsbConstants.USB_CLASS_PRINTER) {
                        isPrinterClass = true
                    }
                    for (e in 0 until iface.endpointCount) {
                        val ep = iface.getEndpoint(e)
                        if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK && ep.direction == UsbConstants.USB_DIR_OUT) {
                            hasBulkOut = true
                        }
                    }
                }
                if (isPrinterClass || hasBulkOut) {
                    val label = safeUsbProductName(device)
                    val mfg = safeUsbManufacturerName(device)
                    val hasPerm = try {
                        usbManager.hasPermission(device)
                    } catch (_: Exception) {
                        false
                    }
                    val deviceName = try {
                        device.deviceName ?: ""
                    } catch (_: Exception) {
                        ""
                    }
                    list.add(
                        mapOf(
                            "name" to "$label (${String.format("%04X:%04X", device.vendorId, device.productId)})",
                            "id" to deviceName,
                            "port" to deviceName,
                            "driver" to if (isPrinterClass) "USB Printer Class" else "USB Bulk",
                            "detail" to "$mfg · ${if (isPrinterClass) "ESC/POS Printer" else "USB Bulk Device"}",
                            "isOnline" to true,
                            "connected" to hasPerm,
                        )
                    )
                }
            } catch (_: Exception) {
                // Skip unreadable USB node without crashing enumeration of other devices.
            }
        }
        return list
    }

    private fun requestUsbPermissionSync(usbManager: UsbManager, device: UsbDevice): Boolean {
        if (usbManager.hasPermission(device)) return true

        val latch = CountDownLatch(1)
        val granted = AtomicBoolean(false)
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action == ACTION_USB_PERMISSION) {
                    val ok = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false)
                    granted.set(ok || usbManager.hasPermission(device))
                    latch.countDown()
                }
            }
        }

        val filter = IntentFilter(ACTION_USB_PERMISSION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // RECEIVER_EXPORTED is required on Android 13/14/15 so system_server USB
            // permission broadcasts are reliably delivered across OEM ROMs.
            registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("DEPRECATION")
            registerReceiver(receiver, filter)
        }

        return try {
            val intent = Intent(ACTION_USB_PERMISSION).setPackage(packageName)
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pi = PendingIntent.getBroadcast(this, device.deviceId, intent, flags)
            runOnUiThread { usbManager.requestPermission(device, pi) }
            latch.await(15, TimeUnit.SECONDS)
            granted.get() || usbManager.hasPermission(device)
        } finally {
            try {
                unregisterReceiver(receiver)
            } catch (_: Exception) {
            }
        }
    }

    private fun printUsb(targetDeviceName: String, bytes: ByteArray) {
        val usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        val device: UsbDevice = usbManager.deviceList.values.firstOrNull {
            targetDeviceName.isNotBlank() &&
                (it.deviceName == targetDeviceName || safeUsbProductName(it, "") == targetDeviceName)
        } ?: usbManager.deviceList.values.firstOrNull { dev ->
            (0 until dev.interfaceCount).any {
                dev.getInterface(it).interfaceClass == UsbConstants.USB_CLASS_PRINTER
            }
        } ?: usbManager.deviceList.values.firstOrNull { dev ->
            (0 until dev.interfaceCount).any { i ->
                val iface = dev.getInterface(i)
                (0 until iface.endpointCount).any { e ->
                    val ep = iface.getEndpoint(e)
                    ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK &&
                        ep.direction == UsbConstants.USB_DIR_OUT
                }
            }
        } ?: throw IllegalStateException(
            "No USB thermal printer connected. Plug in a USB OTG printer and scan again."
        )

        if (!requestUsbPermissionSync(usbManager, device)) {
            throw IllegalStateException(
                "USB printer permission was denied. Tap Allow on the Android USB prompt and retry."
            )
        }

        var chosenIface: UsbInterface? = null
        var bulkOut: UsbEndpoint? = null
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            if (iface.interfaceClass != UsbConstants.USB_CLASS_PRINTER) continue
            for (e in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK &&
                    ep.direction == UsbConstants.USB_DIR_OUT
                ) {
                    chosenIface = iface
                    bulkOut = ep
                    break
                }
            }
            if (bulkOut != null) break
        }
        if (bulkOut == null) {
            for (i in 0 until device.interfaceCount) {
                val iface = device.getInterface(i)
                for (e in 0 until iface.endpointCount) {
                    val ep = iface.getEndpoint(e)
                    if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK &&
                        ep.direction == UsbConstants.USB_DIR_OUT
                    ) {
                        chosenIface = iface
                        bulkOut = ep
                        break
                    }
                }
                if (bulkOut != null) break
            }
        }

        val iface = chosenIface
            ?: throw IllegalStateException("USB printer interface does not expose a Bulk OUT endpoint.")
        val endpoint = bulkOut
            ?: throw IllegalStateException("USB printer Bulk OUT endpoint not found.")
        val conn = usbManager.openDevice(device)
            ?: throw IllegalStateException("Unable to open USB printer connection.")
        try {
            if (!conn.claimInterface(iface, true)) {
                throw IllegalStateException("Unable to claim USB printer interface.")
            }
            val chunkSize = 16384
            var offset = 0
            var consecutiveFailures = 0
            while (offset < bytes.size) {
                val len = minOf(chunkSize, bytes.size - offset)
                val chunk = bytes.copyOfRange(offset, offset + len)
                val written = conn.bulkTransfer(endpoint, chunk, len, 5000)
                if (written <= 0) {
                    consecutiveFailures++
                    if (consecutiveFailures > 3) {
                        throw IllegalStateException(
                            "USB bulk transfer failed at byte $offset/${bytes.size} (written=$written)."
                        )
                    }
                    Thread.sleep(50L * consecutiveFailures)
                    continue
                }
                consecutiveFailures = 0
                offset += written
            }
        } finally {
            conn.releaseInterface(iface)
            conn.close()
        }
    }

    @SuppressLint("MissingPermission")
    private fun listBluetoothPrinters(discoverUnpaired: Boolean): List<Map<String, Any?>> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            requestBluetoothPermissionsIfNeeded()
            throw IllegalStateException("Bluetooth Connect permission required. Grant permission and tap Scan Bluetooth again.")
        }
        val btManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter: BluetoothAdapter = btManager.adapter
            ?: throw IllegalStateException("Bluetooth hardware is not available on this device.")
        if (!adapter.isEnabled) {
            throw IllegalStateException("Bluetooth is turned off. Turn on Bluetooth in Android Settings and retry.")
        }

        val results = ConcurrentHashMap<String, Map<String, Any?>>()
        for (dev in adapter.bondedDevices) {
            val addr = dev.address ?: continue
            results[addr] = mapOf(
                "name" to (dev.name ?: "Bluetooth Printer"),
                "id" to addr,
                "detail" to "Paired BT · $addr",
                "paired" to true,
                "connected" to true,
            )
        }

        if (discoverUnpaired && hasBluetoothScanPermission()) {
            val latch = CountDownLatch(1)
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(context: Context?, intent: Intent?) {
                    when (intent?.action) {
                        BluetoothDevice.ACTION_FOUND -> {
                            val dev = getParcelableExtraCompat(intent, BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                            val addr = dev?.address ?: return
                            if (!results.containsKey(addr)) {
                                val devName = try {
                                    dev.name
                                } catch (_: Exception) {
                                    null
                                }
                                if (!devName.isNullOrBlank()) {
                                    results[addr] = mapOf(
                                        "name" to devName,
                                        "id" to addr,
                                        "detail" to "Unpaired Nearby BT · $addr",
                                        "paired" to false,
                                        "connected" to false,
                                    )
                                }
                            }
                        }
                        BluetoothAdapter.ACTION_DISCOVERY_FINISHED -> {
                            latch.countDown()
                        }
                    }
                }
            }
            val filter = IntentFilter().apply {
                addAction(BluetoothDevice.ACTION_FOUND)
                addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(receiver, filter)
            }
            try {
                if (adapter.isDiscovering) {
                    adapter.cancelDiscovery()
                }
                if (adapter.startDiscovery()) {
                    latch.await(3500, TimeUnit.MILLISECONDS)
                }
            } catch (_: Exception) {
            } finally {
                try {
                    if (adapter.isDiscovering) adapter.cancelDiscovery()
                } catch (_: Exception) {
                }
                try {
                    unregisterReceiver(receiver)
                } catch (_: Exception) {
                }
            }
        }

        return results.values.sortedByDescending { it["paired"] == true }
    }

    @SuppressLint("MissingPermission")
    private fun printBluetooth(address: String, bytes: ByteArray) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
        ) {
            requestBluetoothPermissionsIfNeeded()
            throw IllegalStateException("Bluetooth Connect permission required.")
        }
        val btManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter = btManager.adapter
            ?: throw IllegalStateException("Bluetooth not available on this device.")
        if (!adapter.isEnabled) {
            throw IllegalStateException("Bluetooth is disabled.")
        }
        val device = adapter.getRemoteDevice(address)
        try {
            if (adapter.isDiscovering) {
                adapter.cancelDiscovery()
            }
        } catch (_: Exception) {
        }

        var socket: BluetoothSocket? = null
        var lastConnectError: Exception? = null

        // 1. Primary: Secure RFCOMM SPP socket
        try {
            val secure = device.createRfcommSocketToServiceRecord(SPP_UUID)
            secure.connect()
            socket = secure
        } catch (secureErr: Exception) {
            lastConnectError = secureErr
            try {
                socket?.close()
            } catch (_: Exception) {
            }
            socket = null
        }

        // 2. Fallback: Insecure RFCOMM SPP socket (essential for many thermal printers)
        if (socket == null) {
            try {
                val insecure = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID)
                insecure.connect()
                socket = insecure
            } catch (insecureErr: Exception) {
                throw IOException(
                    "Bluetooth SPP connection failed for $address " +
                        "(secure: ${lastConnectError?.message}; insecure: ${insecureErr.message})",
                    insecureErr,
                )
            }
        }

        try {
            val out = socket.outputStream
            var offset = 0
            val chunkSize = 1024
            while (offset < bytes.size) {
                val len = minOf(chunkSize, bytes.size - offset)
                out.write(bytes, offset, len)
                out.flush()
                offset += len
            }
            Thread.sleep(150)
        } finally {
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun playToneGeneratorBeep(effect: String, durationMs: Int, volume: Float) {
        val volPct = (volume * 100f).toInt().coerceIn(10, 100)
        val toneType = when (effect) {
            "scanBeep" -> ToneGenerator.TONE_PROP_BEEP
            "cartAdd" -> ToneGenerator.TONE_PROP_ACK
            "paymentSuccess" -> ToneGenerator.TONE_PROP_BEEP2
            "newOrderChime" -> ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD
            "errorBuzz" -> ToneGenerator.TONE_PROP_NACK
            else -> ToneGenerator.TONE_PROP_BEEP
        }
        val tg = ToneGenerator(AudioManager.STREAM_MUSIC, volPct)
        try {
            tg.startTone(toneType, durationMs)
            Thread.sleep(durationMs.toLong() + 30L)
        } finally {
            try {
                tg.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun playPosTone(effect: String, volume: Float) {
        try {
            playSynthesizedChime(effect, volume)
        } catch (_: Exception) {
            playToneGeneratorBeep(effect, 120, volume)
        }
    }

    private fun playSynthesizedChime(effect: String, volume: Float) {
        val notes: List<Pair<Double, Int>> = when (effect) {
            "scanBeep" -> listOf(1760.0 to 70, 2093.0 to 70)
            "cartAdd" -> listOf(784.0 to 55, 1046.5 to 70)
            "paymentSuccess" -> listOf(523.25 to 90, 659.25 to 90, 783.99 to 100, 1046.5 to 170)
            "newOrderChime" -> listOf(880.0 to 120, 1174.66 to 170, 880.0 to 120, 1318.5 to 200)
            "errorBuzz" -> listOf(260.0 to 110, 190.0 to 150)
            else -> listOf(960.0 to 60)
        }
        val sampleRate = 22050
        val totalSamples = notes.sumOf { (sampleRate * it.second) / 1000 }
        val pcm = ShortArray(totalSamples)
        var cursor = 0
        for ((freq, durMs) in notes) {
            val count = (sampleRate * durMs) / 1000
            for (i in 0 until count) {
                val env = when {
                    i < 120 -> i / 120.0
                    i > count - 200 -> ((count - i).coerceAtLeast(0)) / 200.0
                    else -> 1.0
                }
                val sample = sin(2.0 * PI * freq * i / sampleRate) * env * volume * 18000.0
                if (cursor < pcm.size) {
                    pcm[cursor++] = sample.toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                }
            }
        }
        val minBuf = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(pcm.size * 2)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setBufferSizeInBytes(minBuf)
            .setTransferMode(AudioTrack.MODE_STATIC)
            .build()
        try {
            track.write(pcm, 0, pcm.size)
            track.play()
            Thread.sleep((totalSamples * 1000L / sampleRate) + 40L)
        } finally {
            try {
                track.stop()
                track.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun listHidScanners(): List<Map<String, Any?>> {
        val out = mutableListOf<Map<String, Any?>>()
        for (id in InputDevice.getDeviceIds()) {
            val dev = InputDevice.getDevice(id) ?: continue
            if (dev.isVirtual) continue
            val sources = dev.sources
            val isKeyboard = (sources and InputDevice.SOURCE_KEYBOARD) == InputDevice.SOURCE_KEYBOARD
            val isExternal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) dev.isExternal else (dev.vendorId != 0)
            if (isKeyboard && isExternal) {
                out.add(
                    mapOf(
                        "name" to (dev.name ?: "HID Barcode Scanner"),
                        "id" to "hid-${dev.id}",
                        "detail" to "External HID Wedge · VID:${String.format("%04X", dev.vendorId)}",
                        "connected" to true,
                    )
                )
            }
        }
        return out
    }

    private fun listSerialScales(): List<Map<String, Any?>> {
        val usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        val serialVendors = setOf(0x0403, 0x067B, 0x10C4, 0x1A86, 0x2341, 0x1659)
        val out = mutableListOf<Map<String, Any?>>()
        for (dev in usbManager.deviceList.values) {
            var isCdc = dev.deviceClass == UsbConstants.USB_CLASS_COMM || dev.deviceClass == UsbConstants.USB_CLASS_CDC_DATA
            for (i in 0 until dev.interfaceCount) {
                val cls = dev.getInterface(i).interfaceClass
                if (cls == UsbConstants.USB_CLASS_COMM || cls == UsbConstants.USB_CLASS_CDC_DATA) {
                    isCdc = true
                }
            }
            if (isCdc || serialVendors.contains(dev.vendorId)) {
                val label = (dev.productName ?: "USB Serial Scale").trim()
                out.add(
                    mapOf(
                        "name" to "$label (${String.format("%04X:%04X", dev.vendorId, dev.productId)})",
                        "id" to dev.deviceName,
                        "port" to dev.deviceName,
                        "detail" to "USB OTG Serial · ${dev.deviceName}",
                        "isBluetooth" to false,
                        "connected" to usbManager.hasPermission(dev),
                    )
                )
            }
        }
        return out
    }

    private fun readUsbSerialLine(targetDeviceName: String, command: String): String {
        val usbManager = getSystemService(Context.USB_SERVICE) as UsbManager
        val device = usbManager.deviceList.values.firstOrNull {
            targetDeviceName.isNotBlank() && it.deviceName == targetDeviceName
        } ?: usbManager.deviceList.values.firstOrNull { dev ->
            (0 until dev.interfaceCount).any {
                val c = dev.getInterface(it).interfaceClass
                c == UsbConstants.USB_CLASS_CDC_DATA || c == UsbConstants.USB_CLASS_COMM
            }
        } ?: throw IllegalStateException("No USB Serial weighing scale connected.")

        if (!requestUsbPermissionSync(usbManager, device)) {
            throw IllegalStateException("USB scale permission was denied. Tap Allow on Android popup and reconnect scale.")
        }

        var chosenIface: UsbInterface? = null
        var bulkIn: UsbEndpoint? = null
        var bulkOut: UsbEndpoint? = null
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            for (e in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    if (ep.direction == UsbConstants.USB_DIR_IN && bulkIn == null) {
                        chosenIface = iface
                        bulkIn = ep
                    } else if (ep.direction == UsbConstants.USB_DIR_OUT && bulkOut == null) {
                        bulkOut = ep
                    }
                }
            }
            if (bulkIn != null) break
        }
        val iface = chosenIface ?: throw IllegalStateException("USB Serial interface not found.")
        val inEp = bulkIn ?: throw IllegalStateException("USB Serial IN endpoint not found.")
        val conn = usbManager.openDevice(device) ?: throw IllegalStateException("Cannot open USB Serial scale.")
        try {
            conn.claimInterface(iface, true)
            if (command.isNotEmpty() && bulkOut != null) {
                val reqBytes = command.toByteArray(Charsets.US_ASCII)
                conn.bulkTransfer(bulkOut, reqBytes, reqBytes.size, 800)
            }
            val buf = ByteArray(128)
            val read = conn.bulkTransfer(inEp, buf, buf.size, 1000)
            return if (read > 0) String(buf, 0, read, Charsets.US_ASCII) else ""
        } finally {
            conn.releaseInterface(iface)
            conn.close()
        }
    }

    private fun listDisplays(): List<Map<String, Any?>> {
        val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val presentationIds = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
            .map { it.displayId }
            .toSet()
        return dm.displays.map { d ->
            val mode = d.mode
            val width = mode?.physicalWidth ?: 0
            val height = mode?.physicalHeight ?: 0
            val isPrimary = d.displayId == Display.DEFAULT_DISPLAY
            val isPresentation = presentationIds.contains(d.displayId) || !isPrimary
            mapOf(
                "name" to (d.name ?: "Display ${d.displayId}"),
                "id" to "display-${d.displayId}",
                "displayId" to d.displayId,
                "isPrimary" to isPrimary,
                "isPresentation" to isPresentation,
                "width" to width,
                "height" to height,
                "detail" to if (isPrimary) {
                    "Primary POS Screen · ${width}x$height"
                } else {
                    "External Customer Display (ID ${d.displayId}) · ${width}x$height"
                },
                "connected" to !isPrimary,
            )
        }
    }

    private fun showCfdOnSecondaryDisplay(payload: Map<String, Any?>): Boolean {
        val dm = getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val targetDisplay = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
            .firstOrNull { it.displayId != Display.DEFAULT_DISPLAY }
            ?: dm.displays.firstOrNull { it.displayId != Display.DEFAULT_DISPLAY }
            ?: return false

        if (customerPresentation == null || presentationDisplayId != targetDisplay.displayId) {
            dismissCustomerPresentation()
            customerPresentation = CustomerPresentation(this, targetDisplay)
            presentationDisplayId = targetDisplay.displayId
        }

        val presentation = customerPresentation ?: return false
        presentation.updatePayload(payload)
        if (!presentation.isShowing) {
            presentation.show()
        }
        return true
    }

    private fun dismissCustomerPresentation() {
        try {
            customerPresentation?.dismiss()
        } catch (_: Exception) {
        }
        customerPresentation = null
        presentationDisplayId = -1
    }
}
