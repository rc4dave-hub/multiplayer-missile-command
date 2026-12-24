# Multiplayer Missile Command

Mobile-first real-time multiplayer Missile Command. Host a match, join from the beacon list, and fight across a scaling ring of cities, launchers, and defensive domes.

See [SPEC.md](./SPEC.md) for the full design and local Wi-Fi hosting instructions.

## Stealth Missiles

The firing player always sees their own stealth shot, drawn translucent so the path stays readable. Other players see:

- **Level 0:** full warhead and trail
- **Level 1:** a brief fading launch tail, then no trail in open space; the missile and a short terminal trail appear once it enters a defensive dome
- **Level 2:** a shorter launch flash, then faint periodic blips until the missile enters a defensive dome
- **Level 3:** invisible outside a player's dome, including no blips; the missile appears only after it crosses that dome boundary

Dome entry uses the same arc and radius check as defensive turret fire.

## Run

```bash
npm install
npm start
```

Open `http://localhost:8787`. On a LAN, other devices open `http://<host-lan-ip>:8787`.

## Test

```bash
npm test
```
