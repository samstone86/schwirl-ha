const CACHE_NAME = "schwirl-app-v0.7.0";
const APP_SHELL_ASSETS = [
  "/schwirl_panel/app/index.html",
  "/schwirl_panel/app/manifest.webmanifest",
  "/schwirl_panel/app/icon.svg",
  "/schwirl_panel/dashboard/tokens.css",
  "/schwirl_panel/dashboard/icons.js",
  "/schwirl_panel/dashboard/kiosk-client.js",
  "/schwirl_panel/dashboard/ha-client.js",
  "/schwirl_panel/dashboard/state-helpers.js",
  "/schwirl_panel/dashboard/dashboard-i18n.js",
  "/schwirl_panel/dashboard/tiles.js",
  "/schwirl_panel/dashboard/modals.js",
  "/schwirl_panel/dashboard/schwirl-dashboard.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) =>
                (k.startsWith("schwirl-app-") || k.startsWith("schwirl-dashboard-")) &&
                k !== CACHE_NAME
            )
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never intercept Home Assistant API, Auth, or WebSocket traffic.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/") ||
    url.pathname.startsWith("/hacsfiles/")
  ) {
    return;
  }

  if (url.pathname.startsWith("/schwirl_panel/")) {
    event.respondWith(
      fetch(request)
        .then((networkResp) => {
          if (networkResp && networkResp.ok) {
            const copy = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return networkResp;
        })
        .catch(() =>
          caches.match(request, { ignoreSearch: true }).then((cached) => {
            if (cached) {
              return cached;
            }
            if (request.mode === "navigate") {
              return caches.match("/schwirl_panel/app/index.html");
            }
            return undefined;
          })
        )
    );
  }
});
