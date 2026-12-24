// Network first, so updates show up at once. The cache is only an offline fallback
// for the app's own files; personal data under /api is never cached.
const CACHE = "shell-v1";
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        if (response.ok) caches.open(CACHE).then((c) => c.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});

// Bitey's reminders
self.addEventListener("push", (event) => {
  const { title, body } = event.data ? event.data.json() : { title: "Bitey 🐣", body: "" };
  event.waitUntil(self.registration.showNotification(title, { body, icon: "/icon-192.png", badge: "/icon-192.png" }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windows) =>
      windows.length ? windows[0].focus().then((w) => w.postMessage("add")) : self.clients.openWindow("/?add")),
  );
});
