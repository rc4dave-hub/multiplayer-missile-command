# Multiplayer Missile Command (off-line)

Standalone local Wi-Fi multiplayer Missile Command. Host a match on Linux, Windows, or Android, let nearby devices discover the lobby over UDP, and play with no internet connection.

See [SPEC.md](./SPEC.md) for the design, LAN protocol, and packaging details.

`main` stays on hosted play. This `off-line` branch is the internet-free LAN build.

## Play on local Wi-Fi

1. Connect every device to the same Wi-Fi router. The router does not need an internet uplink.
2. Open the app and enter a callsign.
3. One player taps **Host Game**. That device beacons on UDP port `41234` about once a second.
4. Other players leave the lobby listening. Nearby hosts appear under **Wi-Fi Hosts**. Tap a host to join over `ws://<host-lan-ip>:8788/ws`.
5. If a router blocks UDP broadcast, open **Manual LAN IP**, enter the host address, and join.

Linux, Windows, and Android can host or join each other.

## Desktop: Linux AppImage and Windows portable `.exe`

```bash
npm install
npm test
npm run dist:linux   # dist/*.AppImage
npm run dist:win     # dist/*.exe  (run on Windows)
```

Run the AppImage:

```bash
chmod +x dist/*.AppImage
./dist/*.AppImage
```

On Windows, start the portable `.exe`. No installer is required.

For a local Electron session without packaging:

```bash
npm run electron
```

Allow UDP `41234` and TCP `8788` on the host firewall if discovery or joining fails.

## Android APK

```bash
npm install
npm run cap:sync
cd android
./gradlew assembleDebug
```

The debug APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. It is signed with the standard Android debug keystore, so phones can install it after **Install unknown apps** is enabled. Android can host and join.

The GitHub `offline-latest` prerelease publishes Linux AppImage and Windows portable builds as soon as those builds pass. The Android APK is attached separately once its build and signature verification pass.

## Node development server

```bash
npm install
npm start
```

Open `http://localhost:8788`. Other devices on the LAN can open `http://<host-lan-ip>:8788` while that process is running.

## Test

```bash
npm test
```
