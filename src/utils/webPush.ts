import { Reminder } from '../types/chat';

const PUSH_CLIENT_ID_KEY = 'nexus_push_client_id_v1';
const PUSH_OPT_OUT_KEY = 'nexus_push_opt_out_v1';

export function getPushOptOut(): boolean {
  try {
    return localStorage.getItem(PUSH_OPT_OUT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setPushOptOut(optOut: boolean): void {
  try {
    if (optOut) {
      localStorage.setItem(PUSH_OPT_OUT_KEY, 'true');
    } else {
      localStorage.removeItem(PUSH_OPT_OUT_KEY);
    }
  } catch {}
}

export function getPushClientId(): string {
  try {
    const existing = localStorage.getItem(PUSH_CLIENT_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const id = 'dev-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(PUSH_CLIENT_ID_KEY, id);
    return id;
  } catch {
    return 'dev-fallback-' + Date.now().toString(36);
  }
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysMatch(a: ArrayBuffer | null, expectedB64: string): boolean {
  if (!a) return false;
  try {
    const actual = new Uint8Array(a);
    const expected = urlBase64ToUint8Array(expectedB64);
    if (actual.length !== expected.length) return false;
    for (let i = 0; i < actual.length; i++) {
      if (actual[i] !== expected[i]) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function serializeRemindersForPush(reminders: Reminder[]) {
  return reminders
    .filter((r) => !r.completed && typeof r.dueAt === 'number' && r.dueAt > 0)
    .slice(0, 80)
    .map((r) => ({
      id: r.id,
      title: r.title,
      notes: r.notes || '',
      dueAt: r.dueAt,
      repeat: r.repeat || 'none',
      notifiedAt: r.notifiedAt,
      completed: false,
    }));
}

async function getReadyRegistration(timeoutMs = 6000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    if (ready) return ready;
    const existing = await navigator.serviceWorker.getRegistration();
    return existing || null;
  } catch {
    return null;
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  const reg = await getReadyRegistration(2500);
  if (!reg?.pushManager) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function getServerPushStatus(): Promise<{
  subscribed: boolean;
  scheduledReminders: number;
  publicKey: string | null;
} | null> {
  try {
    const clientId = getPushClientId();
    const res = await fetch(`/api/push/status?clientId=${encodeURIComponent(clientId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return {
      subscribed: Boolean(data?.subscribed),
      scheduledReminders: Number(data?.scheduledReminders) || 0,
      publicKey: data?.publicKey || null,
    };
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(
  reminders: Reminder[],
  options?: { requestPermission?: boolean }
): Promise<{ ok: boolean; error?: string; scheduledReminders?: number }> {
  if (!isWebPushSupported()) {
    return { ok: false, error: 'Este navegador não suporta notificações Push.' };
  }

  const allowPrompt = options?.requestPermission !== false;
  if (Notification.permission !== 'granted') {
    if (!allowPrompt) {
      return { ok: false, error: 'Permissão ainda não concedida.' };
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return { ok: false, error: 'Permissão de notificação negada pelo navegador.' };
    }
  }

  const reg = await getReadyRegistration(7000);
  if (!reg?.pushManager) {
    return {
      ok: false,
      error: 'Service Worker ainda não ficou pronto. Recarregue a página e tente novamente.',
    };
  }

  try {
    const keyRes = await fetch('/api/push/public-key');
    if (!keyRes.ok) {
      return { ok: false, error: 'Servidor de Push indisponível no momento.' };
    }
    const { publicKey } = await keyRes.json();
    if (!publicKey) {
      return { ok: false, error: 'Chave pública VAPID não encontrada.' };
    }

    let sub = await reg.pushManager.getSubscription();
    // If server VAPID keys rotated, cleanly replace stale browser subscription
    if (sub && sub.options?.applicationServerKey && !keysMatch(sub.options.applicationServerKey, publicKey)) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }

    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }

    const clientId = getPushClientId();
    const serialized = serializeRemindersForPush(reminders);
    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        clientId,
        subscription: sub.toJSON(),
        reminders: serialized,
      }),
    });
    if (!saveRes.ok) {
      return { ok: false, error: 'Não foi possível registrar seu aparelho no servidor.' };
    }
    setPushOptOut(false);
    return { ok: true, scheduledReminders: serialized.length };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao ativar Push.' };
  }
}

export async function unsubscribeFromWebPush(): Promise<void> {
  setPushOptOut(true);
  const clientId = getPushClientId();
  let endpoint: string | undefined;
  try {
    const sub = await getCurrentPushSubscription();
    if (sub) {
      endpoint = sub.endpoint;
      await sub.unsubscribe().catch(() => {});
    }
  } catch {}
  try {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, endpoint }),
    });
  } catch {}
}

export async function syncRemindersWithPushServer(reminders: Reminder[]): Promise<void> {
  if (!isWebPushSupported()) return;
  if (Notification.permission !== 'granted') return;
  if (getPushOptOut()) return;

  try {
    const sub = await getCurrentPushSubscription();
    if (!sub) {
      // Automatically create subscription once permission is already granted
      await subscribeToWebPush(reminders, { requestPermission: false });
      return;
    }
    const clientId = getPushClientId();
    const res = await fetch('/api/push/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        clientId,
        reminders: serializeRemindersForPush(reminders),
      }),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      // Self-heal if server restarted/lost its in-memory store
      if (data?.subscribed === false) {
        await subscribeToWebPush(reminders, { requestPermission: false });
      }
    }
  } catch {}
}

export async function sendServerTestPush(): Promise<{ ok: boolean; error?: string }> {
  try {
    const clientId = getPushClientId();
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, error: data?.error || 'Falha ao enviar push de teste.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Sem conexão com o servidor.' };
  }
}

export async function ackReminderOnPushServer(
  reminderId: string,
  action: 'dismiss' | 'done' | 'snooze',
  snoozeMinutes?: number
): Promise<void> {
  if (!reminderId || reminderId === 'test-preview' || reminderId.startsWith('focus-')) return;
  try {
    const clientId = getPushClientId();
    await fetch('/api/push/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        clientId,
        reminderId,
        action,
        snoozeMinutes,
      }),
    });
  } catch {}
}
