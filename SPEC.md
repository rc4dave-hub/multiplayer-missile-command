# Multiplayer Missile Command — Design Specification

Mobile-first, real-time multiplayer Missile Command. Every threat is fired by a player or a lobby bot. The Node.js server is authoritative. Clients render a full-viewport canvas, speak WebSocket, and install as a PWA.

## 1. Platform, lobby, and discovery

### Client
- Full-viewport HTML5 Canvas, mobile-first touch UI.
- No browser bounce or page scroll. Crisp on phones and desktops (`devicePixelRatio` aware).
- Installable PWA (`manifest.webmanifest` + service worker).

### Pre-match lobby
1. Player enters a callsign (2–16 characters).
2. **Host Game** creates a lobby on the connected server.
3. **Beacon / Local Hosts** lists live hosted games. Tap a host to join. Room codes are not used.

### Local Wi-Fi LAN beaconing
When the Node server runs on a LAN it:
- Advertises each open lobby over **UDP broadcast** on port `41234` once per second.
- Advertises the same lobbies over **mDNS** as `_mmc._tcp.local`.
- Listens for other hosts and expires silent beacons after 4 seconds.

Joining devices that opened any LAN server see the combined host list. Tapping a remote host opens that host’s HTTP origin and joins the advertised lobby.

UDP payload (JSON):

```json
{
  "v": 1,
  "game": "mmc",
  "lobbyId": "…",
  "name": "NOVA's Game",
  "host": "NOVA",
  "players": 2,
  "maxPlayers": 8,
  "phase": "lobby",
  "port": 8787
}
```

### Online / published hosting
UDP and mDNS usually cannot cross the public internet. The same **Beacon / Local Hosts** list is mirrored over WebSockets: every open lobby on the published server appears immediately, and phones join with one tap.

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

## 7. Authority and networking

- Server ticks simulation at 30 Hz and broadcasts snapshots at 15 Hz.
- Clients send fire taps in world coordinates and research purchases. The server decides defense vs offense, ammo, reloads, hits, score, and elimination.
- Snapshots are per player. A Level 3 stealth missile is left out of another player's snapshot until it enters that player's defensive dome. The owner still receives their own missile. Collision and intercept checks still use the full server missile list.
- Disconnects during a match convert that seat to AI so the round can finish.
- Multiple concurrent lobbies can run on one server.

## 8. Local Wi-Fi hosting instructions

Requirements: Node.js 18+ on a computer joined to the same Wi-Fi as the phones.

```bash
npm install
npm start
```

The server listens on `0.0.0.0:8787` unless `PORT` is set.

1. On the host computer, find the LAN IPv4 address (`hostname -I`, `ipconfig`, or Wi-Fi settings).
2. Allow inbound **TCP 8787** (game + WebSocket) and **UDP 41234** (LAN beacons). mDNS uses UDP 5353.
3. On each phone or laptop, open `http://<LAN-IP>:8787`.
4. Enter a callsign. One player taps **Host Game**. Others tap that host in **Beacon / Local Hosts**.
5. Host sets score goal and bots, then taps **Start Match**.

If the beacon list is empty:
- Confirm every device is on the same Wi-Fi, not a guest/client-isolation network.
- Confirm UDP 41234 is not blocked by a firewall.
- Players can still open the host URL directly and tap the lobby once the page loads from that server.

Optional environment variables:
- `PORT` — HTTP/WebSocket port (default `8787`)
- `MMC_DISABLE_BEACON=1` — skip UDP/mDNS (useful on hosts that forbid multicast)

## 9. Online play

Open the published HTTPS URL. The lobby list is served over WebSockets, so several browsers can host and join without room codes. LAN UDP/mDNS is best-effort and may be inactive on cloud hosts; the WebSocket beacon list remains the join path.

## 10. Project layout

```
SPEC.md                 This document
server/index.js         HTTP, WebSocket, lobby, static + PWA
server/game.js          Authoritative simulation
server/bots.js          AI seats
server/beacon.js        UDP broadcast + mDNS
public/                 Canvas client, audio, PWA
shared/constants.js     Shared rules and tuning
test/sim.test.js        Simulation checks
```
