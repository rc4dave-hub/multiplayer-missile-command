# Multiplayer Missile Command — Off-line LAN Specification

Standalone, real-time multiplayer Missile Command for local Wi-Fi. Every threat is fired by a player or a lobby bot. The host device is authoritative. Clients render a full-viewport canvas and speak WebSocket. Linux AppImage, Windows portable `.exe`, and Android APK share one LAN protocol and need no internet connection.

## 1. Platform, lobby, and hosting

This branch removes hosted/online deployment. Devices discover each other on the local Wi-Fi network.

### Client
- Full-viewport HTML5 Canvas, mobile-first touch UI.
- No browser bounce or page scroll. Crisp on phones and desktops (`devicePixelRatio` aware).
- Packaged as Electron on desktop and Capacitor on Android. A Node development server can still serve the same UI on the LAN.

### Pre-match lobby
1. Player enters a callsign (2–16 characters).
2. **Host Game** starts a local authoritative server on port `8788` (or the next free port) and begins UDP beaconing.
3. **Wi-Fi Hosts** lists live beacons. Tap a host to join. Room codes are not used.
4. **Manual LAN IP** is a collapsed fallback when a router blocks UDP broadcast.

### Host settings
| Setting | Values | Default |
| --- | --- | --- |
| Score Goal | 900, 1500, 2000, 3000, 4000 | 1500 |
| Add AI Bots | 0–7 | 1 |

A match needs 2–8 seats filled by humans plus bots. Only the host edits settings and starts the round.

## 2. Map, camera, and controls

- Top-down circular ring. Radius grows with player count (`2`–`8`) so spacing stays fair.
- Players sit evenly around the ring.
- Each sector:
  - **4 cities**
  - **2 offensive missile launchers**
  - **1 defensive-only turret**
  - A **globally visible partial-dome arc** covering that sector’s cities, launchers, and nearby sky

### Single-tap fire
- Tap **inside your own defensive dome** → defensive turret shot at that point. Target locks at launch and shows an `X`.
- Tap **outside your dome** → offensive missile from a standing offensive launcher toward that point.

Friendly fire is on. Eliminated players go dark and cannot fire.

### Camera
Independent per device:
- Pinch-to-zoom and two-finger pan on touch
- Mouse wheel zoom and drag pan on desktop
- Toggle between zoomed-in defense and full-ring overview
- Zoom range covers the entire ring and a tight view of the local dome

## 3. Combat, rounds, elimination, Final Two

- No random sky waves. Only player and bot missiles.
- Defensive shots create expanding/shrinking shockwave rings that linger **0.58s** (shorter than 1980 Missile Command’s ~0.8–1.0s) so a second missile can still slip through.
- Offensive impacts destroy cities, launchers, and turrets in a small radius.
- Rounds last **~4 minutes** (240 seconds), or end early when one or zero players remain.
- A player is eliminated and goes dark when all **4 cities and all launchers** (2 offensive + defensive turret) are destroyed.
- Cities, launchers, turrets, and turret ammo rebuild each round. Scores and research persist.

### Final Two Duel
The instant two players remain:
1. All screens flash **LAST TWO PLAYERS** for ~1 second.
2. Leftover defensive turret ammo from eliminated players is pooled and split **50/50** onto the finalists’ remaining turret ammo. An odd leftover missile goes to the finalist with less ammo.
3. Cities stay vulnerable. Research stays open.
4. Missile fire rate ramps continuously while the duel runs.
5. Any city hit resets fire rate to base, then the ramp starts again.

### Match
Rounds continue until at least one player’s score is at or above the host’s score goal. Highest score wins.

## 4. Scoring

| Event | Points |
| --- | --- |
| Intercept another player’s missile | 10 |
| Destroy a city | 100 |
| Destroy a launcher or defensive turret | 75 |

Self-intercepts and self-destruction award no points. Friendly fire still destroys structures.

## 5. Mirrored research tree

Players earn **1 research point every 30 seconds** (~8 per 4-minute round). The research drawer stays usable mid-round and during the Final Two duel.

Four mirrored upgrades, three tiers, costs **1 / 2 / 3**. Tiers must be bought in order.

### Offense
- **Faster Missiles:** +20% / +40% / +60% speed
- **Stealth Missiles:** the firing player always sees their own shot with a translucent trail and warhead. Other players see:
  - **Level 0:** full warhead and full trail
  - **Level 1:** a short launch tail that quickly fades out before the missile reaches a defensive dome; the warhead stays visible in open space. Once the missile enters a player's dome, that player sees the warhead and a short terminal trail
  - **Level 2:** an even shorter launch-only tail, then faint periodic blips / a dimmed signature in open space. The missile becomes fully visible once it enters a player's defensive dome
  - **Level 3:** completely invisible to other players (no warhead, glow, trail, or blips) until the missile crosses into that player's defensive dome. Dome entry uses the same arc/radius check as defensive turret fire. Per-player snapshots omit Level 3 missiles until they enter the viewer's dome, while intercept and impact physics stay unchanged

### Defense
- **Faster Turret:** +10% / +20% / +30% fire/reload rate
- **Wider Turret Blast:** +15% / +30% / +50% explosion radius

### Visibility
Other players’ research picks stay hidden through **Round 1** and are revealed to everyone from **Round 2** onward. Visual missile effects still appear in Round 1.

## 6. Visuals and audio

- Clean vector lines, soft neon glows, deep dark tactical backdrop, distinct player colors.
- Cities are layered futuristic citadels with lit windows and a glowing energy spire; destroyed cities leave a charred crater and smoke.
- Offensive launchers are armored bunker complexes with twin silo bays, visible warheads when ready, and a launch flash when firing.
- Defensive turrets are octagonal armored emplacements with a rotating dual-barrel head that tracks the last shot, distinct from the launchers.
- Partial-dome arcs, missile trails, stealth tails/blips, dome-entry reveals, shockwave rings, destruction particles.
- Web Audio API synth-arcade mix: launches, interceptions, city impacts, tense underscore.
- Underscore swells as players are eliminated and drops to a low drone when one player remains, until the next round.
- Audio unlocks on the first tap. Mute button is always available.
- All fonts, scripts, and assets are local. The packaged apps make no internet requests.

## 7. Authority and networking

- The host ticks simulation at 30 Hz and broadcasts snapshots at 15 Hz.
- Clients send fire taps in world coordinates and research purchases. The host decides defense vs offense, ammo, reloads, hits, score, and elimination.
- Snapshots are per player. A Level 3 stealth missile is left out of another player's snapshot until it enters that player's defensive dome. The owner still receives their own missile. Collision and intercept checks still use the full host missile list.
- Disconnects during a match convert that seat to AI so the round can finish.
- `server/game.js`, `server/bots.js`, and `server/room.js` are runtime-agnostic UMD modules so the same `GameRoom` runs in Node/Electron and in the Android WebView.

### UDP LAN beacon
While hosting, the host broadcasts a JSON packet every ~1s to the local subnet broadcast address and `255.255.255.255:41234`:

```json
{ "type": "mmc-host", "id": "...", "hostName": "NOVA", "port": 8788, "players": 2, "maxPlayers": 8, "targetScore": 1500, "status": "lobby", "ts": 0 }
```

Joiners listen on UDP `41234`, take the sender IPv4 from the packet remote address, expire hosts after ~4.5s, and show a live list.

### Game transport
Joiners connect to `ws://<host-lan-ip>:<port>/ws` (default `8788`) using the existing authoritative message protocol (`hello`, `host`, `join`, `settings`, `start`, `fire`, `research`, `state`).

Desktop hosts run the Node HTTP/WebSocket server inside Electron. Android hosts run `LanMultiplayerPlugin` with Java-WebSocket and bridge sockets to the WebView `GameRoom`.

## 8. Build and run

### Linux AppImage
```bash
npm install
npm run dist:linux
chmod +x dist/*.AppImage
./dist/*.AppImage
```

### Windows portable `.exe`
```bash
npm install
npm run dist:win
```
Start the generated portable executable. No installer is used.

### Android APK
```bash
npm install
npm run cap:sync
cd android && ./gradlew assembleDebug
```
Install `android/app/build/outputs/apk/debug/app-debug.apk`.

### Local Wi-Fi session
1. Put every device on the same Wi-Fi router. Internet is optional and unused.
2. Host taps **Host Game**.
3. Joiners wait for **Wi-Fi Hosts**, or enter the host LAN IP under **Manual LAN IP**.
4. Allow UDP `41234` and TCP `8788` if a desktop firewall prompts.

GitHub Actions workflow `.github/workflows/build-offline.yml` builds the AppImage, portable `.exe`, and signed debug APK. After those jobs succeed on `off-line`, `workflow_dispatch`, or a `v*-offline` tag, the workflow publishes a GitHub Release with:

- `multiplayer-missile-command-offline-android.apk`
- `multiplayer-missile-command-offline-linux.AppImage`
- `multiplayer-missile-command-offline-windows.exe`

Branch builds update the `offline-latest` release. Tag builds publish that tag.

## 9. Project layout

```
SPEC.md                      This document
server/game.js               Authoritative simulation (runtime-agnostic)
server/bots.js               AI seats (runtime-agnostic)
server/room.js               GameRoom lobby + match loop
server/beacon.js             Node UDP discovery
server/index.js              Node LAN HTTP/WebSocket host
electron/                    Desktop main + preload
android/                     Capacitor project + LanMultiplayerPlugin
public/                      Canvas client, LAN bridge, audio
shared/                      Constants, UUID helper, beacon protocol
test/                        Simulation and LAN checks
```
