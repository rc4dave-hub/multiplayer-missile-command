(function (root) {
  let room = null;
  let listeners = [];

  function plugin() {
    return root.Capacitor && root.Capacitor.Plugins && root.Capacitor.Plugins.LanMultiplayer;
  }

  async function start(options) {
    stop();
    const Lan = plugin();
    if (!Lan || !root.MMCRoom) throw new Error("Android host runtime is unavailable");
    const port = (options && options.port) || 8788;
    room = root.MMCRoom.createGameRoom({
      port,
      send(clientId, msg) {
        Lan.sendToClient({ clientId, data: JSON.stringify(msg) }).catch(() => {});
      },
      onChange(state) {
        if (state && state.beacon) {
          Lan.updateBeacon({ beacon: state.beacon }).catch(() => {});
        }
      },
    });

    listeners.push(
      await Lan.addListener("clientConnected", (event) => {
        if (room && event && event.clientId) room.addClient(event.clientId);
      })
    );
    listeners.push(
      await Lan.addListener("clientMessage", (event) => {
        if (room && event && event.clientId) room.handleMessage(event.clientId, event.data);
      })
    );
    listeners.push(
      await Lan.addListener("clientDisconnected", (event) => {
        if (room && event && event.clientId) room.removeClient(event.clientId);
      })
    );
  }

  function stop() {
    for (const handle of listeners) {
      if (handle && typeof handle.remove === "function") handle.remove();
    }
    listeners = [];
    if (room) room.stop();
    room = null;
  }

  root.MMCAndroidHost = { start, stop };
})(window);
