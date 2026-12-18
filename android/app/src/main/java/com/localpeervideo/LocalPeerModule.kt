package com.localpeervideo

import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.UUID
import org.json.JSONObject

class LocalPeerModule(
    private val reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext), LifecycleEventListener {
    companion object {
        private const val SERVICE_TYPE = "_localpeer._tcp."
        private const val DEFAULT_PORT = 47654
    }

    private val nsdManager = reactContext.getSystemService(NsdManager::class.java)
    private var localPeerServer: LocalPeerServer? = null
    private var localPeerClient: LocalPeerClient? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var roomId: String? = null
    private var discoveryActive = false

    init {
        reactContext.addLifecycleEventListener(this)
    }

    override fun getName(): String = "LocalPeer"

    @ReactMethod
    fun startLocalServer(port: Double, promise: Promise) {
        try {
            stopLocalServerInternal()
            val requestedPort =
                if (port > 0.0) port.toInt() else DEFAULT_PORT
            val server =
                LocalPeerServer(
                    requestedPort,
                    object : LocalPeerServer.Callbacks {
                        override fun onClientConnected() {
                            emit(
                                "onConnectionStatus",
                                mapOf("status" to "connected", "message" to "Client connected"),
                            )
                        }

                        override fun onClientDisconnected() {
                            emit(
                                "onConnectionStatus",
                                mapOf("status" to "disconnected", "message" to "Client disconnected"),
                            )
                        }

                        override fun onMessage(message: String) {
                            handleIncomingMessage(message)
                        }

                        override fun onError(message: String) {
                            emitError(message)
                        }
                    },
                )
            server.start()
            localPeerServer = server
            roomId =
                "ROOM-" + UUID.randomUUID().toString().replace("-", "").take(6).uppercase()
            registerService(server.boundPort())

            val result =
                Arguments.createMap().apply {
                    putString("roomId", roomId)
                    putString("hostIp", getLocalIpAddress())
                    putInt("port", server.boundPort())
                }
            promise.resolve(result)
        } catch (error: Exception) {
            promise.reject("SERVER_START_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun stopLocalServer() {
        stopLocalServerInternal()
    }

    @ReactMethod
    fun connectToHost(ip: String, port: Double, promise: Promise) {
        try {
            localPeerClient?.disconnect()
            val client =
                LocalPeerClient(
                    object : LocalPeerClient.Callbacks {
                        override fun onConnected() {
                            emit(
                                "onConnectionStatus",
                                mapOf("status" to "connected", "message" to "Host connected"),
                            )
                            reactContext.runOnJSQueueThread {
                                promise.resolve(
                                    Arguments.createMap().apply {
                                        putString("hostIp", ip)
                                        putInt("port", port.toInt())
                                    },
                                )
                            }
                        }

                        @ReactMethod
                        fun setRoomId(value: String) {
                            roomId = value
                        }

                        override fun onDisconnected() {
                            emit(
                                "onConnectionStatus",
                                mapOf("status" to "disconnected", "message" to "Host disconnected"),
                            )
                        }

                        override fun onMessage(message: String) {
                            handleIncomingMessage(message)
                        }

                        override fun onError(message: String) {
                            emitError(message)
                        }
                    },
                )
            localPeerClient = client
            Thread({
                try {
                    client.connect(ip, port.toInt())
                } catch (error: Exception) {
                    reactContext.runOnJSQueueThread {
                        promise.reject("CONNECT_FAILED", error.message, error)
                    }
                }
            }, "LocalPeerConnect").start()
        } catch (error: Exception) {
            promise.reject("CONNECT_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun disconnect() {
        localPeerClient?.disconnect()
        localPeerClient = null
    }

    @ReactMethod
    fun discoverHosts(promise: Promise) {
        try {
            stopDiscoveryInternal()
            val listener =
                object : NsdManager.DiscoveryListener {
                    override fun onDiscoveryStarted(regType: String) {
                        discoveryActive = true
                    }

                    override fun onDiscoveryStopped(serviceType: String) {
                        discoveryActive = false
                    }

                    override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                        if (serviceInfo.serviceType == SERVICE_TYPE) {
                            nsdManager.resolveService(
                                serviceInfo,
                                object : NsdManager.ResolveListener {
                                    override fun onResolveFailed(
                                        serviceInfo: NsdServiceInfo,
                                        errorCode: Int,
                                    ) {
                                        emitError("Host discovery failed ($errorCode)")
                                    }

                                    override fun onServiceResolved(resolvedInfo: NsdServiceInfo) {
                                        val hostAddress = resolvedInfo.host?.hostAddress
                                        if (!hostAddress.isNullOrBlank()) {
                                            emit(
                                                "onHostDiscovered",
                                                mapOf(
                                                    "name" to resolvedInfo.serviceName,
                                                    "host" to hostAddress,
                                                    "port" to resolvedInfo.port,
                                                ),
                                            )
                                        }
                                    }
                                },
                            )
                        }
                    }

                    override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                    }

                    override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                        discoveryActive = false
                        emitError("Host discovery failed ($errorCode)")
                    }

                    override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                        discoveryActive = false
                        emitError("Stopping discovery failed ($errorCode)")
                    }
                }
            discoveryListener = listener
            nsdManager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
            promise.resolve(true)
        } catch (error: Exception) {
            promise.reject("DISCOVERY_FAILED", error.message, error)
        }
    }

    @ReactMethod
    fun stopDiscovery() {
        stopDiscoveryInternal()
    }

    @ReactMethod
    fun startVideoCall() {
        sendEnvelope("callRequest", roomId ?: "unknown")
        emit("onCallStatus", mapOf("status" to "requesting"))
    }

    @ReactMethod
    fun acceptCall() {
        sendEnvelope("callAccepted", "")
    }

    @ReactMethod
    fun rejectCall() {
        sendEnvelope("callRejected", "")
    }

    @ReactMethod
    fun sendSignalingMessage(message: String) {
        sendEnvelope("signal", message)
    }

    @ReactMethod
    fun endCall() {
        sendEnvelope("callEnded", "")
    }

    @ReactMethod
    fun switchCamera() {
        emit("onNativeControl", mapOf("action" to "switchCamera"))
    }

    @ReactMethod
    fun toggleMicrophone() {
        emit("onNativeControl", mapOf("action" to "toggleMicrophone"))
    }

    @ReactMethod
    fun toggleCamera() {
        emit("onNativeControl", mapOf("action" to "toggleCamera"))
    }

    @ReactMethod
    fun getLocalIpAddress(promise: Promise) {
        promise.resolve(getLocalIpAddress())
    }

    @ReactMethod
    fun addListener(eventName: String) {
    }

    @ReactMethod
    fun removeListeners(count: Double) {
    }

    override fun onHostResume() {
        emit("onLifecycle", mapOf("state" to "active"))
    }

    override fun onHostPause() {
        emit("onLifecycle", mapOf("state" to "background"))
    }

    override fun onHostDestroy() {
        stopLocalServerInternal()
        localPeerClient?.disconnect()
        localPeerClient = null
    }

    override fun invalidate() {
        reactContext.removeLifecycleEventListener(this)
        onHostDestroy()
        super.invalidate()
    }

    private fun stopLocalServerInternal() {
        stopDiscoveryInternal()
        localPeerServer?.stop()
        localPeerServer = null
        registrationListener?.let {
            try {
                nsdManager.unregisterService(it)
            } catch (_: Exception) {
            }
        }
        registrationListener = null
        roomId = null
    }

    private fun stopDiscoveryInternal() {
        if (discoveryActive) {
            discoveryListener?.let {
                try {
                    nsdManager.stopServiceDiscovery(it)
                } catch (_: Exception) {
                }
            }
        }
        discoveryActive = false
        discoveryListener = null
    }

    private fun registerService(port: Int) {
        val listener =
            object : NsdManager.RegistrationListener {
                override fun onRegistrationFailed(
                    serviceInfo: NsdServiceInfo,
                    errorCode: Int,
                ) {
                    emitError("Service registration failed ($errorCode)")
                }

                override fun onUnregistrationFailed(
                    serviceInfo: NsdServiceInfo,
                    errorCode: Int,
                ) {
                    emitError("Service unregistration failed ($errorCode)")
                }

                override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                    emit(
                        "onServerStarted",
                        mapOf(
                            "roomId" to serviceInfo.serviceName,
                            "hostIp" to getLocalIpAddress(),
                            "port" to port,
                        ),
                    )
                }

                override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                }
            }
        registrationListener = listener
        val serviceInfo =
            NsdServiceInfo().apply {
                serviceName = roomId
                serviceType = SERVICE_TYPE
                setPort(port)
            }
        nsdManager.registerService(serviceInfo, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    private fun sendEnvelope(type: String, payload: String) {
        try {
            val message =
                JSONObject()
                    .put("type", type)
                    .put("payload", payload)
                    .toString()
            localPeerServer?.send(message)
                ?: localPeerClient?.send(message)
                ?: throw IllegalStateException("No active connection")
        } catch (error: Exception) {
            emitError(error.message ?: "Failed to send message")
        }
    }

    private fun handleIncomingMessage(message: String) {
        try {
            val json = JSONObject(message)
            val type = json.optString("type")
            val payload = json.optString("payload")
            when (type) {
                "signal" ->
                    emit("onSignalingMessage", mapOf("message" to payload))
                "callRequest" ->
                    emit("onIncomingCall", mapOf("roomId" to payload))
                "callAccepted" ->
                    emit("onCallAccepted", mapOf("accepted" to true))
                "callRejected" ->
                    emit("onCallRejected", mapOf("rejected" to true))
                "callEnded" ->
                    emit("onCallEnded", mapOf("ended" to true))
                else -> emitError("Unknown signaling message: $type")
            }
        } catch (error: Exception) {
            emitError("Invalid signaling message")
        }
    }

    private fun emitError(message: String) {
        emit("onError", mapOf("message" to message))
    }

    private fun emit(eventName: String, values: Map<String, Any>) {
        val payload =
            Arguments.createMap().apply {
                values.forEach { (key, value) ->
                    when (value) {
                        is String -> putString(key, value)
                        is Int -> putInt(key, value)
                        is Boolean -> putBoolean(key, value)
                        is Double -> putDouble(key, value)
                    }
                }
            }
        reactContext.runOnJSQueueThread {
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(eventName, payload)
        }
    }

    private fun getLocalIpAddress(): String {
        val interfaces = NetworkInterface.getNetworkInterfaces()
        while (interfaces.hasMoreElements()) {
            val addresses = interfaces.nextElement().inetAddresses
            while (addresses.hasMoreElements()) {
                val address = addresses.nextElement()
                if (!address.isLoopbackAddress && address is Inet4Address) {
                    return address.hostAddress ?: continue
                }
            }
        }
        return "127.0.0.1"
    }
}
