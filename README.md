# Multiplayer Missile Command

Mobile-first real-time multiplayer Missile Command. Open the hosted server, host a match or join an open game, and fight across a scaling ring of cities, launchers, and defensive domes.

See [SPEC.md](./SPEC.md) for the full design and hosting instructions.

`main` is for direct hosted play, such as TrueNAS. Standalone local-LAN discovery is planned for a future branch.

## Run

```bash
npm install
npm start
```

Open `http://localhost:8787`. Other devices open the same server URL, for example `http://<host>:8787` or the published HTTPS address.

## Test

```bash
npm test
```
