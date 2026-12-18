package com.localpeervideo

import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.io.PrintWriter
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicBoolean

class LocalPeerServer(
    private val requestedPort: Int,
    private val callbacks: Callbacks,
) {
    interface Callbacks {
        fun onClientConnected()
        fun onClientDisconnected()
        fun onMessage(message: String)
        fun onError(message: String)
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var clientSocket: Socket? = null
    private var writer: PrintWriter? = null
    private var acceptThread: Thread? = null

    fun start() {
        if (running.get()) {
            throw IllegalStateException("Local server is already running")
        }

        val socket = ServerSocket(requestedPort)
        serverSocket = socket
        running.set(true)
        acceptThread =
            Thread({
                try {
                    while (running.get()) {
                        val acceptedSocket = socket.accept()
                        handleClient(acceptedSocket)
                    }
                } catch (error: Exception) {
                    if (running.get()) {
                        callbacks.onError(error.message ?: "Local server failed")
                    }
                }
            }, "LocalPeerAccept").apply { start() }
    }

    fun stop() {
        running.set(false)
        closeClient()
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        acceptThread?.join(500)
        acceptThread = null
    }

    fun send(message: String) {
        synchronized(this) {
            val output = writer ?: throw IllegalStateException("No client is connected")
            output.println(message)
            if (output.checkError()) {
                throw IllegalStateException("Failed to send message")
            }
        }
    }

    fun isRunning(): Boolean = running.get()

    fun boundPort(): Int = serverSocket?.localPort ?: requestedPort

    private fun handleClient(socket: Socket) {
        closeClient()
        clientSocket = socket
        val output =
            PrintWriter(
                BufferedWriter(OutputStreamWriter(socket.getOutputStream(), Charsets.UTF_8)),
                true,
            )
        writer = output
        callbacks.onClientConnected()

        Thread({
            try {
                val reader =
                    BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.UTF_8))
                while (running.get() && !socket.isClosed) {
                    val line = reader.readLine() ?: break
                    callbacks.onMessage(line)
                }
            } catch (error: Exception) {
                if (running.get()) {
                    callbacks.onError(error.message ?: "Client connection failed")
                }
            } finally {
                if (clientSocket === socket) {
                    closeClient()
                    if (running.get()) {
                        callbacks.onClientDisconnected()
                    }
                }
            }
        }, "LocalPeerClientReader").start()
    }

    private fun closeClient() {
        synchronized(this) {
            writer = null
            try {
                clientSocket?.close()
            } catch (_: Exception) {
            }
            clientSocket = null
        }
    }
}
