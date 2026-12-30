/** sound.ts — buzzers you can hear. */
export class SoundBoard {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private readonly voices = new Map<string, { osc: OscillatorNode; gain: GainNode }>();
  private muted = false;

  /** Call from a click. */
  unlock() {
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.out = this.ctx.createGain();
        this.out.gain.value = this.muted ? 0 : 0.06;
        this.out.connect(this.ctx.destination);
      }
      void this.ctx.resume();
    } catch {
      // No sound device: the buzzer still shows its notes.
    }
  }

  play(id: string, frequency: number) {
    if (!this.ctx || !this.out) return;
    let voice = this.voices.get(id);
    if (!voice) {
      if (!frequency) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      gain.gain.value = 0;
      osc.connect(gain).connect(this.out);
      osc.start();
      voice = { osc, gain };
      this.voices.set(id, voice);
    }
    const now = this.ctx.currentTime;
    if (frequency) voice.osc.frequency.setValueAtTime(frequency, now);
    // A tiny fade avoids clicks.
    voice.gain.gain.setTargetAtTime(frequency ? 1 : 0, now, 0.004);
  }

  mute(muted: boolean) {
    this.muted = muted;
    if (this.out) this.out.gain.value = muted ? 0 : 0.06;
  }

  silence() {
    for (const { osc } of this.voices.values()) osc.stop();
    this.voices.clear();
  }
}
