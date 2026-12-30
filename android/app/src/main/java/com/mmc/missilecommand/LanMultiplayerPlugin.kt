package com.mmc.missilecommand

import android.content.Context
import android.net.wifi.WifiManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.java_websocket.WebSocket
import org.java_websocket.handshake.ClientHandshake
import org.java_websocket.server.WebSocketServer
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

@CapacitorPlugin(name = "LanMultiplayer")
class LanMultiplayerPlugin : Plugin() {
    companion object {
        const val UDP_PORT = 41234
        const val DEFAULT_GAME_PORT = 8788
        const val BEACON_TTL_MS = 4500L
        const val BEACON_INTERVAL_MS = 1000L
    }

    private var multicastLock: WifiManager.MulticastLock? = null
    private var listenSocket: DatagramSocket? = null
    private var listenThread: Thread? = null
    private var pruneThread: Thread? = null
    private var advertiseThread: Thread? = null
    @Volatile private var listening = false
    @Volatile private var advertising = false
    @Volatile private var beaconJson: String? = null
    private val hosts = ConcurrentHashMap<String, JSObject>()
    private var gameServer: GameWsServer? = null
    private var gamePort = DEFAULT_GAME_PORT

    @PluginMethod
    fun startListening(call: PluginCall) {
        try {
            acquireMulticastLock()
            startUdpListener()
            call.resolve()
        } catch (err: Exception) {
            call.reject(err.message ?: "Could not start LAN listener")
        }
    }

    @PluginMethod
    fun stopListening(call: PluginCall) {
        stopHostInternal()
        stopUdpListener()
        releaseMulticastLock()
        call.resolve()
    }

    @PluginMethod
    fun startHost(call: PluginCall) {
        try {
            acquireMulticastLock()
            startUdpListener()
            val requested = call.getInt("port") ?: DEFAULT_GAME_PORT
            gamePort = bindGameServer(requested)
            advertising = true
            startAdvertiser()
            val ret = JSObject()
            ret.put("port", gamePort)
            call.resolve(ret)
        } catch (err: Exception) {
            call.reject(err.message ?: "Could not start LAN host")
        }
    }

    @PluginMethod
    fun stopHost(call: PluginCall) {
        stopHostInternal()
        call.resolve()
    }

    @PluginMethod
    fun updateBeacon(call: PluginCall) {
        val beacon = call.getObject("beacon")
        if (beacon != null) {
            beacon.put("port", gamePort)
            beaconJson = beacon.toString()
        }
        call.resolve()
    }

    @PluginMethod
    fun sendToClient(call: PluginCall) {
        val clientId = call.getString("clientId")
        val data = call.getString("data")
        if (clientId.isNullOrBlank() || data == null) {
            call.reject("clientId and data are required")
            return
        }
        gameServer?.sendTo(clientId, data)
        call.resolve()
    }

    override fun handleOnDestroy() {
        stopHostInternal()
        stopUdpListener()
        releaseMulticastLock()
        super.handleOnDestroy()
    }

    private fun acquireMulticastLock() {
        if (multicastLock?.isHeld == true) return
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        multicastLock = wifi.createMulticastLock("mmc-lan").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseMulticastLock() {
        try {
            if (multicastLock?.isHeld == true) multicastLock?.release()
        } catch (_: Exception) {
        }
        multicastLock = null
    }

    private fun startUdpListener() {
        if (listening) return
        listening = true
        val socket = DatagramSocket(null)
        socket.reuseAddress = true
        socket.broadcast = true
        socket.bind(InetSocketAddress(UDP_PORT))
        listenSocket = socket
        listenThread = thread(name = "mmc-udp-listen", isDaemon = true) {
            val buf = ByteArray(2048)
            while (listening) {
                try {
                    val packet = DatagramPacket(buf, buf.size)
                    socket.receive(packet)
                    val raw = String(packet.data, 0, packet.length, StandardCharsets.UTF_8)
                    rememberBeacon(raw, packet.address?.hostAddress)
                } catch (_: Exception) {
                    if (!listening) break
                }
            }
        }
        pruneThread = thread(name = "mmc-udp-prune", isDaemon = true) {
            while (listening) {
                pruneHosts()
                emitHosts()
                try {
                    Thread.sleep(1000)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
    }

    private fun stopUdpListener() {
        listening = false
        try {
            listenSocket?.close()
        } catch (_: Exception) {
        }
        listenSocket = null
        listenThread = null
        pruneThread = null
        hosts.clear()
    }

    private fun startAdvertiser() {
        if (advertiseThread?.isAlive == true) return
        advertiseThread = thread(name = "mmc-udp-advertise", isDaemon = true) {
            while (advertising) {
                broadcastBeacon()
                try {
                    Thread.sleep(BEACON_INTERVAL_MS)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
    }

    private fun broadcastBeacon() {
        val payload = beaconJson ?: return
        val bytes = payload.toByteArray(StandardCharsets.UTF_8)
        val socket = listenSocket ?: return
        val targets = linkedSetOf("255.255.255.255")
        targets.addAll(subnetBroadcasts())
        for (target in targets) {
            try {
                val packet = DatagramPacket(bytes, bytes.size, InetAddress.getByName(target), UDP_PORT)
                socket.send(packet)
            } catch (_: Exception) {
            }
        }
    }

    private fun rememberBeacon(raw: String, remoteAddress: String?) {
        try {
            val json = JSONObject(raw)
            if (json.optString("type") != "mmc-host") return
            val id = json.optString("id")
            if (id.isBlank()) return
            val port = json.optInt("port", DEFAULT_GAME_PORT)
            val address = remoteAddress ?: json.optString("address")
            if (address.isNullOrBlank()) return
            if (localAddresses().contains(address) && port == gamePort && advertising) return
            val host = JSObject()
            host.put("id", id)
            host.put("lobbyId", id)
            host.put("hostName", json.optString("hostName", "HOST"))
            host.put("host", json.optString("hostName", "HOST"))
            host.put("name", json.optString("hostName", "HOST") + "'s Game")
            host.put("players", json.optInt("players", 1))
            host.put("maxPlayers", json.optInt("maxPlayers", 8))
            host.put("targetScore", json.optInt("targetScore", 1500))
            host.put("scoreGoal", json.optInt("targetScore", 1500))
            host.put("status", json.optString("status", "lobby"))
            host.put("phase", json.optString("status", "lobby"))
            host.put("address", address)
            host.put("port", port)
            host.put("wsUrl", "ws://$address:$port/ws")
            host.put("remote", true)
            host.put("seen", System.currentTimeMillis())
            hosts["$address:$port:$id"] = host
            emitHosts()
        } catch (_: Exception) {
        }
    }

    private fun pruneHosts() {
        val cutoff = System.currentTimeMillis() - BEACON_TTL_MS
        val stale = hosts.filterValues { it.optLong("seen", 0L) < cutoff }.keys
        for (key in stale) hosts.remove(key)
    }

    private fun emitHosts() {
        pruneHosts()
        val array = JSArray()
        hosts.values
            .filter { it.optString("status", "lobby") == "lobby" }
            .forEach { array.put(it) }
        val event = JSObject()
        event.put("hosts", array)
        notifyListeners("hostsUpdated", event)
    }

    private fun bindGameServer(requested: Int): Int {
        var port = requested
        var lastError: Exception? = null
        repeat(20) {
            try {
                gameServer?.stop(200)
                val server = GameWsServer(port, this)
                server.isReuseAddr = true
                server.start()
                if (!server.awaitStart(2500)) {
                    try {
                        server.stop(200)
                    } catch (_: Exception) {
                    }
                    throw IllegalStateException("WebSocket server failed to start on $port")
                }
                gameServer = server
                return port
            } catch (err: Exception) {
                lastError = err
                port += 1
            }
        }
        throw lastError ?: IllegalStateException("No free game port")
    }

    private fun stopHostInternal() {
        advertising = false
        beaconJson = null
        advertiseThread = null
        try {
            gameServer?.stop(300)
        } catch (_: Exception) {
        }
        gameServer = null
    }

    fun emitClient(event: String, clientId: String, data: String? = null) {
        val payload = JSObject()
        payload.put("clientId", clientId)
        if (data != null) payload.put("data", data)
        notifyListeners(event, payload)
    }

    private fun localAddresses(): Set<String> {
        val out = mutableSetOf<String>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return out
            for (iface in ifaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (addr in iface.inetAddresses) {
                    val host = addr.hostAddress ?: continue
                    if (!host.contains(":")) out.add(host)
                }
            }
        } catch (_: Exception) {
        }
        return out
    }

    private fun subnetBroadcasts(): Set<String> {
        val out = mutableSetOf<String>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return out
            for (iface in ifaces) {
                if (!iface.isUp || iface.isLoopback) continue
                for (info in iface.interfaceAddresses) {
                    val broadcast = info.broadcast?.hostAddress
                    if (!broadcast.isNullOrBlank()) out.add(broadcast)
                }
            }
        } catch (_: Exception) {
        }
        return out
    }

    private class GameWsServer(
        port: Int,
        private val plugin: LanMultiplayerPlugin,
    ) : WebSocketServer(InetSocketAddress("0.0.0.0", port)) {
        private val clients = ConcurrentHashMap<String, WebSocket>()
        private val ids = ConcurrentHashMap<WebSocket, String>()
        private val started = CountDownLatch(1)

        fun awaitStart(timeoutMs: Long): Boolean {
            return started.await(timeoutMs, TimeUnit.MILLISECONDS)
        }

        override fun onOpen(conn: WebSocket, handshake: ClientHandshake) {
            val path = handshake.resourceDescriptor ?: ""
            if (!path.startsWith("/ws")) {
                conn.close()
                return
            }
            val id = UUID.randomUUID().toString()
            clients[id] = conn
            ids[conn] = id
            plugin.emitClient("clientConnected", id)
        }

        override fun onClose(conn: WebSocket, code: Int, reason: String, remote: Boolean) {
            val id = ids.remove(conn) ?: return
            clients.remove(id)
            plugin.emitClient("clientDisconnected", id)
        }

        override fun onMessage(conn: WebSocket, message: String) {
            val id = ids[conn] ?: return
            plugin.emitClient("clientMessage", id, message)
        }

        override fun onError(conn: WebSocket?, ex: Exception) {
            /* keep hosting even if one socket fails */
        }

        override fun onStart() {
            connectionLostTimeout = 20
            started.countDown()
        }

        fun sendTo(clientId: String, data: String) {
            try {
                clients[clientId]?.send(data)
            } catch (_: Exception) {
            }
        }
    }
}
