(function (root) {
  const DEFAULT_PORT = 8788;

  function detectPlatform() {
    if (root.mmcDesktop) return "electron";
    if (root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins.LanMultiplayer) return "android";
    return "node";
  }

  function wsUrlFor(address, port) {
    return `ws://${address}:${port || DEFAULT_PORT}/ws`;
  }

  function createBridge() {
    const platform = detectPlatform();
    let messageHandler = function () {};
    let hostsHandler = function () {};
    let statusHandler = function () {};
    let ws = null;
    let hosting = false;
    let currentPort = DEFAULT_PORT;
    let androidHostReady = false;

    function emitStatus(text) {
      statusHandler(text || "");
    }

    function closeSocket() {
      if (!ws) return;
      const current = ws;
      ws = null;
      try {
        current.close();
      } catch (_) {
        /* ignore */
      }
    }

    function connectSocket(url) {
      closeSocket();
      return new Promise((resolve, reject) => {
        const socket = new WebSocket(url);
        ws = socket;
        const timer = setTimeout(() => {
          reject(new Error("Timed out connecting to host"));
          try {
            socket.close();
          } catch (_) {
            /* ignore */
          }
        }, 6000);
        socket.addEventListener("open", () => {
          clearTimeout(timer);
          resolve(socket);
        });
        socket.addEventListener("message", (ev) => {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch (_) {
            return;
          }
          messageHandler(msg);
        });
        socket.addEventListener("close", () => {
          if (ws === socket) ws = null;
        });
        socket.addEventListener("error", () => {
          clearTimeout(timer);
          reject(new Error("Could not connect to host"));
        });
      });
    }

    function send(msg) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
    }

    async function startDiscovery() {
      if (platform === "electron") {
        root.mmcDesktop.onHosts((hosts) => hostsHandler(hosts || []));
        await root.mmcDesktop.startDiscovery();
        emitStatus("Listening for Wi-Fi hosts…");
        return;
      }
      if (platform === "android") {
        const plugin = root.Capacitor.Plugins.LanMultiplayer;
        await plugin.addListener("hostsUpdated", (event) => {
          hostsHandler((event && event.hosts) || []);
        });
        await plugin.startListening();
        emitStatus("Listening for Wi-Fi hosts…");
        return;
      }
      emitStatus("Listening for Wi-Fi hosts…");
      await connectSocket(nodeWsUrl());
      send({ type: "hello" });
    }

    function nodeWsUrl() {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      return `${proto}://${location.host}/ws`;
    }

    async function hostGame(callsign) {
      hosting = true;
      if (platform === "electron") {
        const info = await root.mmcDesktop.hostGame({ callsign });
        if (!info || !info.port) throw new Error((info && info.error) || "Could not host a game.");
        currentPort = info.port;
        await connectSocket(wsUrlFor("127.0.0.1", info.port));
        send({ type: "hello", callsign });
        send({ type: "host", callsign });
        emitStatus(`Hosting on Wi-Fi port ${info.port}`);
        return info;
      }
      if (platform === "android") {
        const plugin = root.Capacitor.Plugins.LanMultiplayer;
        const info = await plugin.startHost({ callsign, port: DEFAULT_PORT });
        currentPort = info.port || DEFAULT_PORT;
        if (root.MMCAndroidHost) {
          await root.MMCAndroidHost.start({ port: currentPort, callsign });
          androidHostReady = true;
        }
        await connectSocket(wsUrlFor("127.0.0.1", currentPort));
        send({ type: "hello", callsign });
        send({ type: "host", callsign });
        emitStatus(`Hosting on Wi-Fi port ${currentPort}`);
        return { port: currentPort };
      }
      if (!ws || ws.readyState !== 1) await connectSocket(nodeWsUrl());
      send({ type: "hello", callsign });
      send({ type: "host", callsign });
      emitStatus("Hosting on this Wi-Fi network");
      return { port: currentPort };
    }

    async function joinHost(host, callsign) {
      hosting = false;
      const address = host.address || "127.0.0.1";
      const port = host.port || DEFAULT_PORT;
      if (platform === "node" && !host.remote && !host.address) {
        if (!ws || ws.readyState !== 1) await connectSocket(nodeWsUrl());
        send({ type: "hello", callsign });
        send({ type: "join", lobbyId: host.lobbyId || host.id, callsign });
        return;
      }
      await connectSocket(host.wsUrl || wsUrlFor(address, port));
      send({ type: "hello", callsign });
      send({ type: "join", lobbyId: host.lobbyId || host.id, callsign });
    }

    async function joinManual(address, port, callsign) {
      return joinHost(
        {
          address: String(address || "").trim(),
          port: Number(port) || DEFAULT_PORT,
          remote: true,
        },
        callsign
      );
    }

    async function leave() {
      send({ type: "leave" });
      if (platform === "electron" && hosting) {
        await root.mmcDesktop.stopHost();
        closeSocket();
      } else if (platform === "android" && hosting) {
        const plugin = root.Capacitor.Plugins.LanMultiplayer;
        if (root.MMCAndroidHost) root.MMCAndroidHost.stop();
        androidHostReady = false;
        await plugin.stopHost();
        closeSocket();
      } else if (platform !== "node") {
        closeSocket();
      }
      hosting = false;
      emitStatus("Listening for Wi-Fi hosts…");
    }

    async function shutdown() {
      await leave();
      if (platform === "electron") await root.mmcDesktop.stopDiscovery();
      if (platform === "android") await root.Capacitor.Plugins.LanMultiplayer.stopListening();
    }

    return {
      platform,
      startDiscovery,
      hostGame,
      joinHost,
      joinManual,
      leave,
      send,
      shutdown,
      onMessage(handler) {
        messageHandler = handler || function () {};
      },
      onHosts(handler) {
        hostsHandler = handler || function () {};
      },
      onStatus(handler) {
        statusHandler = handler || function () {};
      },
      isHosting() {
        return hosting;
      },
      getPort() {
        return currentPort;
      },
      androidHostReady() {
        return androidHostReady;
      },
    };
  }

  root.MMCLan = { createBridge, detectPlatform, wsUrlFor };
})(window);
