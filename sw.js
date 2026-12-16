// 只放行、不快取（離線不能用）。網頁本身每次向伺服器確認有沒有新版，避免更新後還看到舊畫面
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(e.request.mode === "navigate" ? fetch(e.request, { cache: "no-cache" }).catch(() => fetch(e.request)) : fetch(e.request));
});
