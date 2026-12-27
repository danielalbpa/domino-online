// Sons sintetizados da mesa: batida da pedra, toque de passe, gritos e vitória.
let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(value: boolean) {
  muted = value;
}

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function knock(at: number, freq: number, gainPeak: number, dur = 0.09) {
  const audio = ac();
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, at);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, at + dur);
  gain.gain.setValueAtTime(gainPeak, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
  // Estalo seco da pedra na madeira.
  const buffer = audio.createBuffer(1, audio.sampleRate * 0.03, audio.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const noise = audio.createBufferSource();
  noise.buffer = buffer;
  const filter = audio.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2400;
  const noiseGain = audio.createGain();
  noiseGain.gain.setValueAtTime(gainPeak * 0.7, at);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
  noise.connect(filter).connect(noiseGain).connect(audio.destination);
  noise.start(at);
}

function tone(at: number, freq: number, dur: number, type: OscillatorType = "triangle", peak = 0.16) {
  const audio = ac();
  if (!audio) return;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
  osc.connect(gain).connect(audio.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

export const sounds = {
  clack() {
    const audio = ac();
    if (audio) knock(audio.currentTime, 190, 0.5);
  },
  pass() {
    const audio = ac();
    if (!audio) return;
    knock(audio.currentTime, 150, 0.4);
    knock(audio.currentTime + 0.16, 150, 0.4);
  },
  pick() {
    const audio = ac();
    if (audio) knock(audio.currentTime, 320, 0.25, 0.06);
  },
  shuffle() {
    const audio = ac();
    if (!audio) return;
    for (let i = 0; i < 7; i++) knock(audio.currentTime + i * 0.07, 260 + Math.random() * 160, 0.18, 0.05);
  },
  points() {
    const audio = ac();
    if (!audio) return;
    tone(audio.currentTime, 880, 0.16);
    tone(audio.currentTime + 0.1, 1318, 0.22);
  },
  shout() {
    const audio = ac();
    if (!audio) return;
    tone(audio.currentTime, 392, 0.18, "sawtooth", 0.08);
    tone(audio.currentTime + 0.12, 587, 0.18, "sawtooth", 0.08);
    tone(audio.currentTime + 0.24, 784, 0.34, "sawtooth", 0.1);
  },
  error() {
    const audio = ac();
    if (audio) tone(audio.currentTime, 160, 0.22, "square", 0.07);
  },
  win() {
    const audio = ac();
    if (!audio) return;
    [523, 659, 784, 1046].forEach((f, i) => tone(audio.currentTime + i * 0.13, f, 0.34, "triangle", 0.18));
  },
  tick() {
    const audio = ac();
    if (audio) knock(audio.currentTime, 900, 0.12, 0.04);
  },
};
