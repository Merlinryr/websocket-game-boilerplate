/** `locked`: the browser waits for a user gesture before allowing audio. */
export type SoundStatus = "locked" | "on" | "muted";

type Voice = { ctx: AudioContext; out: AudioNode; at: number };

const tone = ({ ctx, out, at }: Voice, freq: number, duration: number, type: OscillatorType = "sine", gain = 0.14, endFreq?: number) => {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (endFreq !== undefined) osc.frequency.exponentialRampToValueAtTime(endFreq, at + duration);
  env.gain.setValueAtTime(gain, at);
  env.gain.exponentialRampToValueAtTime(0.001, at + duration);
  osc.connect(env).connect(out);
  osc.start(at);
  osc.stop(at + duration);
};

export const SOUNDS = {
  tap: (voice: Voice) => tone(voice, 520, 0.05, "triangle", 0.08, 320),
  join: (voice: Voice) => {
    tone(voice, 440, 0.09, "triangle", 0.1);
    tone({ ...voice, at: voice.at + 0.07 }, 660, 0.14, "triangle", 0.1);
  },
  ready: (voice: Voice) => tone(voice, 587, 0.1, "sine", 0.1, 784),
  reveal: (voice: Voice) => {
    tone(voice, 330, 0.12, "triangle", 0.12, 495);
    tone({ ...voice, at: voice.at + 0.1 }, 660, 0.22, "sine", 0.12);
  },
  error: (voice: Voice) => tone(voice, 210, 0.16, "sawtooth", 0.08, 130),
} as const;

export type SoundName = keyof typeof SOUNDS;

const STORAGE_KEY = "game-sound";
let status: SoundStatus = "locked";
let notify: (status: SoundStatus) => void = () => {};
let audio: { ctx: AudioContext; out: AudioNode } | undefined;

function createMixer(ctx: BaseAudioContext): AudioNode {
  const out = new GainNode(ctx);
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -12, knee: 10, ratio: 8, attack: 0.002, release: 0.2 });
  out.connect(limiter);
  limiter.connect(ctx.destination);
  return out;
}

async function open() {
  if (!audio) {
    const ctx = new AudioContext();
    audio = { ctx, out: createMixer(ctx) };
  }
  await audio.ctx.resume();
}

export function startSound(onStatus: (status: SoundStatus) => void) {
  notify = onStatus;
  try {
    if (localStorage.getItem(STORAGE_KEY) === "muted") status = "muted";
  } catch {}
  notify(status);
  const wake = async ({ type, target }: Event) => {
    if (status === "muted") return;
    if (status === "locked") {
      status = "on";
      notify(status);
    }
    await open();
    if (type === "click" && target instanceof Element && target.closest("button:not(.dev button)")) playSound("tap");
  };
  document.addEventListener("click", wake);
  document.addEventListener("keydown", wake);
}

export function toggleSound() {
  status = status === "on" ? "muted" : "on";
  notify(status);
  if (status === "muted") audio?.ctx.suspend();
  try {
    localStorage.setItem(STORAGE_KEY, status);
  } catch {}
}

export function playSound(name: SoundName) {
  if (status !== "on" || audio?.ctx.state !== "running") return;
  SOUNDS[name]({ ...audio, at: audio.ctx.currentTime + 0.01 });
}
