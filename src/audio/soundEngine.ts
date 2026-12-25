/**
 * Procedural Web Audio synthesizer for gentle, tactile architectural SFX.
 * Zero external audio files needed; safe on mobile browsers.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playRoadPlace(): void {
    this.playTone(260, 410, 0.09, 0.07, 'triangle');
  }

  playPropPlace(): void {
    this.playTone(440, 580, 0.075, 0.055, 'sine');
  }

  playDelete(): void {
    this.playTone(280, 150, 0.09, 0.06, 'triangle');
  }

  playSelect(): void {
    this.playTone(520, 560, 0.045, 0.035, 'sine');
  }

  playExpand(): void {
    this.playTone(300, 520, 0.14, 0.065, 'sine');
  }

  playPhaseStartLive(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playTone(392, 392, 0.16, 0.05, 'sine');
    setTimeout(() => this.playTone(523.25, 523.25, 0.2, 0.055, 'sine'), 85);
    setTimeout(() => this.playTone(659.25, 659.25, 0.28, 0.05, 'sine'), 170);
  }

  playPhaseCreative(): void {
    this.playTone(523.25, 392, 0.14, 0.045, 'sine');
  }
}
