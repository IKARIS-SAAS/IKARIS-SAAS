/*
 * Service worker de IKARIS-SAAS: SOLO notificaciones push.
 * No guarda páginas ni datos en caché (evita versiones viejas y no deja
 * información de la empresa en el dispositivo).
 * El mensaje trae únicamente un título genérico (folio) y el texto
 * "Abre IKARIS para ver el detalle"; el detalle se consulta con sesión.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'IKARIS';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: 'Abre IKARIS para ver el detalle',
      icon: '/ikaris-favicon.png',
      badge: '/ikaris-favicon.png',
      tag: typeof data.id === 'string' ? data.id : undefined,
      data: { url: typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
          await client.focus();
          return client.navigate(target);
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});
