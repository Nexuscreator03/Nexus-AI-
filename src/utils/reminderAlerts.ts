import { AiVoiceId, Reminder } from '../types/chat';
import { cyberAudio } from './audio';
import { speakWithDistinctBrowserVoice, stopGlobalTts, unlockAudioContextSync } from './browserTts';

export interface ReminderAlertPrefs {
  soundEnabled: boolean;
  voiceEnabled: boolean;
}

const REMINDER_ALERT_PREFS_KEY = 'nexus_reminder_alert_prefs_v1';

export function loadReminderAlertPrefs(): ReminderAlertPrefs {
  try {
    const raw = localStorage.getItem(REMINDER_ALERT_PREFS_KEY);
    if (!raw) return { soundEnabled: true, voiceEnabled: true };
    const parsed = JSON.parse(raw);
    return {
      soundEnabled: typeof parsed?.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
      voiceEnabled: typeof parsed?.voiceEnabled === 'boolean' ? parsed.voiceEnabled : true,
    };
  } catch {
    return { soundEnabled: true, voiceEnabled: true };
  }
}

export function saveReminderAlertPrefs(prefs: ReminderAlertPrefs): void {
  try {
    localStorage.setItem(REMINDER_ALERT_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

let activeReminderSpeechToken = 0;

export function speakReminderAlert(
  title: string,
  notes?: string,
  voiceName: AiVoiceId = 'Kore'
): void {
  const cleanTitle = (title || '').trim();
  if (!cleanTitle) return;
  const cleanNotes = (notes || '').trim();
  const spokenText = cleanNotes
    ? `Lembrete Nexus: ${cleanTitle}. Observação: ${cleanNotes}.`
    : `Lembrete Nexus: ${cleanTitle}.`;

  try {
    unlockAudioContextSync();
    stopGlobalTts();
  } catch {}

  const token = ++activeReminderSpeechToken;
  void speakWithDistinctBrowserVoice({
    text: spokenText,
    voiceId: voiceName,
    isCancelled: () => token !== activeReminderSpeechToken,
    onStart: () => {},
    onEnd: () => {},
    onError: () => {},
  });
}

export function playReminderSoundAndVoice(
  reminder: Pick<Reminder, 'title' | 'notes'>,
  opts?: {
    sound?: boolean;
    voice?: boolean;
    voiceName?: AiVoiceId;
    forceSound?: boolean;
  }
): void {
  const prefs = loadReminderAlertPrefs();
  const shouldPlaySound = opts?.sound ?? prefs.soundEnabled;
  const shouldSpeak = opts?.voice ?? prefs.voiceEnabled;

  if (shouldPlaySound) {
    try {
      cyberAudio.playReminderChime(Boolean(opts?.forceSound));
    } catch {}
  }

  if (shouldSpeak) {
    const delayMs = shouldPlaySound ? 520 : 0;
    window.setTimeout(() => {
      speakReminderAlert(reminder.title, reminder.notes, opts?.voiceName || 'Kore');
    }, delayMs);
  }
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
  reminder: Pick<Reminder, 'id' | 'title' | 'notes'>
): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return false;
  }

  const body = reminder.notes?.trim()
    ? `${reminder.title}\n${reminder.notes.trim()}`
    : reminder.title;

  const baseOptions: NotificationOptions & Record<string, unknown> = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: `nexus-reminder-${reminder.id}`,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [240, 100, 240, 100, 320],
    data: {
      reminderId: reminder.id,
      title: reminder.title,
      notes: reminder.notes || '',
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
          await registration.showNotification('NEXUS AI · Lembrete', {
            ...baseOptions,
            actions: [
              { action: 'speak', title: 'Ouvir' },
              { action: 'done', title: 'Concluir' },
              { action: 'snooze', title: '+10 min' },
            ],
          } as NotificationOptions);
          return true;
        } catch {
          // Fallback without action buttons on browsers that disallow them
          await registration.showNotification('NEXUS AI · Lembrete', baseOptions as NotificationOptions);
          return true;
        }
      }
    } catch {}
  }

  // Fallback for environments without an active SW registration
  try {
    const n = new Notification('NEXUS AI · Lembrete', {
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
