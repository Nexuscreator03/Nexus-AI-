// Futuristic Cyber Audio Synthesizer via Web Audio API (zero external assets needed)

export type AlarmToneId = 'crystal' | 'classic' | 'nexus' | 'ultron';

export interface AlarmToneOption {
  id: AlarmToneId;
  label: string;
  desc: string;
}

export const ALARM_TONE_OPTIONS: AlarmToneOption[] = [
  { id: 'crystal', label: 'Cristal', desc: 'Suave & luminoso' },
  { id: 'classic', label: 'Clássico', desc: 'Bipe de despertador' },
  { id: 'nexus', label: 'Nexus', desc: 'Pulso futurista' },
  { id: 'ultron', label: 'Ultron', desc: 'Alerta intenso' },
];

class CyberAudio {
  private ctx: AudioContext | null = null;
  private soundEnabled: boolean = true;

  constructor() {
    try {
      const saved = localStorage.getItem('nexus_sound_enabled');
      if (saved !== null) {
        this.soundEnabled = saved === 'true';
      }
    } catch {}
  }

  public isEnabled(): boolean {
    return this.soundEnabled;
  }

  public setEnabled(enabled: boolean) {
    this.soundEnabled = enabled;
    try {
      localStorage.setItem('nexus_sound_enabled', String(enabled));
    } catch {}
  }

  private initCtx(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType = 'sine',
    volume = 0.04,
    delay = 0
  ) {
    if (!this.soundEnabled) return;
    try {
      const ctx = this.initCtx();
      if (!ctx) return;
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, start);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + duration);
      }
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(volume, start + Math.min(0.01, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.01);
    } catch {}
  }

  // Standard crisp cyber tap
  public playClick() {
    this.playTone(760, 1180, 0.045, 'sine', 0.035);
  }

  // Distinct ON / OFF toggle chirp
  public playToggle(isOn: boolean) {
    if (isOn) {
      this.playTone(540, 810, 0.055, 'triangle', 0.04, 0);
      this.playTone(810, 1140, 0.065, 'sine', 0.04, 0.045);
    } else {
      this.playTone(780, 520, 0.06, 'sine', 0.035, 0);
      this.playTone(520, 360, 0.065, 'triangle', 0.03, 0.045);
    }
  }

  // Bright double-sparkle ping for copying words, snippets, code or links
  public playCopy() {
    this.playTone(1046.5, 1318.5, 0.05, 'sine', 0.035, 0);
    this.playTone(1567.98, 1760, 0.09, 'sine', 0.04, 0.045);
  }

  // Smooth UI drawer / modal / menu pop
  public playTab() {
    this.playTone(420, 680, 0.07, 'sine', 0.03, 0);
    this.playTone(680, 920, 0.05, 'triangle', 0.025, 0.035);
  }

  // Crystalline shimmer for theme changes
  public playTheme() {
    this.playTone(587.33, 587.33, 0.1, 'sine', 0.032, 0);
    this.playTone(880, 880, 0.12, 'sine', 0.032, 0.04);
    this.playTone(1174.66, 1318.51, 0.16, 'triangle', 0.03, 0.08);
  }

  // Cheerful ascending harmonic for positive feedback / favorites
  public playLike() {
    this.playTone(523.25, 659.25, 0.07, 'sine', 0.038, 0);
    this.playTone(659.25, 783.99, 0.08, 'sine', 0.038, 0.05);
    this.playTone(783.99, 1046.5, 0.14, 'triangle', 0.038, 0.1);
  }

  // Low muted double-tap for negative feedback
  public playDislike() {
    this.playTone(340, 260, 0.07, 'triangle', 0.035, 0);
    this.playTone(250, 180, 0.09, 'sine', 0.035, 0.06);
  }

  // Quick downward sweep for deleting / clearing
  public playDelete() {
    this.playTone(620, 220, 0.09, 'sawtooth', 0.022, 0);
    this.playTone(300, 140, 0.08, 'sine', 0.03, 0.04);
  }

  // Warm soft bell tone for voice/audio actions
  public playVoice() {
    this.playTone(698.46, 880, 0.09, 'sine', 0.04, 0);
    this.playTone(1046.5, 1046.5, 0.14, 'sine', 0.025, 0.05);
  }

  // Soft alert tone on errors
  public playError() {
    this.playTone(240, 190, 0.1, 'sawtooth', 0.025, 0);
    this.playTone(210, 160, 0.12, 'triangle', 0.025, 0.11);
  }

  // Message send chirp
  public playSend() {
    this.playTone(440, 920, 0.11, 'triangle', 0.055, 0);
  }

  // High-tech dual harmonic chime on response completion
  public playReceive() {
    this.playTone(659.25, 659.25, 0.22, 'sine', 0.038, 0);
    this.playTone(987.77, 987.77, 0.22, 'sine', 0.038, 0.05);
    this.playTone(1318.51, 1318.51, 0.25, 'sine', 0.038, 0.1);
  }

  // Subtle neural pulse while AI begins thinking
  public playNeuralPulse() {
    this.playTone(170, 320, 0.12, 'sawtooth', 0.018, 0);
  }

  private alarmTimer: number | null = null;
  private alarmActive: boolean = false;
  private alarmDucked: boolean = false;
  private alarmTone: AlarmToneId = 'crystal';
  private alarmVolume: number = 0.85;
  private alarmGain: GainNode | null = null;
  private alarmNodes: OscillatorNode[] = [];
  private reminderChimeNodes: OscillatorNode[] = [];

  public unlock(): void {
    try {
      const ctx = this.initCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {}
  }

  public isAlarmLooping(): boolean {
    return this.alarmActive;
  }

  public setAlarmVolume(volumePercent: number): void {
    const clamped = Math.max(0, Math.min(100, Number(volumePercent) || 0));
    this.alarmVolume = clamped / 100;
    this.applyAlarmMasterGain();
  }

  public setAlarmTone(tone: AlarmToneId): void {
    this.alarmTone = ALARM_TONE_OPTIONS.some((t) => t.id === tone) ? tone : 'crystal';
  }

  private applyAlarmMasterGain(): void {
    try {
      if (this.alarmGain && this.ctx) {
        const target = this.alarmVolume * (this.alarmDucked ? 0.14 : 1);
        const now = this.ctx.currentTime;
        this.alarmGain.gain.cancelScheduledValues(now);
        this.alarmGain.gain.setTargetAtTime(target, now, 0.05);
      }
    } catch {}
  }

  public setAlarmDucked(ducked: boolean): void {
    this.alarmDucked = ducked;
    this.applyAlarmMasterGain();
  }

  private scheduleAlarmNote(
    ctx: AudioContext,
    master: GainNode,
    freq: number,
    delay: number,
    duration: number,
    type: OscillatorType,
    peakGain: number,
    freqEnd?: number
  ) {
    try {
      const start = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (typeof freqEnd === 'number' && freqEnd !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + duration);
      }

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peakGain, start + 0.014);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain * 0.62), start + duration * 0.45);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);

      osc.connect(gain);
      gain.connect(master);

      this.alarmNodes.push(osc);
      osc.onended = () => {
        const idx = this.alarmNodes.indexOf(osc);
        if (idx !== -1) this.alarmNodes.splice(idx, 1);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {}
      };

      osc.start(start);
      osc.stop(start + duration + 0.02);
    } catch {}
  }

  // Distinct alarm motifs (independent volume from UI sound effects)
  public playAlarmBurst(overrideTone?: AlarmToneId, overrideVolumePercent?: number): void {
    try {
      const ctx = this.initCtx();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const activeVol =
        typeof overrideVolumePercent === 'number'
          ? Math.max(0, Math.min(100, overrideVolumePercent)) / 100
          : this.alarmVolume;
      if (activeVol <= 0.005) return;

      if (!this.alarmGain) {
        this.alarmGain = ctx.createGain();
        this.alarmGain.gain.value = activeVol * (this.alarmDucked ? 0.14 : 1);
        this.alarmGain.connect(ctx.destination);
      } else {
        this.alarmGain.gain.setTargetAtTime(
          activeVol * (this.alarmDucked ? 0.14 : 1),
          ctx.currentTime,
          0.03
        );
      }

      const master = this.alarmGain;
      const tone = overrideTone || this.alarmTone;

      let motif: Array<[number, number, number, OscillatorType, number, number?]> = [];
      if (tone === 'classic') {
        motif = [
          [1046.5, 0.0, 0.11, 'square', 0.14],
          [1046.5, 0.16, 0.11, 'square', 0.14],
          [1046.5, 0.32, 0.11, 'square', 0.14],
          [1046.5, 0.48, 0.11, 'square', 0.14],
          [1046.5, 1.0, 0.11, 'square', 0.14],
          [1046.5, 1.16, 0.11, 'square', 0.14],
          [1046.5, 1.32, 0.11, 'square', 0.14],
          [1046.5, 1.48, 0.11, 'square', 0.14],
        ];
      } else if (tone === 'nexus') {
        motif = [
          [440.0, 0.0, 0.24, 'sine', 0.18, 880.0],
          [1318.51, 0.12, 0.34, 'triangle', 0.16],
          [1760.0, 0.26, 0.42, 'sine', 0.13],
          [587.33, 0.92, 0.24, 'sine', 0.17, 1174.66],
          [1567.98, 1.04, 0.34, 'triangle', 0.16],
          [2093.0, 1.18, 0.45, 'sine', 0.11],
        ];
      } else if (tone === 'ultron') {
        motif = [
          [146.83, 0.0, 0.42, 'sawtooth', 0.15, 110.0],
          [880.0, 0.04, 0.16, 'sawtooth', 0.14, 622.25],
          [1174.66, 0.24, 0.2, 'triangle', 0.15],
          [146.83, 0.72, 0.42, 'sawtooth', 0.15, 110.0],
          [880.0, 0.76, 0.16, 'sawtooth', 0.14, 622.25],
          [1396.91, 0.96, 0.26, 'triangle', 0.16],
          [1760.0, 1.18, 0.38, 'sawtooth', 0.09],
        ];
      } else {
        // Default 'crystal': ascending luminous chord pulse
        motif = [
          [659.25, 0.0, 0.22, 'triangle', 0.18],
          [880.0, 0.14, 0.24, 'sine', 0.19],
          [1046.5, 0.28, 0.30, 'triangle', 0.16],
          [1318.51, 0.42, 0.48, 'sine', 0.15],
          [523.25, 0.0, 0.55, 'sine', 0.09],
          [880.0, 0.98, 0.20, 'triangle', 0.17],
          [1174.66, 1.12, 0.22, 'sine', 0.18],
          [1318.51, 1.26, 0.28, 'triangle', 0.15],
          [1567.98, 1.40, 0.52, 'sine', 0.14],
        ];
      }

      for (const [freq, delay, dur, type, vol, freqEnd] of motif) {
        this.scheduleAlarmNote(ctx, master, freq, delay, dur, type, vol, freqEnd);
      }
    } catch {}
  }

  public previewAlarmTone(tone: AlarmToneId, volumePercent: number): void {
    this.unlock();
    this.setAlarmTone(tone);
    this.setAlarmVolume(volumePercent);
    this.stopAlarmLoop();
    this.playAlarmBurst(tone, volumePercent);
  }

  public startAlarmLoop(
    intervalMs = 2450,
    opts?: { tone?: AlarmToneId; volumePercent?: number }
  ): void {
    this.stopAlarmLoop();
    if (opts?.tone) this.setAlarmTone(opts.tone);
    if (typeof opts?.volumePercent === 'number') this.setAlarmVolume(opts.volumePercent);
    this.alarmActive = true;
    this.alarmDucked = false;
    this.playAlarmBurst();
    this.alarmTimer = window.setInterval(() => {
      if (!this.alarmActive) {
        this.stopAlarmLoop();
        return;
      }
      this.playAlarmBurst();
    }, intervalMs);
  }

  public stopReminderChime(): void {
    const nodes = this.reminderChimeNodes.slice();
    this.reminderChimeNodes = [];
    for (const osc of nodes) {
      try {
        osc.onended = null;
        osc.stop(0);
        osc.disconnect();
      } catch {}
    }
  }

  public stopAlarmLoop(): void {
    this.alarmActive = false;
    this.alarmDucked = false;
    if (this.alarmTimer !== null) {
      window.clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
    const nodes = this.alarmNodes.slice();
    this.alarmNodes = [];
    for (const osc of nodes) {
      try {
        osc.onended = null;
        osc.stop(0);
        osc.disconnect();
      } catch {}
    }
    this.stopReminderChime();
    if (this.alarmGain) {
      const g = this.alarmGain;
      this.alarmGain = null;
      try {
        if (this.ctx) {
          g.gain.cancelScheduledValues(this.ctx.currentTime);
          g.gain.setValueAtTime(0, this.ctx.currentTime);
        }
        g.disconnect();
      } catch {}
    }
  }

  // Distinct warm crystal-bell chime for due reminders (stoppable & respects volume/tone)
  public playReminderChime(force = false, overrideVolumePercent?: number) {
    if (!force && !this.soundEnabled) return;
    try {
      const ctx = this.initCtx();
      if (!ctx) return;
      const volScale =
        typeof overrideVolumePercent === 'number'
          ? Math.max(0, Math.min(100, overrideVolumePercent)) / 100
          : this.alarmVolume;
      if (volScale <= 0.005) return;

      this.stopReminderChime();

      const notes: Array<[number, number, number, OscillatorType, number]> = [
        [783.99, 0.0, 0.24, 'sine', 0.11 * volScale],
        [1046.5, 0.14, 0.28, 'sine', 0.105 * volScale],
        [1318.51, 0.28, 0.36, 'triangle', 0.085 * volScale],
        [1567.98, 0.42, 0.42, 'sine', 0.08 * volScale],
      ];

      for (const [freq, delay, duration, type, peak] of notes) {
        const start = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, duration * 0.2));
        gain.gain.exponentialRampToValueAtTime(0.0008, start + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        this.reminderChimeNodes.push(osc);
        osc.onended = () => {
          const idx = this.reminderChimeNodes.indexOf(osc);
          if (idx !== -1) this.reminderChimeNodes.splice(idx, 1);
          try {
            osc.disconnect();
            gain.disconnect();
          } catch {}
        };
        osc.start(start);
        osc.stop(start + duration + 0.02);
      }
    } catch {}
  }
}

export const cyberAudio = new CyberAudio();
