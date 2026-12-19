import { AiVoiceId, Reminder } from '../types/chat';
import { AlarmToneId, ALARM_TONE_OPTIONS, cyberAudio } from './audio';
import {
  getCachedClientTts,
  getVoiceMeta,
  playAudioBase64ViaContext,
  registerGlobalTtsStop,
  setCachedClientTts,
  speakWithDistinctBrowserVoice,
  stopGlobalTts,
  unlockAudioContextSync,
} from './browserTts';

import { getPushClientId } from './webPush';

export type { AlarmToneId };
export { ALARM_TONE_OPTIONS };

export interface ReminderAlertPrefs {
  soundEnabled: boolean;
  voiceEnabled: boolean;
  alarmTone: AlarmToneId;
  alarmVolume: number; // 0..100
}

const REMINDER_ALERT_PREFS_KEY = 'nexus_reminder_alert_prefs_v1';
const ALLOWED_TONES = new Set<AlarmToneId>(['crystal', 'classic', 'nexus', 'ultron']);

export function loadReminderAlertPrefs(): ReminderAlertPrefs {
  try {
    const raw = localStorage.getItem(REMINDER_ALERT_PREFS_KEY);
    if (!raw) {
      return { soundEnabled: true, voiceEnabled: true, alarmTone: 'crystal', alarmVolume: 85 };
    }
    const parsed = JSON.parse(raw);
    const tone: AlarmToneId = ALLOWED_TONES.has(parsed?.alarmTone) ? parsed.alarmTone : 'crystal';
    const vol =
      typeof parsed?.alarmVolume === 'number' && Number.isFinite(parsed.alarmVolume)
        ? Math.max(0, Math.min(100, Math.round(parsed.alarmVolume)))
        : 85;
    return {
      soundEnabled: typeof parsed?.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      voiceEnabled: typeof parsed?.voiceEnabled === 'boolean' ? parsed.voiceEnabled : true,
      alarmTone: tone,
      alarmVolume: vol,
    };
  } catch {
    return { soundEnabled: true, voiceEnabled: true, alarmTone: 'crystal', alarmVolume: 85 };
  }
}

export function saveReminderAlertPrefs(prefs: ReminderAlertPrefs): void {
  try {
    localStorage.setItem(REMINDER_ALERT_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

let activeReminderSpeechToken = 0;
let activeReminderAbort: AbortController | null = null;
let pendingReminderVoiceTimer: number | null = null;

function buildReminderSpokenText(title: string, notes?: string): string {
  const cleanTitle = (title || '').trim();
  if (!cleanTitle) return '';
  const cleanNotes = (notes || '').trim();
  return cleanNotes
    ? `Atenção! Lembrete Nexus: ${cleanTitle}. ${cleanNotes}.`
    : `Atenção! Lembrete Nexus: ${cleanTitle}.`;
}

export function stopReminderSpeech(): void {
  activeReminderSpeechToken++;
  if (pendingReminderVoiceTimer !== null) {
    window.clearTimeout(pendingReminderVoiceTimer);
    pendingReminderVoiceTimer = null;
  }
  if (activeReminderAbort) {
    try {
      activeReminderAbort.abort();
    } catch {}
    activeReminderAbort = null;
  }
  try {
    cyberAudio.setAlarmDucked(false);
    stopGlobalTts();
  } catch {}
}

export async function speakReminderAlert(
  title: string,
  notes?: string,
  voiceName: AiVoiceId = 'Kore',
  callbacks?: {
    onStart?: () => void;
    onEnd?: () => void;
  }
): Promise<void> {
  const spokenText = buildReminderSpokenText(title, notes);
  if (!spokenText) return;

  const voiceMeta = getVoiceMeta(voiceName);

  try {
    cyberAudio.unlock();
    unlockAudioContextSync();
  } catch {}

  stopReminderSpeech();
  const token = ++activeReminderSpeechToken;
  const controller = new AbortController();
  activeReminderAbort = controller;

  const isCancelled = () => token !== activeReminderSpeechToken;
  const handleDone = () => {
    if (activeReminderAbort === controller) {
      activeReminderAbort = null;
    }
    if (!isCancelled()) {
      try {
        cyberAudio.setAlarmDucked(false);
      } catch {}
      callbacks?.onEnd?.();
    }
  };
  const handleStart = () => {
    if (!isCancelled()) {
      try {
        cyberAudio.setAlarmDucked(true);
      } catch {}
      callbacks?.onStart?.();
    }
  };

  registerGlobalTtsStop(() => {
    if (activeReminderAbort === controller) {
      try {
        controller.abort();
      } catch {}
      activeReminderAbort = null;
    }
    try {
      cyberAudio.setAlarmDucked(false);
    } catch {}
    callbacks?.onEnd?.();
  });

  // 0. Check client TTS cache first for instant playback in exact selected voice
  const cached = getCachedClientTts(voiceMeta.id, spokenText);
  if (cached?.audioBase64) {
    handleStart();
    const played = await playAudioBase64ViaContext(cached.audioBase64, {
      mimeType: cached.mimeType,
      isCancelled,
      onEnded: handleDone,
      onError: handleDone,
    });
    if (played || isCancelled()) return;
  }

  // 1. Request exact user-selected neural voice from server (/api/tts)
  let fallbackText = spokenText;
  try {
    const res = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: spokenText, voiceName: voiceMeta.id }),
      signal: controller.signal,
    });

    if (isCancelled()) return;

    if (res.ok) {
      const data = await res.json();
      if (isCancelled()) return;

      if (data?.cleanSpeechText) {
        fallbackText = data.cleanSpeechText;
      }

      if (data?.audioBase64) {
        const mime = data.mimeType || 'audio/wav';
        setCachedClientTts(voiceMeta.id, spokenText, {
          audioBase64: data.audioBase64,
          mimeType: mime,
          cleanSpeechText: fallbackText,
        });
        handleStart();
        const played = await playAudioBase64ViaContext(data.audioBase64, {
          mimeType: mime,
          isCancelled,
          onEnded: handleDone,
          onError: handleDone,
        });
        if (played || isCancelled()) return;
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || isCancelled()) return;
  }

  if (isCancelled()) return;

  // 2. Fallback only if server neural TTS is unreachable/offline
  const started = await speakWithDistinctBrowserVoice({
    text: fallbackText,
    voiceId: voiceMeta.id,
    isCancelled,
    onStart: handleStart,
    onEnd: handleDone,
    onError: handleDone,
  });

  if (!started && !isCancelled()) {
    handleDone();
  }
}

export function playReminderSoundAndVoice(
  reminder: Pick<Reminder, 'title' | 'notes'>,
  opts?: {
    sound?: boolean;
    voice?: boolean;
    voiceName?: AiVoiceId;
    forceSound?: boolean;
    useAlarmToneBurst?: boolean;
    onSpeakingChange?: (speaking: boolean) => void;
  }
): void {
  stopReminderSpeech();
  const prefs = loadReminderAlertPrefs();
  const shouldPlaySound = opts?.sound ?? prefs.soundEnabled;
  const shouldSpeak = opts?.voice ?? prefs.voiceEnabled;

  if (shouldPlaySound) {
    try {
      cyberAudio.unlock();
      if (opts?.useAlarmToneBurst) {
        cyberAudio.setAlarmTone(prefs.alarmTone);
        cyberAudio.setAlarmVolume(prefs.alarmVolume);
        cyberAudio.playAlarmBurst(prefs.alarmTone, prefs.alarmVolume);
      } else {
        cyberAudio.playReminderChime(Boolean(opts?.forceSound), prefs.alarmVolume);
      }
    } catch {}
  }

  if (shouldSpeak) {
    const delayMs = shouldPlaySound ? (opts?.useAlarmToneBurst ? 750 : 520) : 0;
    pendingReminderVoiceTimer = window.setTimeout(() => {
      pendingReminderVoiceTimer = null;
      void speakReminderAlert(reminder.title, reminder.notes, opts?.voiceName || 'Kore', {
        onStart: () => opts?.onSpeakingChange?.(true),
        onEnd: () => opts?.onSpeakingChange?.(false),
      });
    }, delayMs);
  }
}

export async function closeReminderNotifications(reminderId?: string): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 900)),
    ]);
    if (!registration || typeof registration.getNotifications !== 'function') return;
    const tag = reminderId ? `nexus-reminder-${reminderId}` : undefined;
    const list = await registration.getNotifications(tag ? { tag } : undefined);
    list.forEach((n) => {
      try {
        if (!reminderId || n.tag === tag || n.data?.reminderId === reminderId) {
          n.close();
        }
      } catch {}
    });
  } catch {}
}

// Continuous phone-alarm coordinator (ringtone loop + vibration + repeating neural voice)
let alarmActive = false;
let alarmVoiceInitialTimer: number | null = null;
let alarmVoiceRepeatTimer: number | null = null;
let alarmVibrateTimer: number | null = null;
let alarmAutoStopTimer: number | null = null;

function triggerAlarmVibration(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([400, 160, 400, 160, 620]);
    }
  } catch {}
}

export function stopContinuousReminderAlarm(): void {
  alarmActive = false;
  if (alarmVoiceInitialTimer !== null) {
    window.clearTimeout(alarmVoiceInitialTimer);
    alarmVoiceInitialTimer = null;
  }
  if (alarmVoiceRepeatTimer !== null) {
    window.clearInterval(alarmVoiceRepeatTimer);
    alarmVoiceRepeatTimer = null;
  }
  if (alarmVibrateTimer !== null) {
    window.clearInterval(alarmVibrateTimer);
    alarmVibrateTimer = null;
  }
  if (alarmAutoStopTimer !== null) {
    window.clearTimeout(alarmAutoStopTimer);
    alarmAutoStopTimer = null;
  }
  try {
    cyberAudio.stopAlarmLoop();
  } catch {}
  stopReminderSpeech();
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(0);
    }
  } catch {}
}

export function startContinuousReminderAlarm(
  reminder: Pick<Reminder, 'title' | 'notes'>,
  opts?: {
    sound?: boolean;
    voice?: boolean;
    voiceName?: AiVoiceId;
    alarmTone?: AlarmToneId;
    alarmVolume?: number;
    onSpeakingChange?: (speaking: boolean) => void;
    onAutoStop?: () => void;
    maxDurationMs?: number;
  }
): void {
  stopContinuousReminderAlarm();
  alarmActive = true;

  const prefs = loadReminderAlertPrefs();
  const shouldPlaySound = opts?.sound ?? prefs.soundEnabled;
  const shouldSpeak = opts?.voice ?? prefs.voiceEnabled;
  const voiceName = opts?.voiceName || 'Kore';
  const tone = opts?.alarmTone || prefs.alarmTone;
  const volumePercent = typeof opts?.alarmVolume === 'number' ? opts.alarmVolume : prefs.alarmVolume;
  const maxDurationMs = opts?.maxDurationMs ?? 180_000;

  try {
    cyberAudio.unlock();
    unlockAudioContextSync();
  } catch {}

  if (shouldPlaySound) {
    cyberAudio.startAlarmLoop(2450, { tone, volumePercent });
  }

  triggerAlarmVibration();
  alarmVibrateTimer = window.setInterval(() => {
    if (!alarmActive) return;
    triggerAlarmVibration();
  }, 2600);

  if (shouldSpeak) {
    const speakNow = () => {
      if (!alarmActive) return;
      void speakReminderAlert(reminder.title, reminder.notes, voiceName, {
        onStart: () => opts?.onSpeakingChange?.(true),
        onEnd: () => opts?.onSpeakingChange?.(false),
      });
    };

    // Start speaking right after the opening ring burst
    alarmVoiceInitialTimer = window.setTimeout(speakNow, shouldPlaySound ? 900 : 120);
    // Periodically repeat the reminder title in the chosen voice while alarm rings
    alarmVoiceRepeatTimer = window.setInterval(speakNow, 11_500);
  }

  // Safety cap so an unattended alarm doesn't loop forever
  alarmAutoStopTimer = window.setTimeout(() => {
    if (!alarmActive) return;
    stopContinuousReminderAlarm();
    opts?.onAutoStop?.();
  }, maxDurationMs);
}

export function isEmbeddedPreview(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export async function requestReminderNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function showMobileReminderNotification(
  reminder: Pick<Reminder, 'id' | 'title' | 'notes'> & { repeat?: Reminder['repeat']; dueAt?: number | null }
): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  const body = reminder.notes?.trim()
    ? `${reminder.title}\n${reminder.notes.trim()}`
    : reminder.title;

  const clientId = getPushClientId();
  const baseOptions: NotificationOptions & Record<string, unknown> = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: `nexus-reminder-${reminder.id}`,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [400, 160, 400, 160, 620],
    data: {
      reminderId: reminder.id,
      title: reminder.title,
      notes: reminder.notes || '',
      repeat: reminder.repeat || 'none',
      dueAt: reminder.dueAt || Date.now(),
      clientId,
    },
  };

  // Prefer ServiceWorkerRegistration.showNotification (required on Android/mobile Chrome PWA)
  if ('serviceWorker' in navigator) {
    try {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (registration && 'showNotification' in registration) {
        try {
          await registration.showNotification('NEXUS AI · Alarme', {
            ...baseOptions,
            actions: [
              { action: 'dismiss', title: 'Desligar' },
              { action: 'snooze', title: '+10 min' },
              { action: 'done', title: 'Concluir' },
            ],
          } as NotificationOptions);
          return true;
        } catch {
          // Fallback without action buttons on browsers that disallow them
          await registration.showNotification('NEXUS AI · Alarme', baseOptions as NotificationOptions);
          return true;
        }
      }
    } catch {}
  }

  // Fallback for environments without an active SW registration
  try {
    const n = new Notification('NEXUS AI · Alarme', {
      body,
      icon: '/pwa-192x192.png',
      tag: `nexus-reminder-${reminder.id}`,
      silent: false,
    });
    n.onclick = () => {
      try {
        window.focus();
      } catch {}
      speakReminderAlert(reminder.title, reminder.notes);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
