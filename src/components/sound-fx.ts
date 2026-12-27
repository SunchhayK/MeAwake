"use client";

/**
 * Lightweight synthesized cozy pixel SFX using the Web Audio API.
 * Zero external audio files; gracefully no-ops on SSR or restricted browsers.
 */

const MUTE_KEY = "meawake_sfx_muted";

let ctx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
let mutedCache: boolean | null = null;
let userGestureSeen = false;
const lastPlayed = new Map<string, number>();

if (typeof window !== "undefined") {
  const unlock = () => {
    userGestureSeen = true;
  };
  window.addEventListener("pointerdown", unlock, { once: true, passive: true });
  window.addEventListener("keydown", unlock, { once: true, passive: true });
}

function canUseStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function isSfxMuted(): boolean {
  if (mutedCache !== null) return mutedCache;
  if (!canUseStorage()) return false;
  try {
    mutedCache = window.localStorage.getItem(MUTE_KEY) === "1";
    return mutedCache;
  } catch {
    mutedCache = false;
    return false;
  }
}

export function setSfxMuted(muted: boolean): void {
  mutedCache = muted;
  if (muted) stopRecordPlayerMusic();
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!userGestureSeen) return null;
  if (isSfxMuted()) return null;
  const AudioCtx =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) {
    try {
      ctx = new AudioCtx();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

function throttled(key: string, minMs: number): boolean {
  const now = performance.now();
  const prev = lastPlayed.get(key) ?? 0;
  if (now - prev < minMs) return true;
  lastPlayed.set(key, now);
  return false;
}

function getNoiseBuffer(ac: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ac.sampleRate) return noiseBuffer;
  const len = Math.floor(ac.sampleRate * 0.35);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  noiseBuffer = buf;
  return buf;
}

function tone(
  ac: AudioContext,
  opts: {
    type?: OscillatorType;
    freq: number;
    endFreq?: number;
    startOffset?: number;
    duration: number;
    volume?: number;
  },
) {
  const now = ac.currentTime + (opts.startOffset ?? 0);
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = opts.type ?? "triangle";
  osc.frequency.setValueAtTime(opts.freq, now);
  if (opts.endFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), now + opts.duration);
  }
  const vol = opts.volume ?? 0.08;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(vol, now + Math.min(0.015, opts.duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

/** Cute soft duck quack (pitch-bent triangle through gentle bandpass). */
export function playQuack(): void {
  if (throttled("quack", 120)) return;
  const ac = getContext();
  if (!ac) return;
  const now = ac.currentTime;

  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = "sawtooth";
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(700, now + 0.045);
  osc.frequency.exponentialRampToValueAtTime(400, now + 0.145);

  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1150, now);
  filter.Q.setValueAtTime(2.6, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.075, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.17);
}

/** Blissful soft double-chirp for rubbing/stroking the duck. */
export function playChirp(): void {
  if (throttled("chirp", 260)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 660, endFreq: 880, duration: 0.09, volume: 0.07 });
  tone(ac, { type: "sine", freq: 880, endFreq: 1046, startOffset: 0.09, duration: 0.12, volume: 0.065 });
}

/** Playful ascending pentatonic flutter for Zoomies! */
export function playZoomies(): void {
  if (throttled("zoomies", 500)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [523.25, 587.33, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => {
    tone(ac, { type: "triangle", freq: n, startOffset: i * 0.055, duration: 0.12, volume: 0.065 });
  });
}

/** Subtle tiny wood-floor footstep tap. */
export function playFootstep(): void {
  if (throttled("step", 220)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 210 + Math.random() * 45, endFreq: 120, duration: 0.04, volume: 0.025 });
}

/** Warm cozy UI/object pluck. */
export function playTap(): void {
  if (throttled("tap", 60)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "triangle", freq: 440, endFreq: 523.25, duration: 0.075, volume: 0.055 });
}

/** Cute double munch sound at the food bowl. */
export function playEat(): void {
  if (throttled("eat", 250)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "triangle", freq: 340, endFreq: 210, startOffset: 0, duration: 0.065, volume: 0.07 });
  tone(ac, { type: "triangle", freq: 390, endFreq: 230, startOffset: 0.11, duration: 0.065, volume: 0.07 });
  tone(ac, { type: "triangle", freq: 430, endFreq: 250, startOffset: 0.22, duration: 0.07, volume: 0.065 });
}

/** Soft filtered noise rustle for the potted plant leaves. */
export function playRustle(): void {
  if (throttled("rustle", 180)) return;
  const ac = getContext();
  if (!ac) return;
  const now = ac.currentTime;
  const src = ac.createBufferSource();
  src.buffer = getNoiseBuffer(ac);
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(2200, now);
  filter.frequency.exponentialRampToValueAtTime(1400, now + 0.22);
  filter.Q.setValueAtTime(1.4, now);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.06, now + 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ac.destination);
  src.start(now);
  src.stop(now + 0.28);
}

/** Sparkling music-box chime for snow window and snow globe. */
export function playSnowChime(): void {
  if (throttled("snow", 220)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [1046.5, 1318.5, 1568.0];
  notes.forEach((n, i) => {
    tone(ac, { type: "sine", freq: n, startOffset: i * 0.065, duration: 0.28, volume: 0.045 });
  });
}

/** Warm sunlit chord swell for the Home morning window. */
export function playSunbeam(): void {
  if (throttled("sun", 280)) return;
  const ac = getContext();
  if (!ac) return;
  const chord = [523.25, 659.25, 783.99];
  chord.forEach((n, i) => {
    tone(ac, { type: "sine", freq: n, startOffset: i * 0.035, duration: 0.36, volume: 0.04 });
  });
}

/** Soft sleepy two-note lullaby sigh when tucking into the bed. */
export function playNap(): void {
  if (throttled("nap", 260)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 440, endFreq: 392, startOffset: 0, duration: 0.22, volume: 0.05 });
  tone(ac, { type: "sine", freq: 349.23, endFreq: 293.66, startOffset: 0.2, duration: 0.32, volume: 0.045 });
}

/** Joyful cozy 4-note level-up / quest completion arpeggio. */
export function playLevelUp(): void {
  if (throttled("level", 400)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => {
    tone(ac, { type: "triangle", freq: n, startOffset: i * 0.075, duration: 0.24, volume: 0.07 });
  });
}

/** Gentle hollow tap when nudging the egg. */
export function playEggWiggle(): void {
  if (throttled("egg", 120)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 300, endFreq: 420, duration: 0.08, volume: 0.06 });
}

/** Cute bubbly water splash when hopping into or playing in the duck pond! */
export function playSplash(): void {
  if (throttled("splash", 180)) return;
  const ac = getContext();
  if (!ac) return;
  const now = ac.currentTime;
  const src = ac.createBufferSource();
  src.buffer = getNoiseBuffer(ac);
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(900, now);
  filter.frequency.exponentialRampToValueAtTime(2100, now + 0.16);
  filter.Q.setValueAtTime(1.8, now);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.085, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ac.destination);
  src.start(now);
  src.stop(now + 0.26);

  // Cute rising water bubble blips
  tone(ac, { type: "sine", freq: 380, endFreq: 760, startOffset: 0.04, duration: 0.085, volume: 0.05 });
  tone(ac, { type: "sine", freq: 520, endFreq: 980, startOffset: 0.12, duration: 0.09, volume: 0.045 });
}

/** Cozy tactile light switch click for Mushroom Lamp & Stone Garden Lantern. */
export function playClick(): void {
  if (throttled("click", 80)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "triangle", freq: 720, endFreq: 320, duration: 0.045, volume: 0.065 });
  tone(ac, { type: "sine", freq: 1180, endFreq: 860, startOffset: 0.02, duration: 0.035, volume: 0.03 });
}

/** Adorable rubber-duck squeak for the Mini Duck Plushie! */
export function playSqueak(): void {
  if (throttled("squeak", 140)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 880, endFreq: 1460, startOffset: 0, duration: 0.075, volume: 0.06 });
  tone(ac, { type: "sine", freq: 1420, endFreq: 960, startOffset: 0.065, duration: 0.09, volume: 0.05 });
}

/** Crystalline glass wind-chime chord for the Glass Wind Chime! */
export function playWindChime(): void {
  if (throttled("windchime", 240)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [1318.5, 1568.0, 1975.5, 2349.3, 2637.0];
  notes.forEach((n, i) => {
    tone(ac, { type: "sine", freq: n, startOffset: i * 0.075, duration: 0.55, volume: 0.036 });
  });
}

/** Warm twinkling fairy-lights sparkle chime. */
export function playChime(): void {
  if (throttled("chime", 200)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [783.99, 1046.5, 1318.5];
  notes.forEach((n, i) => {
    tone(ac, { type: "sine", freq: n, startOffset: i * 0.06, duration: 0.32, volume: 0.042 });
  });
}

export type PetVoiceSpecies = "duck" | "cat" | "bunny" | "frog" | "corgi";

/** Soft gentle cat chirp/meow with a subtle warm purr underneath. */
export function playMeow(): void {
  if (throttled("meow", 160)) return;
  const ac = getContext();
  if (!ac) return;
  const now = ac.currentTime;

  const osc = ac.createOscillator();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();

  osc.type = "triangle";
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(780, now + 0.065);
  osc.frequency.exponentialRampToValueAtTime(490, now + 0.21);

  filter.type = "lowpass";
  filter.frequency.setValueAtTime(1850, now);
  filter.Q.setValueAtTime(1.2, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.07, now + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.23);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.24);

  // Subtle cozy purr rumble tail
  tone(ac, { type: "triangle", freq: 180, endFreq: 155, startOffset: 0.08, duration: 0.14, volume: 0.022 });
}

/** Light bouncy bunny hop boing followed by a tiny nose squeak. */
export function playBunnyHop(): void {
  if (throttled("bunny", 140)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "sine", freq: 280, endFreq: 640, startOffset: 0, duration: 0.1, volume: 0.06 });
  tone(ac, { type: "sine", freq: 760, endFreq: 960, startOffset: 0.075, duration: 0.055, volume: 0.042 });
}

/** Cozy two-tone frog ribbit croak. */
export function playRibbit(): void {
  if (throttled("ribbit", 180)) return;
  const ac = getContext();
  if (!ac) return;
  const croak = (offset: number, startFreq: number, endFreq: number, dur: number) => {
    const start = ac.currentTime + offset;
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(startFreq, start);
    osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);

    filter.type = "bandpass";
    filter.frequency.setValueAtTime(640, start);
    filter.Q.setValueAtTime(3.0, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.062, start + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.015);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ac.destination);
    osc.start(start);
    osc.stop(start + dur + 0.025);
  };
  croak(0, 155, 250, 0.085);
  croak(0.11, 190, 300, 0.095);
}

/** Playful tiny corgi double-yip bark. */
export function playCorgiBark(): void {
  if (throttled("bark", 180)) return;
  const ac = getContext();
  if (!ac) return;
  const yip = (offset: number, base: number, peak: number, end: number) => {
    const start = ac.currentTime + offset;
    const osc = ac.createOscillator();
    const filter = ac.createBiquadFilter();
    const gain = ac.createGain();

    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(base, start);
    osc.frequency.exponentialRampToValueAtTime(peak, start + 0.03);
    osc.frequency.exponentialRampToValueAtTime(end, start + 0.09);

    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1100, start);
    filter.Q.setValueAtTime(1.6, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.072, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.1);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ac.destination);
    osc.start(start);
    osc.stop(start + 0.11);
  };
  yip(0, 430, 620, 340);
  yip(0.13, 470, 690, 360);
}

/** Warm gentle rattling pour ticks for filling the kibble bowl. */
export function playPourKibble(): void {
  if (throttled("kibble", 260)) return;
  const ac = getContext();
  if (!ac) return;
  const pitches = [480, 560, 420, 610, 510, 450];
  pitches.forEach((freq, i) => {
    tone(ac, {
      type: "triangle",
      freq,
      endFreq: freq * 0.55,
      startOffset: i * 0.042,
      duration: 0.032,
      volume: Math.max(0.025, 0.048 - i * 0.003),
    });
  });
}

/** Soft wicker shake rustle for opening or rummaging in the picnic basket. */
export function playBasketRustle(): void {
  if (throttled("basket", 200)) return;
  const ac = getContext();
  if (!ac) return;
  const now = ac.currentTime;
  const src = ac.createBufferSource();
  src.buffer = getNoiseBuffer(ac);
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1400, now);
  filter.frequency.exponentialRampToValueAtTime(950, now + 0.1);
  filter.frequency.exponentialRampToValueAtTime(1500, now + 0.21);
  filter.Q.setValueAtTime(1.8, now);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.055, now + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(ac.destination);
  src.start(now);
  src.stop(now + 0.25);

  tone(ac, { type: "triangle", freq: 300, endFreq: 240, startOffset: 0.03, duration: 0.045, volume: 0.024 });
  tone(ac, { type: "triangle", freq: 350, endFreq: 270, startOffset: 0.11, duration: 0.045, volume: 0.024 });
}

/** Sparkling hidden-gift discovery arpeggio. */
export function playGiftChime(): void {
  if (throttled("gift", 350)) return;
  const ac = getContext();
  if (!ac) return;
  const notes = [523.25, 659.25, 783.99, 1046.5, 1174.66, 1567.98];
  notes.forEach((freq, i) => {
    tone(ac, {
      type: i % 2 === 0 ? "triangle" : "sine",
      freq,
      startOffset: i * 0.055,
      duration: i === notes.length - 1 ? 0.42 : 0.24,
      volume: i === notes.length - 1 ? 0.052 : 0.046,
    });
  });
}

/** Cozy upbeat picnic bell chord fanfare. */
export function playFeastFanfare(): void {
  if (throttled("feast", 450)) return;
  const ac = getContext();
  if (!ac) return;
  const pickup = [349.23, 440.0, 523.25];
  pickup.forEach((freq, i) => {
    tone(ac, { type: "triangle", freq, startOffset: i * 0.045, duration: 0.16, volume: 0.05 });
  });
  const chord = [698.46, 880.0, 1046.5];
  chord.forEach((freq, i) => {
    tone(ac, { type: "sine", freq, startOffset: 0.14 + i * 0.02, duration: 0.48, volume: 0.042 });
  });
}

/** Soft wooden doorway click and footsteps for room transitions. */
export function playDoorStep(): void {
  if (throttled("doorstep", 180)) return;
  const ac = getContext();
  if (!ac) return;
  tone(ac, { type: "triangle", freq: 360, endFreq: 190, startOffset: 0, duration: 0.055, volume: 0.05 });
  tone(ac, { type: "sine", freq: 220, endFreq: 110, startOffset: 0.08, duration: 0.045, volume: 0.036 });
  tone(ac, { type: "sine", freq: 250, endFreq: 125, startOffset: 0.17, duration: 0.045, volume: 0.032 });
}

/** Dispatches the cozy chiptune voice SFX for a given pet species. */
export function playPetVoice(species: PetVoiceSpecies): void {
  switch (species) {
    case "duck":
      playQuack();
      break;
    case "cat":
      playMeow();
      break;
    case "bunny":
      playBunnyHop();
      break;
    case "frog":
      playRibbit();
      break;
    case "corgi":
      playCorgiBark();
      break;
  }
}

// -------------------- Looping Lo-Fi Pentatonic Record Player --------------------

const LOFI_NOTES = [
  523.25, // C5
  659.25, // E5
  587.33, // D5
  783.99, // G5
  659.25, // E5
  523.25, // C5
  440.0,  // A4
  392.0,  // G4
  440.0,  // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  783.99, // G5
  659.25, // E5
];

let recordTimer: ReturnType<typeof setInterval> | null = null;
let recordStep = 0;

export function startRecordPlayerMusic(): void {
  stopRecordPlayerMusic();
  if (typeof window === "undefined" || isSfxMuted()) return;
  const playNote = () => {
    if (isSfxMuted()) {
      stopRecordPlayerMusic();
      return;
    }
    const ac = getContext();
    if (!ac) return;
    const freq = LOFI_NOTES[recordStep % LOFI_NOTES.length]!;
    tone(ac, { type: "sine", freq, duration: 0.42, volume: 0.032 });
    if (recordStep % 4 === 0) {
      tone(ac, { type: "triangle", freq: freq * 0.5, duration: 0.65, volume: 0.022 });
    }
    recordStep += 1;
  };
  playNote();
  recordTimer = setInterval(playNote, 560);
}

export function stopRecordPlayerMusic(): void {
  if (recordTimer) {
    clearInterval(recordTimer);
    recordTimer = null;
  }
}
