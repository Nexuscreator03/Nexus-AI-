import { Reminder } from '../types/chat';

const PUSH_CLIENT_ID_KEY = 'nexus_push_client_id_v1';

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

async function getReadyRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
  } catch {
    return null;
  }
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  const reg = await getReadyRegistration();
  if (!reg?.pushManager) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(
  reminders: Reminder[]
): Promise<{ ok: boolean; error?: string }> {
  if (!isWebPushSupported()) {
    return { ok: false, error: 'Este navegador não suporta notificações Push.' };
  }

  if (Notification.permission !== 'granted') {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return { ok: false, error: 'Permissão de notificação negada pelo navegador.' };
    }
  }

  const reg = await getReadyRegistration();
  if (!reg?.pushManager) {
    return { ok: false, error: 'Service Worker ainda não está pronto. Recarregue a página.' };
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
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }

    const clientId = getPushClientId();
    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        subscription: sub.toJSON(),
        reminders: serializeRemindersForPush(reminders),
      }),
    });
    if (!saveRes.ok) {
      return { ok: false, error: 'Não foi possível registrar seu aparelho no servidor.' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao ativar Push.' };
  }
}

export async function unsubscribeFromWebPush(): Promise<void> {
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
  try {
    const sub = await getCurrentPushSubscription();
    if (!sub) return;
    const clientId = getPushClientId();
    await fetch('/api/push/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId,
        reminders: serializeRemindersForPush(reminders),
      }),
    });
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
      body: JSON.stringify({
        clientId,
        reminderId,
        action,
        snoozeMinutes,
      }),
    });
  } catch {}
}

