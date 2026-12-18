package com.localpeervideo

import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.io.PrintWriter
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean

class LocalPeerClient(
    private val callbacks: Callbacks,
) {
    interface Callbacks {
        fun onConnected()
        fun onDisconnected()
        fun onMessage(message: String)
        fun onError(message: String)
    }

    private val connected = AtomicBoolean(false)
    private var socket: Socket? = null
    private var writer: PrintWriter? = null

    fun connect(host: String, port: Int) {
        if (connected.get()) {
            throw IllegalStateException("Already connected")
        }

        val newSocket = Socket()
        newSocket.connect(InetSocketAddress(host, port), 5000)
        socket = newSocket
        writer =
            PrintWriter(
                BufferedWriter(OutputStreamWriter(newSocket.getOutputStream(), Charsets.UTF_8)),
                true,
            )
        connected.set(true)
        callbacks.onConnected()

        Thread({
            try {
                val reader =
                    BufferedReader(InputStreamReader(newSocket.getInputStream(), Charsets.UTF_8))
                while (connected.get() && !newSocket.isClosed) {
                    val line = reader.readLine() ?: break
                    callbacks.onMessage(line)
                }
            } catch (error: Exception) {
                if (connected.get()) {
                    callbacks.onError(error.message ?: "Connection failed")
                }
            } finally {
                if (socket === newSocket) {
                    disconnect()
                    callbacks.onDisconnected()
                }
            }
        }, "LocalPeerServerReader").start()
    }

    fun disconnect() {
        connected.set(false)
        synchronized(this) {
            writer = null
            try {
                socket?.close()
            } catch (_: Exception) {
            }
            socket = null
        }
    }

    fun send(message: String) {
        synchronized(this) {
            val output = writer ?: throw IllegalStateException("Not connected")
            output.println(message)
            if (output.checkError()) {
                throw IllegalStateException("Failed to send message")
            }
        }
    }

    fun isConnected(): Boolean = connected.get()
}
