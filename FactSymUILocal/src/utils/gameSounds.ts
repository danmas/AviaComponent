/** Короткие синтезированные звуки. Без файлов. */

let ctx: AudioContext | null = null;
let volume = 0.7;

export function getVolume(): number {
  return volume;
}

export function setVolume(next: number): void {
  volume = Math.max(0, Math.min(1, next));
}

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }
  return ctx;
}

function tone(freq: number, duration: number, type: OscillatorType = 'sine', gain = 0.15): void {
  if (volume <= 0) return;
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain * volume, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
  osc.connect(g);
  g.connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + duration);
}

export const sounds = {
  coin(): void {
    tone(880, 0.08, 'sine', 0.18);
    setTimeout(() => tone(1320, 0.1, 'sine', 0.14), 60);
  },
  spend(): void {
    tone(440, 0.1, 'triangle', 0.14);
    setTimeout(() => tone(330, 0.12, 'triangle', 0.1), 80);
  },
  stamp(): void {
    tone(200, 0.06, 'square', 0.12);
    setTimeout(() => tone(150, 0.08, 'square', 0.08), 40);
  },
  shred(): void {
    tone(180, 0.15, 'sawtooth', 0.1);
    setTimeout(() => tone(120, 0.2, 'sawtooth', 0.07), 100);
  },
  accept(): void {
    tone(660, 0.07, 'sine', 0.12);
    setTimeout(() => tone(880, 0.1, 'sine', 0.1), 70);
  },
  ready(): void {
    tone(520, 0.08, 'triangle', 0.12);
    setTimeout(() => tone(780, 0.12, 'triangle', 0.1), 90);
  },
  refuse(): void {
    tone(220, 0.12, 'square', 0.08);
    setTimeout(() => tone(160, 0.16, 'square', 0.06), 80);
  },
};