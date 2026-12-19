// NEXUS AI — Service Worker Web Push & notification action handler for mobile & desktop reminders
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      try {
        payload = { title: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title = (payload.title && String(payload.title).trim()) || 'Lembrete Nexus AI';
  const notes = (payload.notes && String(payload.notes).trim()) || '';
  const body = notes ? `${title}\n${notes}` : title;
  const reminderId = payload.reminderId || `push-${Date.now()}`;

  const options = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: `nexus-reminder-${reminderId}`,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [400, 160, 400, 160, 620],
    data: {
      reminderId,
      title,
      notes,
      repeat: payload.repeat || 'none',
      dueAt: payload.dueAt || Date.now(),
    },
    actions: [
      { action: 'speak', title: 'Ouvir' },
      { action: 'done', title: 'Concluir' },
      { action: 'snooze', title: '+10 min' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification('NEXUS AI · Alarme', options).catch(() => {
      return self.registration.showNotification('NEXUS AI · Alarme', {
        body,
        icon: '/pwa-192x192.png',
        tag: `nexus-reminder-${reminderId}`,
        silent: false,
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'open';
  const data = notification.data || {};
  notification.close();

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        const messagePayload = {
          type: 'NEXUS_REMINDER_ACTION',
          action,
          reminderId: data.reminderId || null,
          title: data.title || '',
          notes: data.notes || '',
          repeat: data.repeat || 'none',
        };

        for (const client of clientList) {
          if ('focus' in client) {
            client.focus().catch(() => {});
          }
          client.postMessage(messagePayload);
          return;
        }

        if (self.clients.openWindow) {
          const url = new URL('/', self.location.origin);
          if (data.reminderId) {
            url.searchParams.set('reminder', data.reminderId);
            url.searchParams.set('action', action);
            if (data.title) url.searchParams.set('title', String(data.title).slice(0, 180));
            if (data.notes) url.searchParams.set('notes', String(data.notes).slice(0, 260));
          }
          return self.clients.openWindow(url.toString());
        }
      })
  );
});
