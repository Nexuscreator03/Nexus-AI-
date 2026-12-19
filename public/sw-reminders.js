// NEXUS AI — Service Worker notification action handler for mobile & desktop reminders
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
          }
          return self.clients.openWindow(url.toString());
        }
      })
  );
});
