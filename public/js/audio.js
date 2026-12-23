(function (root) {
  const AudioCtx = root.AudioContext || root.webkitAudioContext;
  let ctx = null;
  let master = null;
  let musicGain = null;
  let muted = false;
  let musicNodes = [];
  let intensity = 0.2;
  let droneOnly = false;

  function ensure() {
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);
      musicGain = ctx.createGain();
      musicGain.gain.value = 0.0;
      musicGain.connect(master);
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }

  function envGain(duration, peak) {
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    g.connect(master);
    return g;
  }

  function tone(freq, duration, type, peak, slide) {
    if (!ensure() || muted) return;
    const osc = ctx.createOscillator();
    osc.type = type || "sawtooth";
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slide) osc.frequency.exponentialRampToValueAtTime(slide, ctx.currentTime + duration);
    osc.connect(envGain(duration, peak || 0.2));
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  function noise(duration, peak, hp) {
    if (!ensure() || muted) return;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = hp || 400;
    src.connect(filter);
    filter.connect(envGain(duration, peak || 0.18));
    src.start();
  }

  function stopMusic() {
    for (const node of musicNodes) {
      try {
        node.stop();
      } catch (_) {
        /* already stopped */
      }
    }
    musicNodes = [];
  }

  function startMusic() {
    if (!ensure() || musicNodes.length) return;
    const now = ctx.currentTime;
    const freqs = droneOnly ? [55, 82.5] : [55, 82.5, 110, 164.8];
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i % 2 ? "triangle" : "sine";
      osc.frequency.value = freq;
      g.gain.value = 0.05 + intensity * 0.04;
      osc.connect(g);
      g.connect(musicGain);
      osc.start(now);
      musicNodes.push(osc);
    });
    musicGain.gain.cancelScheduledValues(now);
    musicGain.gain.linearRampToValueAtTime(muted ? 0 : 0.55 + intensity * 0.35, now + 0.4);
  }

  const api = {
    unlock() {
      ensure();
      startMusic();
    },
    setMuted(next) {
      muted = !!next;
      if (master) master.gain.value = muted ? 0 : 0.22;
    },
    isMuted() {
      return muted;
    },
    setMood({ eliminated = 0, alive = 2, playing = false }) {
      intensity = playing ? Math.min(1, 0.2 + eliminated * 0.16) : 0.15;
      const nextDrone = playing && alive <= 1;
      if (nextDrone !== droneOnly) {
        droneOnly = nextDrone;
        stopMusic();
      }
      if (ctx) startMusic();
      if (musicGain && ctx) {
        musicGain.gain.linearRampToValueAtTime(muted ? 0 : 0.4 + intensity * 0.45, ctx.currentTime + 0.3);
      }
    },
    launch(defense) {
      tone(defense ? 420 : 180, 0.16, "sawtooth", 0.16, defense ? 880 : 90);
    },
    intercept() {
      noise(0.18, 0.2, 800);
      tone(660, 0.12, "square", 0.08, 220);
    },
    city() {
      noise(0.4, 0.28, 120);
      tone(90, 0.4, "sawtooth", 0.18, 40);
    },
    ui() {
      tone(520, 0.08, "triangle", 0.08);
    },
  };

  root.MMCAudio = api;
})(window);
