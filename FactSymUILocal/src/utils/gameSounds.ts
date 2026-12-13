/** Короткие синтезированные звуки. Без файлов. */

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

function tone(freq: number, duration: number, type: OscillatorType = 'sine', gain = 0.15): void {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + duration);
  osc.connect(g);
  g.connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + duration);
}

export const sounds = {
  coin(): void {
    tone(880, 0.08, 'sine', 0.12);
    setTimeout(() => tone(1320, 0.1, 'sine', 0.1), 60);
  },
  spend(): void {
    tone(440, 0.1, 'triangle', 0.1);
    setTimeout(() => tone(330, 0.12, 'triangle', 0.08), 80);
  },
  stamp(): void {
    tone(200, 0.06, 'square', 0.08);
    setTimeout(() => tone(150, 0.08, 'square', 0.06), 40);
  },
  shred(): void {
    tone(180, 0.15, 'sawtooth', 0.06);
    setTimeout(() => tone(120, 0.2, 'sawtooth', 0.04), 100);
  },
};
