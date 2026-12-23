(function (root) {
  const AudioCtx = root.AudioContext || root.webkitAudioContext;
  let ctx = null;
  let master = null;
  let musicGain = null;
  let sfxGain = null;
  let muted = false;
  let unlocked = false;
  let musicNodes = [];
  let intensity = 0.2;
  let droneOnly = false;
  let playing = false;
  let scheduler = null;
  let nextNoteTime = 0;
  let beat = 0;
  let musicFilter = null;

  function ensure() {
    if (!AudioCtx) return null;
    if (!ctx) {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.9;
      master.connect(ctx.destination);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.95;
      sfxGain.connect(master);

      musicFilter = ctx.createBiquadFilter();
      musicFilter.type = "lowpass";
      musicFilter.frequency.value = 1800;
      musicFilter.Q.value = 0.7;
      musicFilter.connect(master);

      musicGain = ctx.createGain();
      musicGain.gain.value = 0.0;
      musicGain.connect(musicFilter);
    }
    if (ctx.state === "suspended") {
      const resume = ctx.resume();
      if (resume && typeof resume.catch === "function") resume.catch(() => {});
    }
    return ctx;
  }

  function unlockFromGesture() {
    if (!ensure()) return;
    unlocked = true;
    try {
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(master);
      src.start(0);
    } catch (_) {
      /* ignore unlock probe failures */
    }
    if (ctx.state === "suspended") {
      const resume = ctx.resume();
      if (resume && typeof resume.then === "function") {
        resume.then(() => startMusic()).catch(() => {});
      }
    }
    startMusic();
  }

  function envGain(duration, peak, dest) {
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    g.connect(dest || sfxGain);
    return g;
  }

  function tone(freq, duration, type, peak, slide) {
    if (!ensure() || muted) return;
    const osc = ctx.createOscillator();
    osc.type = type || "sawtooth";
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slide), ctx.currentTime + duration);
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

  function stopNodes() {
    for (const node of musicNodes) {
      try {
        node.stop();
      } catch (_) {
        /* already stopped */
      }
    }
    musicNodes = [];
  }

  function startDrones() {
    if (!ctx || musicNodes.length) return;
    const now = ctx.currentTime;
    const freqs = droneOnly ? [46.25, 69.3] : [55, 82.4, 110];
    freqs.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? "sine" : "triangle";
      osc.frequency.value = freq;
      g.gain.value = droneOnly ? 0.11 : 0.07 + intensity * 0.03;
      osc.connect(g);
      g.connect(musicGain);
      osc.start(now);
      musicNodes.push(osc);
    });
  }

  function playPulse(time, freq, duration, type, peak) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(peak, time + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    osc.connect(g);
    g.connect(musicGain);
    osc.start(time);
    osc.stop(time + duration + 0.03);
  }

  function scheduleBeat(time, step) {
    if (droneOnly) {
      if (step % 4 === 0) playPulse(time, 46.25, 0.7, "sine", 0.16);
      return;
    }
    const bass = [55, 55, 65.4, 49];
    const arp = [220, 261.6, 329.6, 392, 329.6, 261.6, 196, 246.9];
    playPulse(time, bass[step % bass.length], 0.28, "sawtooth", 0.09 + intensity * 0.05);
    if (playing) {
      playPulse(time, arp[step % arp.length], 0.18, "triangle", 0.07 + intensity * 0.06);
      if (step % 2 === 0) playPulse(time, 880, 0.05, "square", 0.025 + intensity * 0.02);
    } else if (step % 2 === 0) {
      playPulse(time, arp[step % arp.length] * 0.5, 0.22, "sine", 0.05);
    }
  }

  function tickScheduler() {
    if (!ctx || muted || !musicGain) return;
    if (ctx.state !== "running") return;
    const tempo = droneOnly ? 0.72 : playing ? Math.max(0.28, 0.4 - intensity * 0.08) : 0.52;
    if (nextNoteTime < ctx.currentTime - 0.5) nextNoteTime = ctx.currentTime;
    while (nextNoteTime < ctx.currentTime + 0.25) {
      scheduleBeat(nextNoteTime, beat);
      nextNoteTime += tempo;
      beat += 1;
    }
    const target = muted ? 0 : droneOnly ? 0.42 : playing ? 0.62 + intensity * 0.22 : 0.38;
    musicGain.gain.cancelScheduledValues(ctx.currentTime);
    musicGain.gain.linearRampToValueAtTime(target, ctx.currentTime + 0.18);
    if (musicFilter) {
      musicFilter.frequency.linearRampToValueAtTime(droneOnly ? 420 : 1400 + intensity * 1600, ctx.currentTime + 0.25);
    }
  }

  function startMusic() {
    if (!ensure()) return;
    startDrones();
    if (!scheduler) {
      nextNoteTime = ctx.currentTime + 0.05;
      scheduler = root.setInterval(tickScheduler, 40);
    }
    tickScheduler();
  }

  function applyMute() {
    if (!master) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setValueAtTime(muted ? 0 : 0.9, ctx.currentTime);
  }

  const api = {
    unlock() {
      unlockFromGesture();
    },
    setMuted(next) {
      muted = !!next;
      if (!ensure()) return;
      applyMute();
      if (!muted) unlockFromGesture();
    },
    isMuted() {
      return muted;
    },
    setMood({ eliminated = 0, alive = 2, playing: inMatch = false }) {
      intensity = inMatch ? Math.min(1, 0.22 + eliminated * 0.18) : 0.16;
      playing = !!inMatch;
      const nextDrone = inMatch && alive <= 1;
      if (nextDrone !== droneOnly) {
        droneOnly = nextDrone;
        stopNodes();
      }
      if (unlocked || ctx) startMusic();
    },
    launch(defense) {
      tone(defense ? 420 : 180, 0.16, "sawtooth", 0.2, defense ? 880 : 90);
    },
    intercept() {
      noise(0.18, 0.24, 800);
      tone(660, 0.12, "square", 0.1, 220);
    },
    city() {
      noise(0.4, 0.32, 120);
      tone(90, 0.4, "sawtooth", 0.22, 40);
    },
    ui() {
      tone(520, 0.08, "triangle", 0.1);
    },
    status() {
      return {
        unlocked,
        muted,
        playing,
        droneOnly,
        intensity,
        context: ctx ? ctx.state : "none",
        musicGain: musicGain ? musicGain.gain.value : 0,
        masterGain: master ? master.gain.value : 0,
        drones: musicNodes.length,
      };
    },
  };

  root.MMCAudio = api;
})(window);
