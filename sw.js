// 背景程式（service worker）：只為了讓網站可以「安裝」成 App。
// 不快取任何東西：每次都直接向網路讀最新的網頁與 OKX 資料，所以不會有舊版本卡住的問題。
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  e.respondWith(fetch(e.request));
});
