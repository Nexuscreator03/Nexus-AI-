// GearOn (NexusBye) — Service Worker Web Push & notification action handler for mobile & desktop reminders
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

  const title = (payload.title && String(payload.title).trim()) || 'Lembrete GearOn';
  const notes = (payload.notes && String(payload.notes).trim()) || '';
  const body = notes ? `${title}\n${notes}` : title;
  const reminderId = payload.reminderId || `push-${Date.now()}`;
  const repeat = payload.repeat || 'none';
  const dueAt = Number(payload.dueAt) || Date.now();
  const clientId = payload.clientId || null;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        const visibleClients = clientList.filter(
          (c) => c.visibilityState === 'visible'
        );

        // If Nexus is currently OPEN and visible, let the app show only a subtle top reminder with sound
        if (visibleClients.length > 0 && reminderId !== 'test-push') {
          visibleClients.forEach((client) => {
            client.postMessage({
              type: 'NEXUS_PUSH_DELIVERED',
              reminderId,
              title,
              notes,
              repeat,
              dueAt,
              clientId,
            });
          });
          return;
        }

        // App is CLOSED or in background: show persistent high-priority alarm notification
        const options = {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: `nexus-reminder-${reminderId}`,
          renotify: true,
          requireInteraction: true,
          silent: false,
          timestamp: dueAt,
          vibrate: [400, 160, 400, 160, 620],
          data: {
            reminderId,
            title,
            notes,
            repeat,
            dueAt,
            clientId,
          },
          actions: [
            { action: 'dismiss', title: 'Desligar' },
            { action: 'snooze', title: '+10 min' },
            { action: 'done', title: 'Concluir' },
          ],
        };

        return self.registration
          .showNotification('GearOn · Alarme', options)
          .catch(() => {
            return self.registration.showNotification('GearOn · Alarme', {
              body,
              icon: '/pwa-192x192.png',
              tag: `nexus-reminder-${reminderId}`,
              silent: false,
              data: options.data,
            });
          });
      })
  );
});

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const action = event.action || 'alarm';
  const data = notification.data || {};
  notification.close();

  const isQuickControl =
    action === 'dismiss' || action === 'done' || action === 'snooze';

  event.waitUntil(
    (async () => {
      // Immediately acknowledge on the push server even if the app stays closed
      if (isQuickControl && data.clientId && data.reminderId) {
        try {
          await fetch('/api/push/ack', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              clientId: data.clientId,
              reminderId: data.reminderId,
              action,
              snoozeMinutes: 10,
            }),
          });
        } catch {}
      }

      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const messagePayload = {
        type: 'NEXUS_REMINDER_ACTION',
        action: isQuickControl ? action : 'alarm',
        reminderId: data.reminderId || null,
        title: data.title || '',
        notes: data.notes || '',
        repeat: data.repeat || 'none',
        dueAt: data.dueAt || Date.now(),
      };

      if (isQuickControl) {
        // Notify open tabs to stop sound & update state, without forcing the app open
        clientList.forEach((client) => {
          try {
            client.postMessage(messagePayload);
          } catch {}
        });
        return;
      }

      // Opening the notification (tap body or alarm action) always opens the fullscreen alarm UI
      for (const client of clientList) {
        if ('focus' in client) {
          await client.focus().catch(() => {});
        }
        client.postMessage(messagePayload);
        return;
      }

      if (self.clients.openWindow) {
        const url = new URL('/', self.location.origin);
        if (data.reminderId) {
          url.searchParams.set('reminder', data.reminderId);
          url.searchParams.set('action', 'alarm');
          if (data.title) url.searchParams.set('title', String(data.title).slice(0, 180));
          if (data.notes) url.searchParams.set('notes', String(data.notes).slice(0, 260));
          if (data.repeat) url.searchParams.set('repeat', String(data.repeat));
          if (data.dueAt) url.searchParams.set('dueAt', String(data.dueAt));
        }
        return self.clients.openWindow(url.toString());
      }
    })()
  );
});
