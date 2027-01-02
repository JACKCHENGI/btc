// ============================================================
//  行情、交叉取值總覽 兩個頁面共用的程式
//  OKX 公開 API（不需要 API Key），所有時間以台灣時間 UTC+8 顯示
// ============================================================
const OKX = "https://www.okx.com/api/v5";
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const digits = p => p >= 1000 ? 1 : p >= 10 ? 2 : p >= 1 ? 3 : p >= 0.01 ? 5 : 8;
// 價格小數位數：跟 OKX 的最小跳動單位（tickSz）一樣；還沒讀到時用估計
let tickMap = (() => { try { return JSON.parse(localStorage.getItem("tickDec")); } catch { return null; } })();
const pxd = (inst, v) => tickMap?.m?.[inst] ?? digits(v);
// 讀不到時記下時間（tickFail），1 分鐘後才再試；取值總覽每次更新都會呼叫，第一次失敗也會自己補讀
let tickFail = 0;
async function loadTicks() {
  if (tickMap?.m && tickMap.q && Date.now() - tickMap.t < 864e5) return false;
  if (Date.now() - tickFail < 6e4) return false;
  try {
    const dec = s => { const t = String(s); if (/e-/i.test(t)) return +t.split(/e-/i)[1]; const i = t.indexOf("."); return i < 0 ? 0 : t.length - i - 1; };
    const lists = await Promise.all(["SPOT", "SWAP"].map(t => getJSON(`${OKX}/public/instruments?instType=${t}`)));
    const m = {}, q = {};
    for (const x of lists.flat()) if (/-USDT(-SWAP)?$/.test(x.instId)) {
      m[x.instId] = dec(x.tickSz);
      q[x.instId] = { ct: x.instType === "SWAP" ? +x.ctVal || 1 : 1, lot: +x.lotSz || 0, min: +x.minSz || 0 };   // 下單數量：合約 1 張＝ct 顆，數量要是 lot 的倍數、至少 min
    }
    tickMap = { t: Date.now(), m, q };
    try { localStorage.setItem("tickDec", JSON.stringify(tickMap)); } catch {}
    tickFail = 0;
    return true;
  } catch { tickFail = Date.now(); return false; }
}
const fmt = (n, d) => n == null || isNaN(n) ? "--" : n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const tw = ms => { const s = new Date(ms + 8 * 3600e3).toISOString(); return `${s.slice(5, 7)}/${s.slice(8, 10)} ${s.slice(11, 16)}`; };
const BAR_NAME = { "1m": "1 分", "3m": "3 分", "5m": "5 分", "15m": "15 分", "30m": "30 分", "1H": "1 小時", "2H": "2 小時",
                   "4H": "4 小時", "6H": "6 小時", "12H": "12 小時", "1D": "日線", "1W": "週線" };

const sleep = ms => new Promise(r => setTimeout(r, ms));
// OKX 有請求頻率限制：遇到 429（太頻繁）等一下再試，最多 3 次
async function getJSON(url) {
  for (let k = 0; ; k++) {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 429 && k < 3) { await sleep(800 * (k + 1)); continue; }
    const j = await r.json();
    if (j.code === "50011" && k < 3) { await sleep(800 * (k + 1)); continue; }
    if (j.code !== "0") throw new Error(j.msg || `OKX 錯誤 ${j.code}`);
    return j.data;
  }
}
function sma(vals, p) {
  const out = Array(vals.length).fill(null); let s = 0;
  for (let i = 0; i < vals.length; i++) { s += vals[i]; if (i >= p) s -= vals[i - p]; if (i >= p - 1) out[i] = s / p; }
  return out;
}
function ema(vals, p) {
  const out = Array(vals.length).fill(null);
  if (vals.length < p) return out;
  let prev = vals.slice(0, p).reduce((a, b) => a + b, 0) / p; out[p - 1] = prev;
  const k = 2 / (p + 1);
  for (let i = p; i < vals.length; i++) { prev = vals[i] * k + prev * (1 - k); out[i] = prev; }
  return out;
}

// ================= 交叉取值規則（與 Telegram 程式相同） =================
// candles：已收盤 K 棒 [{ts, c}]，由舊到新。
// ① MA90 在兩線之上 + 黃金交叉，或 ② MA90 在兩線之下 + 死亡交叉 → 取交叉後第一根 K 棒的長 K 線值。
// MA7×MA15 另外要求：做多時 MA7、MA15 都小於 MA30，做空時都大於 MA30；MA15×MA30 另外要求：做多時 MA15、MA30 都小於 MA60，做空時都大於 MA60。
function crossCompute(candles) {
  const cl = candles.map(c => c.c), M = {};
  for (const p of [7, 15, 30, 60, 90]) M[p] = sma(cl, p);
  return [[7, 15], [15, 30]].map(([a, b]) => {
    const A = M[a], B = M[b], T = M[90], events = [];
    for (let i = 1; i < cl.length; i++) {
      if ([A[i - 1], B[i - 1], A[i], B[i], T[i]].some(v => v == null)) continue;
      const d0 = A[i - 1] - B[i - 1], d1 = A[i] - B[i];
      const golden = d0 <= 0 && d1 > 0, death = d0 >= 0 && d1 < 0;
      if (!golden && !death) continue;
      let rule = null;
      if (golden && T[i] > Math.max(A[i], B[i])) rule = 1;
      else if (death && T[i] < Math.min(A[i], B[i])) rule = 2;
      if (rule && a === 7 && !(rule === 1 ? M[30][i] > Math.max(A[i], B[i]) : M[30][i] < Math.min(A[i], B[i]))) rule = null;   // 做多：都小於 MA30；做空：都大於 MA30
      if (rule && a === 15 && !(rule === 1 ? M[60][i] > Math.max(A[i], B[i]) : M[60][i] < Math.min(A[i], B[i]))) rule = null;  // 做多：都小於 MA60；做空：都大於 MA60
      events.push({ ts: candles[i].ts, golden, rule, value: B[i], short: A[i], ma90: T[i], gap: Math.abs(d1) });
    }
    const lines = new Map(candles.map((c, i) => [c.ts, [A[i], B[i], T[i]]]));   // 每根已收盤 K 棒的兩條 K 線與 MA90
    return { a, b, events, lines, latest: events.filter(e => e.rule).at(-1) || null, lastEvent: events.at(-1) || null };
  });
}
// ================= 高風險訊號 =================
// 弱進場：交叉那根收盤已在取值價的錯邊，或 RSI(14) 做多 < 45／做空 > 55
// 逆勢太強：ADX(14) > 35，或價格離 MA90 超過 3.5%（做多在下方、做空在上方）
// 日線逆向：日線收盤在 SMA30 的另一邊（只提示，不算高風險）
// 依合約顯示（2026-12 驗證：8 個合約、2H、近 3 年、MA15＋MA30，前後兩段都要有效才算）：
//   弱進場 7 個合約都有效（SPCX 資料不足，沿用）→ 全部合約都看，之後新加的合約也看
//   逆勢太強只在 BTC、ETH、SOL 有效；日線逆向只在 ETH 有效 → 其他合約不判斷
const RISK = { rsi: 45, adx: 35, far: 3.5 };
const RISK_COINS = { strong: ["BTC", "ETH", "SOL"], daily: ["ETH"] };
const riskChecks = inst => { const c = String(inst || "").split("-")[0]; return { strong: RISK_COINS.strong.includes(c), daily: RISK_COINS.daily.includes(c) }; };
function riskInd(c) {
  const n = c.length, rsi = Array(n).fill(null), adx = Array(n).fill(null), m90 = sma(c.map(x => x.c), 90), a = 1 / 14;
  let ag = null, al = null, tr = null, pdm = null, mdm = null, dx = null;
  for (let i = 1; i < n; i++) {
    const ch = c[i].c - c[i - 1].c, g = Math.max(ch, 0), l = Math.max(-ch, 0);
    ag = ag == null ? g : ag + a * (g - ag); al = al == null ? l : al + a * (l - al);
    if (i >= 14) rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    const t = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    const up = c[i].h - c[i - 1].h, dn = c[i - 1].l - c[i].l, p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
    tr = tr == null ? t : tr + a * (t - tr); pdm = pdm == null ? p : pdm + a * (p - pdm); mdm = mdm == null ? m : mdm + a * (m - mdm);
    const pi = tr ? 100 * pdm / tr : 0, mi = tr ? 100 * mdm / tr : 0, x = pi + mi ? 100 * Math.abs(pi - mi) / (pi + mi) : 0;
    dx = dx == null ? x : dx + a * (x - dx);
    if (i >= 28) adx[i] = dx;
  }
  return { rsi, adx, m90 };
}
// 日線趨勢：訊號 K 棒收盤前最後一根已收完的日線，收盤在 SMA(n) 之上＝1、之下＝-1、資料不足＝0
// n 預設 50（策略 A、回測「空單只在日線向下時做」）；「日線逆向」提示用 30
function dailyTrendFn(daily, bar, n = 50) {
  const ms = FBAR_MS[bar], D = 864e5, dc = daily.map(d => d.c), dma = sma(dc, n);
  return ts => { const close = ts + ms; let lo = 0, hi = daily.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (daily[m].ts + D <= close) { k = m; lo = m + 1; } else hi = m - 1; }
    return k < 0 || dma[k] == null ? 0 : dc[k] > dma[k] ? 1 : dc[k] < dma[k] ? -1 : 0; };
}
function riskOf(c, ind, i, long, entry, trend, chk = { strong: true, daily: true }) {
  const L = long ? 1 : -1, close = c[i].c, rsi = ind.rsi[i], adx = ind.adx[i], m = ind.m90[i];
  const wrong = L * (close - entry) < 0, rsiW = rsi != null && (long ? rsi < RISK.rsi : rsi > 100 - RISK.rsi);
  const dist = m ? L * (close / m - 1) * 100 : null, hot = chk.strong && adx != null && adx > RISK.adx, far = chk.strong && dist != null && dist < -RISK.far;
  const against = chk.daily && !!trend && trend(c[i].ts) === -L;
  const weakWhy = [wrong && (long ? "收盤已跌回取值價下方" : "收盤已漲回取值價上方"), rsiW && `RSI ${rsi.toFixed(0)}`].filter(Boolean);
  const strongWhy = [hot && `ADX ${adx.toFixed(0)}`, far && `離 MA90 ${Math.abs(dist).toFixed(1)}%`].filter(Boolean);
  const weak = wrong || rsiW, strong = hot || far;
  const f90 = f90Of(close, m, ind.m90[i - 20], long);
  return { weak, strong, against, high: weak || strong, weakWhy, strongWhy, rsi, adx, dist, chk, f90,
    tags: [weak && "弱進場", strong && "逆勢太強"].filter(Boolean) };
}
// 濾網（研究參考，2026-12-31 研究的「③＋傾斜」，xbot「MA15濾網」同一套）：只提示、不略過
// side＝價格已在 MA90 另一邊（做多時已在 MA90 上面）；slope＝MA90 往交易方向傾斜（做多時比 20 根前高）；兩個都沒有＝符合
function f90Of(price, m90, m90ago, long) {
  if (m90 == null || m90ago == null || price == null) return null;
  const L = long ? 1 : -1, side = L * (price - m90) > 0, slope = L * (m90 - m90ago) > 0;
  return { side, slope, ok: !side && !slope };
}
const f90Live = (candles, long) => {   // 預告用：現價當收盤價，MA90 含還沒收盤這一根
  const c = candles.map(x => x.c), n = c.length, avg = i => i >= 89 ? c.slice(i - 89, i + 1).reduce((a, b) => a + b, 0) / 90 : null;
  return f90Of(c[n - 1], avg(n - 1), avg(n - 21), long);
};
// 每個取值事件加上 e.risk（daily 可以沒有：只是少了「日線逆向」）
// 日線逆向用 SMA30（比較過 20／30／50／100／200 天）
const RISK_DAILY_N = 30;
function addRisk(c, pairs, daily, bar, inst) {
  const ind = riskInd(c), idx = new Map(c.map((x, i) => [x.ts, i])), trend = daily?.length ? dailyTrendFn(daily, bar, RISK_DAILY_N) : null, chk = riskChecks(inst);
  for (const p of pairs) for (const e of p.events) if (e.rule && idx.has(e.ts)) e.risk = riskOf(c, ind, idx.get(e.ts), e.rule === 1, e.value, trend, chk);
}
const riskText = k => !k?.high ? "" : "⚠ 高風險：" + [k.weak && `弱進場（${k.weakWhy.join("、")}）`, k.strong && `逆勢太強（${k.strongWhy.join("、")}）`].filter(Boolean).join("、");
// 取值線的顏色跟著K 線設定（沒設定時：MA15 黃、MA30 青，跟行情頁預設一樣）
function colorOf(p) {
  try { const l = JSON.parse(localStorage.getItem("maLines") || "[]").find(m => m.period === p && m.type !== "EMA"); if (l) return l.color; } catch {}
  return { 15: "#ffeb3b", 30: "#18ffff" }[p];
}
// 標籤上的字色：底色亮用黑字、底色暗用白字
function textOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); if (!m) return "#0d1117";
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#0d1117" : "#ffffff";
}
const crossBar = () => { try { return localStorage.getItem("xBar") || "2H"; } catch { return "2H"; } };
// fast：先算出取值與狀態就回傳，細 K 棒交給呼叫端在背景補（res.pending 表示還在細算）
async function loadCross(inst, bar, fast = false) {
  const rows = await getJSON(`${OKX}/market/candles?instId=${encodeURIComponent(inst)}&bar=${bar}&limit=300`);
  if (!rows.length) throw new Error("沒有資料");
  const all = rows.reverse().map(r => ({ ts: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], confirm: r[8] === "1" }));
  const closed = all.filter(c => c.confirm);
  const res = { inst, bar, price: all.at(-1).c, pairs: crossCompute(closed), lastClosedTs: closed.at(-1)?.ts, candles: all };
  try { res.daily = await getDaily(inst); computeA(res); } catch { res.A = null; }
  try { addRisk(closed, res.pairs, res.daily, bar, inst); } catch {}
  if (fast) res.pending = computeRounds(res).length > 0;
  else for (let n = 0; n < 6 && (n === 0 || res.pending); n++) await refineRounds(res);
  return res;
}

// ================= 止盈止損：每個取值自動追蹤一輪 =================
// 設定（存在這支手機）：每個交易對可以自訂，沒設定就用預設（止盈 2.5%、止損 2.4%）
// 2026-12-15 依 5 年滾動驗證統一（知識庫 R-012～R-014）：各幣個別挑的止盈止損在沒看過的年份沒有比較好；
// 同一組套用全部幣時 2.5%／2.4%～2.5% 是最穩的平台（6 幣 2023～2026 每單約 +0.21%、四年都正）
// u：每單金額（USDT，整數）＝止盈時至少要賺的金額，用來換算下單數量；對應回測「依止盈止損比例」的 1 單位＝u × 止損幅度 ÷ 止盈幅度
const PLAN_DEFAULT = { tp: 2.5, sl: 2.4, unit: "%", u: 10 };
const lsJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const planDefault = () => ({ ...PLAN_DEFAULT, ...lsJSON("planDefault", {}) });
// 止盈止損的合理範圍（%）：太小會被手續費＋滑價（來回約 0.07%～0.1%）吃掉大半，且容易同一根 K 棒裡就碰到；太大很少碰到、持倉很久，止損一次虧很多
const PLAN_MIN = 0.5, PLAN_MAX = 15;
// ---- 網頁自己的提示／確認視窗（取代瀏覽器內建的 alert／confirm：內建的標題固定是網址，不能改） ----
// 回傳 Promise：按確定＝true、取消或點背景＝false。cancel 給空字串＝只有一個按鈕的提示。嵌在行情頁時開在行情頁上
const uiDoc = () => { try { if (window.frameElement && parent.document.body) return parent.document; } catch {} return document; };
// 跟 uiAsk 一樣的視窗，多一個輸入框：回傳 null（取消）或輸入的文字
function uiAskInput(title, msg, label, placeholder = "", ok = "確定") {
  return new Promise(res => {
    const doc = uiDoc(), m = doc.createElement("div"), html = doc.documentElement, locked = html.classList.contains("pp-lock");
    m.className = "pp-mask ui-ask";
    m.innerHTML = `<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="ua-t">${esc(title)}</div><div class="ua-m">${esc(msg)}</div>
      <label style="display:flex;flex-direction:column;gap:4px;font-size:13px;margin:4px 0 10px">${esc(label)}<input class="ua-in" inputmode="decimal" placeholder="${esc(placeholder)}" style="font-size:16px;padding:8px 10px;border-radius:8px;border:1px solid var(--line,#444);background:var(--panel2,#222);color:inherit"></label>
      <div class="ua-b"><button class="pp-btn" data-a="0">取消</button><button class="pp-btn primary" data-a="1">${esc(ok)}</button></div></div>`;
    const done = v => { m.remove(); if (!locked) html.classList.remove("pp-lock"); res(v); };
    m.addEventListener("click", e => { const a = e.target.closest("[data-a]")?.dataset.a; if (a) done(a === "1" ? m.querySelector(".ua-in").value.trim() : null); else if (e.target === m) done(null); });
    doc.body.appendChild(m); html.classList.add("pp-lock"); setTimeout(() => m.querySelector(".ua-in")?.focus(), 50);
  });
}
function uiAsk(title, msg, ok = "確定", cancel = "取消", head = "") {
  return new Promise(res => {
    const doc = uiDoc();
    if (!doc.body) return res(cancel ? confirm(`${title}\n\n${msg}`) : (alert(`${title}\n\n${msg}`), true));   // 頁面還沒建好：退回內建視窗
    const m = doc.createElement("div"), html = doc.documentElement, locked = html.classList.contains("pp-lock");
    m.className = "pp-mask ui-ask";
    m.innerHTML = `<div class="pp-sheet" role="${cancel ? "alertdialog" : "dialog"}" aria-modal="true" aria-label="${esc(title)}">
      <div class="ua-t">${esc(title)}</div>
      <div class="ua-m">${head ? `<b>${esc(head)}</b>\n` : ""}${esc(msg)}</div>
      <div class="ua-b">${cancel ? `<button class="pp-btn" data-a="0">${esc(cancel)}</button>` : ""}<button class="pp-btn primary" data-a="1">${esc(ok)}</button></div></div>`;
    const done = v => { m.remove(); if (!locked) html.classList.remove("pp-lock"); res(v); };
    m.addEventListener("click", e => { const a = e.target.closest("[data-a]")?.dataset.a; if (a) done(a === "1"); else if (e.target === m) done(!cancel); });   // 點背景＝取消（只有提示時＝知道了）
    doc.body.appendChild(m); html.classList.add("pp-lock");
  });
}
const uiTell = (title, msg, ok = "知道了") => uiAsk(title, msg, ok, "");
const RANGE_T = "⚠ 止盈止損超出合理範圍";
function planRangeWarn(tp, sl) {
  const bad = [["止盈", tp], ["止損", sl]].filter(([, v]) => v != null && (v < PLAN_MIN || v > PLAN_MAX));
  if (!bad.length) return "";
  return `${bad.map(([n, v]) => `${n} ${+v.toFixed(3)}%`).join("、")} 超出一般合理範圍（${PLAN_MIN}%～${PLAN_MAX}%）：\n` +
    `・小於 ${PLAN_MIN}%：手續費＋滑價會吃掉大半利潤，也容易在同一根 K 棒裡就碰到，結果不準\n` +
    `・大於 ${PLAN_MAX}%：很少碰到、持倉時間很長，止損一次虧很多\n\n確定要用這個數字嗎？`;
}
const planU = p => Math.max(1, Math.round(+(p?.u ?? planDefault().u) || 10));
// 下單數量（顆）：扣掉手續費後止盈至少淨賺 U（數量往上取到 OKX 的最小單位），回傳張數與止盈淨賺、止損淨虧
// 費用跟回測預設一樣：掛單進場 0.02%、止盈 0.02%、止損 0.05%＋滑價 0.03%（都以成交金額計）
const ORD_FEE = { in: 0.02, tp: 0.02, sl: 0.05, slip: 0.03 };
// mkt＝市價進場（策略 A）：進場用吃單手續費 0.05%＋滑價 0.03%
function orderQty(inst, L, U, mkt) {
  const q = tickMap?.q?.[inst], dTp = Math.abs(L.tp - L.entry), dSl = Math.abs(L.sl - L.entry), fin = mkt ? ORD_FEE.sl + ORD_FEE.slip : ORD_FEE.in;
  const tpNet = dTp - (fin * L.entry + ORD_FEE.tp * L.tp) / 100, slNet = dSl + (fin * L.entry + (ORD_FEE.sl + ORD_FEE.slip) * L.sl) / 100;   // 每顆
  if (!q || !q.lot || !(tpNet > 0)) return null;
  const step = q.ct * q.lot, sd = String(+step.toPrecision(12)).split(".")[1]?.length || 0;
  let n = Math.ceil(U / tpNet / step - 1e-9), atMin = false;
  if (n * q.lot < q.min - 1e-12) { n = Math.ceil(q.min / q.lot - 1e-9); atMin = true; }
  const coin = +(n * step).toFixed(sd);
  return { coin, coinTxt: coin.toFixed(sd), swap: q.ct !== 1 || /-SWAP$/.test(inst), ct: +(coin / q.ct).toPrecision(12), tpU: coin * tpNet, slU: coin * slNet, atMin, unit: coin * dSl };
}
// 自訂止盈止損：每個幣種的每個週期各自一組，key＝幣種|週期；沒設定就用預設
const PLAN_BARS = ["30m", "1H", "2H", "4H", "6H", "12H", "1D"];
// 再細分到每條線：key＝幣種|週期|線（MA15、MA30 各自一組）
const PLAN_LINES = [15, 30];
const planKey = (inst, bar, b) => `${inst}|${bar}|${b}`;
const planOwn = (inst, bar, b) => lsJSON("plans", {})[planKey(inst, bar, b)] || null;
// 策略 A 沒自訂時用研究報告的 1.5%／2%，不跟預設
// 設定的來源：d＝預設、c＝自訂（自己在卡片改的）、r＝推薦（回測頁「存成取值總覽的設定」）
// 只存了每單金額（沒有止盈止損數字）＝止盈止損仍跟預設，來源算預設
const planSrc = (inst, bar, b) => { const o = planOwn(inst, bar, b); return !o || o.tp == null ? "d" : o.src === "bt" ? "r" : "c"; };
const planFor = (inst, bar, b) => ({ ...(b === "A" ? A_PLAN : planDefault()), ...(planOwn(inst, bar, b) || {}) });
const PLAN_TABS = [...PLAN_LINES, "A"];
const lnOf = v => v === "A" ? "A" : +v;
// 第一次使用（還沒有任何止盈止損設定）時，2H 預設清單各幣種先填入回測挑出的組合（只剩策略 A；MA15／MA30 一律用上面的預設）：
// 2026-12 精確模式、近 1 年（SPCX 從 2026-05 上市起），用回測頁「多期間建議」（3 個月、6 個月、1 年）挑分數最高的一組 [止盈 %, 止損 %]
const PLAN_SEED = {
  A: { BTC: [2.5, 1.8], ETH: [1, 1.5], SOL: [2.5, 1.5], XRP: [1.5, 1], BNB: [2.5, 1], OKB: [3, 2.5], LTC: [2, 1.5], SPCX: [2, 2.5] } };
(() => { try { if (localStorage.getItem("plans") !== null) return;
  const all = {};
  for (const [b, m] of Object.entries(PLAN_SEED)) for (const [c, [tp, sl]] of Object.entries(m)) all[`${c}-USDT-SWAP|2H|${b}`] = { tp, sl, unit: "%", src: "bt" };
  lsSet("plans", all); } catch {} })();
// 內建的策略 A 組合是回測挑出來的：來源標「推薦」（舊版存的沒有來源，會被標成自訂）
(() => { try { const all = lsJSON("plans", {}); let ch = false;
  for (const [c, [tp, sl]] of Object.entries(PLAN_SEED.A)) { const p = all[`${c}-USDT-SWAP|2H|A`];
    if (p && !p.src && +p.tp === tp && +p.sl === sl && (p.unit || "%") === "%") { p.src = "bt"; ch = true; } }
  if (ch) lsSet("plans", all); } catch {} })();
// 舊格式（一個幣種全部週期共用）→ 複製到每個週期，效果不變
(() => { const all = lsJSON("plans", {}); let changed = false;
  for (const k of Object.keys(all)) if (!k.includes("|")) { for (const b of PLAN_BARS) all[`${k}|${b}`] ??= all[k]; delete all[k]; changed = true; }
  for (const k of Object.keys(all)) if (k.split("|").length === 2) { for (const b of PLAN_LINES) all[`${k}|${b}`] ??= all[k]; delete all[k]; changed = true; }   // 舊格式（兩條線共用）→ 兩條線各一份
  if (changed) lsSet("plans", all); })();
// 2026-12-15：MA15／MA30 預設改為 2.5%／2.4%。舊的第一次使用預設（2H MA15 各幣）與舊預設 2%／1.8% 視為「沒自訂」，
// 刪掉改跟新預設；使用者自己改成其他數字的不動。每台裝置只做一次（planV 不同步）
(() => { try { if (lsJSON("planV", 0) >= 2) return;
  const OLD15 = { BTC: [2.5, 1.8], ETH: [2, 2.5], SOL: [2.5, 2], XRP: [2.5, 2.5], BNB: [3, 2.5], OKB: [3, 1.5], LTC: [1, 1.8], SPCX: [1.5, 2.5] }, all = lsJSON("plans", {});
  for (const [k, p] of Object.entries(all)) {
    const [inst, bar, b] = k.split("|"); if (b === "A" || (p.unit || "%") !== "%") continue;
    const o = bar === "2H" && b === "15" && /-USDT-SWAP$/.test(inst) ? OLD15[inst.split("-")[0]] : null;
    if ((+p.tp === 2 && +p.sl === 1.8) || (o && +p.tp === o[0] && +p.sl === o[1])) delete all[k];
  }
  lsSet("plans", all);
  const d = lsJSON("planDefault", null); if (d && +d.tp === 2 && +d.sl === 1.8) localStorage.removeItem("planDefault");
  lsSet("planV", 2); } catch {} })();
// 取值價、止盈止損價都四捨五入到 OKX 的價格位數（實際掛單只能用這些價格）；plan.dec 沒有時不處理
function planLevels(e, plan) {
  const r = x => plan.dec == null ? x : +x.toFixed(plan.dec);
  // 止盈止損跟 OKX 下單介面一樣「直接捨去」到最小價格單位（85.62 做多 2.5%／2.4%：87.7605→87.76、83.56512→83.56）；1e-6 避免 87.76 算成 87.7599… 被多捨一格
  const fl = x => { if (plan.dec == null) return x; const k = 10 ** plan.dec; return +(Math.floor(x * k + 1e-6) / k).toFixed(plan.dec); };
  const long = e.golden, v = r(e.value);
  const d1 = plan.unit === "%" ? v * plan.tp / 100 : +plan.tp, d2 = plan.unit === "%" ? v * plan.sl / 100 : +plan.sl;
  return { long, entry: v, tp: fl(long ? v + d1 : v - d1), sl: fl(long ? v - d2 : v + d2), pen: +plan.pen || 0 };
}
// 碰到取值價＝成交。pen（回測用，%）：價格要穿過取值價這麼多才算成交（掛單排隊、剛好碰到就反彈的單可能沒成交）
const touchE = (L, h, l) => L.long ? l <= L.entry * (1 - (L.pen || 0) / 100) && L.entry <= h : l <= L.entry && h >= L.entry * (1 + (L.pen || 0) / 100);
// 一輪的流程（每組 K 線各自獨立，同時只追蹤一筆）：
// 取值 → 從下一根 K 棒起價格碰到取值價（最低價 ≤ 取值價 ≤ 最高價）＝進場 → 一直追蹤到碰到止盈或止損才結束，
//   持倉期間出現的取值一律「略過」，平倉後等下一個新的取值。
// 還沒進場時：出現新的取值＝「未進場」；已收盤 K 棒的兩條 K 線都越過 MA90（做多：都在上；做空：都在下）＝「作廢」；
//   沒碰到取值價、價格就先到止損價＝「作廢」（原因不同，cancelSL 標記）。
//   同一根 K 棒裡先碰到取值價、收盤才越過 MA90，算有進場。
// 交叉那根 K 棒（N）也算：用 1 分鐘 K 棒找出交叉的那一分鐘，之後碰到取值價就算在 N 裡進場。
// 同一根 K 棒裡看不出先後時（進場那根又碰到止盈／止損、或同時碰到止盈和止損），改看小週期 K 棒（2H 用 1 分鐘）；
// 小週期資料還沒讀到或讀不到時保守處理：進場那根只算止損，兩邊都碰到算止損。
function fineSim(rows, L, entered) {
  for (const [, h, l] of rows) {
    const hitSL = L.long ? l <= L.sl : h >= L.sl, hitTP = L.long ? h >= L.tp : l <= L.tp;
    if (!entered) {
      if (touchE(L, h, l)) { entered = true; if (hitSL) return { entered, result: { type: "sl", same: true } }; }
      continue;
    }
    if (hitSL) return { entered, result: { type: "sl", same: hitTP } };
    if (hitTP) return { entered, result: { type: "tp" } };
  }
  return { entered, result: null };
}
// 交叉那根 K 棒（N）裡：用 1 分鐘 K 棒逐分鐘算即時的短、長 K 線，找出第一次交叉的那一分鐘；
// 交叉之後（下一分鐘起）碰到取值價才算在 N 裡進場。回傳 null＝N 裡沒進場。
function crossBarEntry(all, i, pair, L, rows) {
  const a = pair.a, b = pair.b; if (i < b - 1) return null;
  const sum = n => { let s = 0; for (let k = i - n + 1; k < i; k++) s += all[k].c; return s; };
  const sa = sum(a), sb = sum(b);
  let k0 = -1;
  for (let k = 0; k < rows.length; k++) {
    const c = rows[k][3], A = (sa + c) / a, B = (sb + c) / b;
    if (L.long ? A > B : A < B) { k0 = k; break; }
  }
  if (k0 < 0) return null;
  const r = fineSim(rows.slice(k0 + 1), L, false);
  return r.entered ? r : null;
}
function trackRounds(all, pair, plan, price, fine) {
  const idx = new Map(all.map((c, i) => [c.ts, i]));
  const evs = pair.events.filter(e => e.rule && idx.has(e.ts));
  const out = [];
  let freeFrom = -1;                        // 平倉（或作廢）那根 K 棒的索引：在它之前出現的取值略過；同一根收盤才出現的照常追蹤
  let holdingForever = false;               // 還在持倉中（沒碰到止盈止損）
  for (let k = 0; k < evs.length; k++) {
    const e = evs[k], i = idx.get(e.ts), pl = typeof plan === "function" ? plan(e) : plan, L = { ...planLevels(e, pl), plan: pl };   // plan 可以是函式：每一筆用自己的止盈止損
    if (holdingForever || i < freeFrom) { out.push({ e, b: pair.b, ...L, entryAt: null, result: null, status: "skipped", need: [], pnl: null }); continue; }
    const nextI = k + 1 < evs.length ? idx.get(evs[k + 1].ts) : Infinity;
    let entry = null, result = null, voidAt = null, endI = null, cancelSL = false; const need = [];
    const look = (c, entered) => {
      const f = fine ? fine(c.ts) : null;
      if (f) { const r = fineSim(f, L, entered); return { result: r.result && { ...r.result, ts: c.ts, fine: true } }; }
      if (f === undefined && fine) need.push(c.ts);
      return null;
    };
    // 先看交叉那根 K 棒（N）裡、交叉之後有沒有碰到取值價
    const N = all[i];
    if (touchE(L, N.h, N.l) && fine) {
      const f = fine(N.ts);
      if (f === undefined) need.push(N.ts);
      else if (f) {
        const r = crossBarEntry(all, i, pair, L, f);
        if (r) { entry = { ts: N.ts, inN: true }; if (r.result) { result = { ...r.result, ts: N.ts, fine: true }; endI = i; } }
      }
    }
    for (let j = i + 1; j < all.length && !result; j++) {
      const c = all[j];
      if (!entry && j > nextI) break;       // 還沒進場就出現新的取值：未進場
      const hitSL = L.long ? c.l <= L.sl : c.h >= L.sl, hitTP = L.long ? c.h >= L.tp : c.l <= L.tp;
      if (!entry) {
        // 還沒進場、價格就先到止損價（沒碰到取值價）＝作廢（原因：沒進場就到止損價）。2026-12-22 使用者決定採用
        if (hitSL && !touchE(L, c.h, c.l)) { voidAt = c.ts; endI = j; cancelSL = true; break; }
        if (!touchE(L, c.h, c.l)) {
          const ln = c.confirm && pair.lines?.get(c.ts);
          if (ln && ln.every(v => v != null) && (L.long ? ln[0] > ln[2] && ln[1] > ln[2] : ln[0] < ln[2] && ln[1] < ln[2])) { voidAt = c.ts; endI = j; break; }
          continue;
        }
        entry = { ts: c.ts };
        if (!hitSL && !hitTP) continue;
        const r = look(c, false);
        if (r) { if (r.result) { result = r.result; endI = j; break; } continue; }
        if (hitSL) { result = { type: "sl", ts: c.ts, same: true }; endI = j; break; }
        continue;
      }
      if (hitSL && hitTP) {
        const r = look(c, true);
        if (r) { if (r.result) { result = r.result; endI = j; break; } continue; }
        result = { type: "sl", ts: c.ts, same: true }; endI = j; break;
      }
      if (hitSL) { result = { type: "sl", ts: c.ts }; endI = j; break; }
      if (hitTP) { result = { type: "tp", ts: c.ts }; endI = j; break; }
    }
    let status;
    if (result) { status = result.type; freeFrom = endI; }
    else if (entry) { status = (L.long ? price - L.entry : L.entry - price) >= 0 ? "profit" : "loss"; holdingForever = true; }
    else if (voidAt) { status = "void"; freeFrom = endI; }
    else status = nextI === Infinity ? "wait" : "expired";
    const pnl = status === "profit" || status === "loss" ? (L.long ? price - L.entry : L.entry - price) / L.entry * 100 : null;
    out.push({ e, b: pair.b, ...L, entryAt: entry, result, voidAt, status, need, pnl, ...(cancelSL ? { cancelSL } : {}) });
  }
  return out;
}
// ---- 小週期 K 棒（判斷同一根 K 棒裡的先後）：已收盤的存在手機，未收盤的 50 秒內重複使用 ----
const FBAR_MS = { "1m": 6e4, "3m": 18e4, "5m": 3e5, "15m": 9e5, "30m": 18e5, "1H": 36e5, "2H": 72e5, "4H": 144e5, "6H": 216e5, "12H": 432e5, "1D": 864e5, "1W": 6048e5 };
const fineBarOf = bar => { const ms = FBAR_MS[bar]; return ["1m", "3m", "5m", "15m", "30m", "1H"].find(f => FBAR_MS[f] < ms && ms / FBAR_MS[f] <= 300) || null; };
const fineMem = new Map(), FINE_KEY = "fineCache", FINE_MAX = 120;   // 每個週期各留 120 筆
let fineDisk = null, fineSaveT = null;
const fineStore = () => fineDisk || (fineDisk = lsJSON(FINE_KEY, {}));
function fineSave() {
  clearTimeout(fineSaveT);
  fineSaveT = setTimeout(() => {
    const c = fineStore(), per = {};
    for (const k of Object.keys(c).reverse()) { const b = k.split("|")[1]; per[b] = (per[b] || 0) + 1; if (per[b] > FINE_MAX) delete c[k]; }
    try { localStorage.setItem(FINE_KEY, JSON.stringify(c)); }
    catch { const ks = Object.keys(c); ks.slice(0, ks.length >> 1).forEach(k => delete c[k]); try { localStorage.setItem(FINE_KEY, JSON.stringify(c)); } catch {} }
  }, 1500);
}
function fineGet(inst, bar, ts) {
  const k = `${inst}|${bar}|${ts}`, m = fineMem.get(k);
  if (m && m.exp > Date.now()) return m.rows;
  const c = fineStore()[k];
  if (c && c[0]?.length === 4) { fineMem.set(k, { rows: c, exp: Infinity }); return c; }   // 舊格式（沒有收盤價）重讀
  return undefined;
}
// 讀不到（斷網、被限速、OKX 錯誤）：不當成「沒有資料」，那根 K 棒繼續算「還在確認」，1 分鐘後再試（期間不判斷、不提醒、不寫前瞻紀錄）
const fineFail = new Map(), FINE_RETRY = 6e4;
async function fineFetch(inst, bar, ts, confirmed) {
  const fb = fineBarOf(bar), ms = FBAR_MS[bar], k = `${inst}|${bar}|${ts}`, out = new Map();
  if (fineFail.get(k) > Date.now() - FINE_RETRY) return false;
  const add = rows => { for (const r of rows) { const t = +r[0]; if (t >= ts && t < ts + ms) out.set(t, [t, +r[2], +r[3], +r[4]]); } };
  try {
    if (!confirmed) add(await getJSON(`${OKX}/market/candles?instId=${encodeURIComponent(inst)}&bar=${fb}&limit=300`));
    else {
      let after = ts + ms;
      for (let n = 0; n < 4; n++) {
        const rows = await getJSON(`${OKX}/market/history-candles?instId=${encodeURIComponent(inst)}&bar=${fb}&after=${after}&limit=100`);
        if (!rows.length) break;
        add(rows);
        const oldest = +rows.at(-1)[0]; if (oldest <= ts) break;
        after = oldest; await sleep(120);
      }
    }
  } catch { fineFail.set(k, Date.now()); return false; }
  fineFail.delete(k);
  const rows = [...out.values()].sort((a, b) => a[0] - b[0]);
  if (!rows.length) { fineMem.set(k, { rows: null, exp: confirmed ? Infinity : Date.now() + 5e4 }); return; }
  if (!confirmed) { fineMem.set(k, { rows, exp: Date.now() + 5e4 }); return; }
  fineMem.set(k, { rows, exp: Infinity });
  const c = fineStore(); delete c[k]; c[k] = rows; fineSave();
  return true;
}
// 計算所有輪次；回傳還需要小週期資料的 K 棒時間
// ---- 使用者自己的掛單：{ ts: 哪一次取值, at: 標示的時間 }，只看標示之後的價格 ----
// 每個週期各自一筆：key＝幣種|週期|線（各週期可以用不同的交易策略，互不影響）
const orderKey = (inst, bar, b) => `${inst}|${bar}|${b}`;
const asOrder = v => v == null ? null : typeof v === "number" ? { ts: v, at: v } : v;
// 「我的單」最後一次操作的時間（標示、我已成交、取消已成交、手動出場）：兩台裝置合併時留比較新的
const ordTime = v => { const o = asOrder(v); if (!o) return 0; return Math.max(+o.at || 0, +o.mf?.at || 0, typeof o.exit === "number" ? o.exit : 0, +o.upd || 0); };
// 清除標示也記下來（ordDel：key → { ts, at }）：合併時另一台的舊標示不會把已清掉的單加回來；保留 30 天
function ordDelMark(k, ts) { const d = lsJSON("ordDel", {}), old = Date.now() - 30 * 864e5; for (const [x, v] of Object.entries(d)) if (!(v?.at > old)) delete d[x]; d[k] = { ts, at: Date.now() }; lsSet("ordDel", d); }
// 合併兩份「我的單」：兩邊的標示都保留；同一條線兩邊都有，用最後操作比較新的那一份；清除標示比標示新的，就維持清除
function ordMerge(curO, curD, othO, othD) {
  const O = {}, D = {}, win = {};
  for (const k of new Set([...Object.keys(curD || {}), ...Object.keys(othD || {})])) { const a = curD?.[k], b = othD?.[k]; D[k] = !a ? b : !b ? a : (b.at > a.at ? b : a); }
  for (const k of new Set([...Object.keys(curO || {}), ...Object.keys(othO || {})])) {
    const a = curO?.[k], b = othO?.[k], pick = a == null ? "oth" : b == null ? "cur" : ordTime(b) > ordTime(a) ? "oth" : "cur", v = pick === "cur" ? a : b;
    if (D[k] && D[k].at >= ordTime(v)) continue;   // 之後清除過
    O[k] = v; win[k] = pick;
  }
  return { O, D, win };
}
const getOrder = (inst, b, bar) => {
  const all = lsJSON("orders", {}), o = asOrder(all[orderKey(inst, bar, b)]);
  if (o) return o;
  const old = asOrder(all[`${inst}|${b}`]);          // 舊格式（沒分週期）：記了週期就只算那個週期；沒記的等找到取值時再搬
  return old && (!old.bar || old.bar === bar) ? { ...old, legacy: true } : null;
};
// 掛單後：價格回到取值價＝成交；成交後碰到止盈或止損＝結束（同一根看不出先後時改看小週期 K 棒，仍不行就算止損）
function simOrder(all, L, at, barMs, fine, need, preFill = false) {
  let fill = preFill ? at : null;   // 使用者按了「我已成交」：從那一刻起就算持倉
  const look = (c, rows, entered) => {
    const r = fineSim(rows, L, entered);
    if (!entered && r.entered) fill = c.ts;
    return r.result ? { fill, result: { ...r.result, ts: c.ts, fine: true } } : null;
  };
  for (const c of all) {
    if (c.ts + barMs <= at) continue;
    if (c.ts < at) {                                   // 標示當時那一根：只看標示之後的分鐘
      const f = fine ? fine(c.ts) : null;
      if (f === undefined && fine) need.push(c.ts);
      if (!f) continue;
      const done = look(c, f.filter(r => r[0] >= at), !!fill); if (done) return done; continue;
    }
    const hitSL = L.long ? c.l <= L.sl : c.h >= L.sl, hitTP = L.long ? c.h >= L.tp : c.l <= L.tp;
    if (!fill) {
      if (!touchE(L, c.h, c.l)) continue;
      if (!hitSL && !hitTP) { fill = c.ts; continue; }
    } else if (!(hitSL && hitTP)) {
      if (hitSL) return { fill, result: { type: "sl", ts: c.ts } };
      if (hitTP) return { fill, result: { type: "tp", ts: c.ts } };
      continue;
    }
    const f = fine ? fine(c.ts) : null;               // 同一根裡看不出先後
    if (f) { const done = look(c, f, !!fill); if (done) return done; fill = fill || c.ts; continue; }
    const pend = f === undefined && !!fine; if (pend) need.push(c.ts);
    fill = fill || c.ts;
    if (hitSL) return { fill, result: { type: "sl", ts: c.ts, same: true, pend } };   // pend：小週期 K 棒還沒讀到，先保守算止損（還在確認）
  }
  return { fill, result: null };
}
// ---- 每一單當時的止盈止損（planSnap）：進場、結束、或你標示掛單之後就固定，之後改設定不會改到它 ----
// 還在等待進場、你也還沒標示掛單的那一單，照目前設定（你改設定通常就是為了這一單）
// 格式：{ "幣種|週期|線|取值時間": [止盈, 止損, 單位, 每單盈虧U, 來源 d／c／r] }（2026-12-19 以前的沒有來源）
const SNAP_KEY = "planSnap", SNAP_DAYS = 400;
const snapOf = s => s && { tp: s[0], sl: s[1], unit: s[2], u: s[3], snap: true };
function planSnapSet(inst, bar, b, ts, force) {
  const all = lsJSON(SNAP_KEY, {}), k = `${inst}|${bar}|${b}|${ts}`;
  if (all[k] && !force) return;
  const p = planFor(inst, bar, b); all[k] = [+p.tp, +p.sl, p.unit, planU(p), planSrc(inst, bar, b)]; lsSet(SNAP_KEY, all);
}
function computeRounds(res) {
  const dec = tickMap?.m?.[res.inst], fine = fineBarOf(res.bar) ? ts => fineGet(res.inst, res.bar, ts) : null;
  // 策略 A 也一起重算：它需要的小週期 K 棒跟 MA 線一起補讀（回測精確模式也讀，兩邊才會一致）
  if (res.daily) { try { computeA(res); } catch { res.A = null; } }
  const needs = [...(res.A?.need || [])], snaps = lsJSON(SNAP_KEY, {}); let snapDirty = false;
  res.pairs.forEach(p => {
    const cur = { ...planFor(res.inst, res.bar, p.b), dec }, src = planSrc(res.inst, res.bar, p.b), kp = `${res.inst}|${res.bar}|${p.b}|`;
    p.rounds = trackRounds(res.candles, p, e => { const s = snapOf(snaps[kp + e.ts]); return s ? { ...cur, ...s } : cur; }, res.price, fine);
    for (const r of p.rounds) if (!snaps[kp + r.e.ts] && r.status !== "wait" && !r.need.length) { snaps[kp + r.e.ts] = [+cur.tp, +cur.sl, cur.unit, planU(cur), src]; snapDirty = true; }
    p.round = p.rounds.filter(r => r.status !== "skipped").at(-1) || null;
    needs.push(...p.rounds.flatMap(r => r.need));
    let o = getOrder(res.inst, p.b, res.bar); const R = o && p.rounds.find(r => r.e.ts === o.ts);
    if (o?.legacy && (R || o.bar)) {                  // 舊標記搬到這個週期
      const all = lsJSON("orders", {}); delete all[`${res.inst}|${p.b}`];
      const { legacy, ...rest } = o; o = { ...rest, bar: res.bar }; all[orderKey(res.inst, res.bar, p.b)] = o; lsSet("orders", all);
    }
    // 手動出場：只追蹤到出場那一刻；之前沒碰到止盈止損就是「已手動出場」
    // 「我已成交」（mf）：從按下那一刻起算持倉；止盈止損照系統用取值價算的價格（使用者決定），成交價只用來算盈虧
    const mf = o?.mf, OL = R && mf ? { ...R, entry: mf.px || R.entry } : R;
    p.order = R ? { ...o, R, L: OL, ...simOrder(o.exit ? res.candles.filter(c => c.ts < o.exit) : res.candles, OL, mf ? mf.at : o.at, FBAR_MS[res.bar], fine, needs, !!mf) } : o ? { ...o, R: null } : null;
    if (p.order?.fill && !p.order.result && !p.order.exit) p.order.pnl = (R.long ? res.price - OL.entry : OL.entry - res.price) / OL.entry * 100;
  });
  if (snapDirty) {
    const old = Date.now() - SNAP_DAYS * 864e5;
    for (const k of Object.keys(snaps)) if (+k.split("|").pop() < old) delete snaps[k];
    lsSet(SNAP_KEY, snaps);
  }
  return [...new Set(needs)];
}
// 每次補最多 n 根細 K 棒；新的先補（最新一輪最重要）。res.pending＝還有沒補完的
async function refineRounds(res, n = 8) {
  const needs = computeRounds(res).sort((a, b) => b - a);
  if (!needs.length) { res.pending = false; res.fineErr = 0; return false; }
  let bad = 0;
  for (const ts of needs.slice(0, n)) {
    const c = res.candles.find(x => x.ts === ts);
    if ((await fineFetch(res.inst, res.bar, ts, !!c?.confirm)) === false) bad++;
  }
  res.pending = computeRounds(res).length > 0;
  // res.fineErr：這次有幾根小週期 K 棒讀不到；res.fineRetry：之前不要再排進背景細算（免得一直重試）
  res.fineErr = res.pending ? bad : 0; res.fineRetry = bad ? Date.now() + FINE_RETRY : 0;
  return true;
}
const STATUS = {
  wait: { name: "等待進場", cls: "st-wait" }, profit: { name: "盈利中", cls: "st-profit" }, loss: { name: "虧損中", cls: "st-loss" },
  tp: { name: "已止盈", cls: "st-tp" }, sl: { name: "已止損", cls: "st-sl" }, expired: { name: "未進場", cls: "st-out" },
  void: { name: "作廢", cls: "st-out" }, skipped: { name: "略過", cls: "st-out" }, watch: { name: "觀察中", cls: "st-out" }, exit: { name: "已出場", cls: "st-out" },
};
// 卡片上顯示的狀態（舊的「觀察中／已出場」手動狀態已取消，改用掛單標示的「我已手動出場」）
function shownStatus(inst, round) {
  if (!round) return null;
  return { ...STATUS[round.status], key: round.status };
}
function statusChip(inst, round) {
  const st = shownStatus(inst, round); if (!st) return "";
  // 同一根 K 棒碰到兩邊、小週期 K 棒還沒讀到：還沒定案，不顯示「已止盈／已止損」
  if ((st.key === "sl" || st.key === "tp") && round.need?.length) return `<span class="st st-wait" title="同一根 K 棒裡分不出先後，正在讀小週期 K 棒確認">確認中…</span>`;
  const pnl = !st.manual && round.pnl != null ? ` ${round.pnl >= 0 ? "+" : ""}${round.pnl.toFixed(1)}%` : "";
  // 小字：作廢的原因；結束（止盈、止損、作廢）的時間；持倉中的進場時間
  const sm = t => `<small style="display:block;font-size:9px;font-weight:400;line-height:1.2;opacity:.85">${t}</small>`;
  const why = st.key === "void" && round.voidAt ? sm(round.cancelSL ? "先到止損價" : "越過 MA90") : st.key === "skipped" ? sm("持倉中") : "";   // 略過：這條線前一單還在持倉
  const at = (st.key === "tp" || st.key === "sl") && round.result?.ts ? tw(round.result.ts) : st.key === "void" && round.voidAt ? tw(round.voidAt)
    : (st.key === "profit" || st.key === "loss") && round.entryAt?.ts ? `${tw(round.entryAt.ts)} 進場` : "";
  const when = at ? sm(at) : "";
  return `<span class="st ${st.cls}"${why || when ? ' style="text-align:center"' : ""}>${st.name}${pnl}${st.manual ? "·手動" : ""}${why}${when}</span>`;
}
// 歷史統計：已結束的輪次
function roundStats(rounds) {
  const done = rounds.filter(r => r.status === "tp" || r.status === "sl");
  const tp = done.filter(r => r.status === "tp").length;
  return { n: rounds.filter(r => r.status !== "skipped").length, tp, sl: done.length - tp, out: rounds.filter(r => r.status === "expired").length,
           void: rounds.filter(r => r.status === "void").length, skip: rounds.filter(r => r.status === "skipped").length,
           rate: done.length ? Math.round(tp / done.length * 100) : null };
}

// ================= 策略 A：突破＋放量＋日線趨勢 =================
// 訊號在 K 棒收盤時成立（只用已收盤的資料）；日線用「已收盤」的那一根（日線收盤時間 ≤ 這根 K 棒收盤時間）
function breakoutSignals(c, daily, bar) {
  const N = 55, V = 20, VK = 1.5, ms = FBAR_MS[bar], D = 864e5, out = [];
  const dc = daily.map(d => d.c), dma = sma(dc, 50);
  let k = -1;
  const hi = i => { let m = -Infinity; for (let j = i - N; j < i; j++) m = Math.max(m, c[j].h); return m; };
  const lo = i => { let m = Infinity; for (let j = i - N; j < i; j++) m = Math.min(m, c[j].l); return m; };
  for (let i = N + 1; i < c.length; i++) {
    const close = c[i].ts + ms;
    while (k + 1 < daily.length && daily[k + 1].ts + D <= close) k++;
    if (k < 0 || dma[k] == null || !(c[i].v > 0)) continue;
    let va = 0; for (let j = i - V; j < i; j++) va += c[j].v; va /= V;
    if (!(c[i].v > VK * va)) continue;
    const up = dc[k] > dma[k];
    if (up && c[i].c > hi(i) && c[i - 1].c <= hi(i - 1)) out.push({ i, long: true });
    else if (!up && c[i].c < lo(i) && c[i - 1].c >= lo(i - 1)) out.push({ i, long: false });
  }
  return out;
}
// 下一根 K 棒開盤市價進場 → 碰到止盈或止損結束；同一根兩邊都碰到看小週期 K 棒，讀不到算止損；持倉中的訊號略過
function trackBreakout(all, sigs, plan, price, fine) {
  const out = []; let freeFrom = -1, holding = false;
  for (const { i, long } of sigs) {
    const e = { ts: all[i].ts, golden: long, rule: long ? 1 : 2, value: all[i + 1]?.o ?? all[i].c };
    const pl = typeof plan === "function" ? plan(e) : plan, L = { ...planLevels(e, pl), plan: pl }, base = { e, b: "A", ...L, voidAt: null, need: [] };
    if (holding || i < freeFrom) { out.push({ ...base, entryAt: null, result: null, status: "skipped", pnl: null }); continue; }
    if (i + 1 >= all.length) { out.push({ ...base, entryAt: null, result: null, status: "wait", pnl: null }); continue; }
    let result = null, endI = null;
    for (let j = i + 1; j < all.length && !result; j++) {
      const c = all[j], hitSL = L.long ? c.l <= L.sl : c.h >= L.sl, hitTP = L.long ? c.h >= L.tp : c.l <= L.tp;
      if (hitSL && hitTP) {
        const f = fine ? fine(c.ts) : null;
        if (f === undefined && fine) base.need.push(c.ts);
        const r = f ? fineSim(f, L, true).result : null;
        result = r ? { ...r, ts: c.ts, fine: true } : { type: "sl", ts: c.ts, same: true };
      } else if (hitSL) result = { type: "sl", ts: c.ts };
      else if (hitTP) result = { type: "tp", ts: c.ts };
      if (result) endI = j;
    }
    const entryAt = { ts: all[i + 1].ts };
    if (result) { freeFrom = endI; out.push({ ...base, entryAt, result, status: result.type, pnl: null }); continue; }
    holding = true;
    const pnl = (L.long ? price - L.entry : L.entry - price) / L.entry * 100;
    out.push({ ...base, entryAt, result: null, status: pnl >= 0 ? "profit" : "loss", pnl });
  }
  return out;
}
const A_PLAN = { tp: 1.5, sl: 2, unit: "%" };   // 研究報告的策略 A：止盈 1.5%、止損 2%
// 日線（策略 A 的趨勢濾網）：只用已收盤的，30 分鐘內重複使用
const dailyMem = new Map();
async function getDaily(inst) {
  const m = dailyMem.get(inst); if (m && m.exp > Date.now()) return m.rows;
  const rows = (await getJSON(`${OKX}/market/candles?instId=${encodeURIComponent(inst)}&bar=1D&limit=120`)).reverse()
    .filter(r => r[8] === "1").map(r => ({ ts: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4] }));
  dailyMem.set(inst, { rows, exp: Date.now() + 18e5 }); return rows;
}
// 取值總覽用：最近的策略 A 訊號與追蹤結果，以及下一根要突破的價位
function computeA(res) {
  const all = res.candles, closed = all.filter(c => c.confirm), daily = res.daily;
  if (!daily?.length || closed.length < 80 || closed.some(c => c.v == null)) { res.A = null; return; }
  const sigs = breakoutSignals(closed, daily, res.bar);
  // 跟 MA 線一樣：進場（下一根開盤）之後止盈止損就固定，之後改設定不會改寫歷史、也不會因此跳假提醒
  const cur = { ...planFor(res.inst, res.bar, "A"), dec: tickMap?.m?.[res.inst] }, src = planSrc(res.inst, res.bar, "A"), kp = `${res.inst}|${res.bar}|A|`, snaps = lsJSON(SNAP_KEY, {});
  // 同一根 K 棒同時碰到止盈和止損：跟 MA 線一樣讀小週期 K 棒看先後（computeRounds／refineRounds 會補讀 r.need），讀到之前保守算止損、顯示「確認中」
  const fine = fineBarOf(res.bar) ? ts => fineGet(res.inst, res.bar, ts) : null;
  const rounds = trackBreakout(all, sigs, e => { const s = snapOf(snaps[kp + e.ts]); return s ? { ...cur, ...s } : cur; }, res.price, fine);
  let dirty = false;
  for (const r of rounds) if (r.status !== "wait" && r.status !== "skipped" && !r.need.length && !snaps[kp + r.e.ts]) { snaps[kp + r.e.ts] = [+cur.tp, +cur.sl, cur.unit, planU(cur), src]; dirty = true; }
  if (dirty) lsSet(SNAP_KEY, snaps);
  const n = closed.length, dma = sma(daily.map(d => d.c), 50), last = daily.length - 1;
  const up = dma[last] != null ? daily[last].c > dma[last] : null;
  let hh = -Infinity, ll = Infinity, va = 0;
  for (let j = n - 55; j < n; j++) { hh = Math.max(hh, closed[j].h); ll = Math.min(ll, closed[j].l); }
  for (let j = n - 20; j < n; j++) va += closed[j].v;
  res.A = { plan: planFor(res.inst, res.bar, "A"), rounds, round: rounds.filter(r => r.status !== "skipped").at(-1) || null, up, hh, ll, vol: 1.5 * va / 20, need: [...new Set(rounds.flatMap(r => r.need))] };
}

// ================= 網頁開著時的提醒：狀態變化時震動、通知 =================
const ALERT_WORD = { new: "出現新取值", wait: "出現新取值", profit: "已進場", loss: "已進場", tp: "已止盈 🎯", sl: "已止損 ⛔", void: "K 線越過 MA90，取值作廢", expired: "未進場，改追蹤新取值" };
// 記錄分週期（幣種|週期|線）。還在細算時先不判斷，免得先跳保守結果再改口。
// res.silent：只記錄不提醒（切換週期後的第一次結果）
// 提醒裡寫清楚是哪個幣、哪個週期（例：BTC 永續 1H MA15）
const instName = inst => `${inst.split("-")[0]} ${/-SWAP$/.test(inst) ? "永續" : "現貨"}`;
// res.only：只提醒這些線（背景檢查非畫面週期時＝有掛單標示的線）；其他線只記錄
// 切換週期後第一次結果（silent）不提醒，但你有掛單標示的線照常提醒（切走期間的變化要補提醒）
function checkAlerts(res) {
  checkAlertsA(res);
  if (res.pending || !res.pairs) return;
  const seen = lsJSON("planSeen", {}), msgs = [], silent0 = res.silent; let risky = 0;
  res.silent = false;
  for (const k of Object.keys(seen)) if (k.split("|").length < 3) delete seen[k];   // 舊格式（沒分週期）
  res.pairs.forEach(p => {
    const r = p.round; if (!r) return;
    const key = `${res.inst}|${res.bar}|${p.b}`, now = `${r.e.ts}:${r.status}`, prev = seen[key];
    seen[key] = now;
    const mine = getOrder(res.inst, p.b, res.bar), silent = silent0 && !mine;
    if (silent || !prev || prev === now || (res.only && !res.only.has(p.b))) return;
    const [pts, pst] = prev.split(":");
    const newRound = +pts !== r.e.ts;
    const entered = (r.status === "profit" || r.status === "loss") && (newRound || pst === "wait");
    // 成績單篩選：沒選到的線不提醒（你已標示掛單的那一單照常提醒）
    if (!gradeOk(scoreOf(res.inst, res.bar, p.b)?.g) && mine?.ts !== r.e.ts) return;
    if (newRound || entered || ((r.status === "tp" || r.status === "sl" || r.status === "void") && pst !== r.status)) {
      const word = newRound && r.status === "wait" ? ALERT_WORD.new : r.status === "void" && r.cancelSL ? "沒進場就到止損價，取值作廢" : ALERT_WORD[r.status];
      const rk = (newRound || entered) && r.e.risk?.high ? `　${riskText(r.e.risk)}，建議略過` : "";
      if (rk) risky++;
      // 系統這一輪作廢／被新取值取代（未進場），但你的單已成交、還在持倉：寫清楚網頁照常追蹤你的單
      const o = p.order, held = o?.R && (o.mf || o.fill) && !o.exit && !o.result;
      const mineHeld = held && r.status === "void" && o.ts === r.e.ts ? "（你的單已成交、仍在持倉，網頁照常追蹤）"
        : held && newRound && o.ts !== r.e.ts && o.R.status === "expired" ? "（你的上一單已成交、仍在持倉，網頁照常追蹤）" : "";
      msgs.push(`${instName(res.inst)} ${res.bar} MA${p.b} ${word}：取值 ${fmt(r.entry, pxd(res.inst, r.entry))}（${r.long ? "做多" : "做空"}）${rk}${mineHeld}`);
    }
  });
  lsSet("planSeen", seen);
  fwdLog(res);
  if (msgs.length) notify(msgs, { risk: risky === msgs.length });
}
// ---- 訊號前瞻紀錄：開始記錄之後才出現的每一筆取值（含高風險）自動記下，用真實的未來資料檢驗回測 ----
// 每筆：幣種、週期、線、取值時間、方向、取值／止盈／止損價、當時的警告、狀態（等待→進場→止盈／止損／作廢／未進場）。
// 只在網頁開著時更新，但每次會重算最近 300 根 K 棒，關掉一段時間再打開也補得回來。止盈止損改了的單不再更新（標「設定已改」）。
const FWD_KEY = "fwdLog", FWD_MAX = 6000, FWD_DONE = new Set(["tp", "sl", "void", "expired"]);
// 要記錄哪些週期（可以多個，取值總覽會在背景更新不是目前畫面的週期）；每個週期從加入那一刻開始記
const FWD_BAR_OK = ["30m", "1H", "2H", "4H", "6H", "12H", "1D"];
function fwdBars() {
  let b = lsJSON("fwdBars", null);
  if (!Array.isArray(b)) { b = [FWD_BAR_OK.includes(crossBar()) ? crossBar() : "2H"]; lsSet("fwdBars", b); }
  return b.filter(x => FWD_BAR_OK.includes(x));
}
function fwdStarts() {
  let s = lsJSON("fwdStarts", null), ch = false;
  if (!s || typeof s !== "object") {                                // 舊版只有一個開始時間：套用到已有紀錄的週期
    s = {}; ch = true; const old = lsJSON("fwdStart", 0);
    if (old) new Set([...lsJSON(FWD_KEY, []).map(x => x.bar), ...fwdBars()]).forEach(b => { s[b] = old; });
  }
  for (const b of fwdBars()) if (!s[b]) { s[b] = Date.now(); ch = true; }
  if (ch) lsSet("fwdStarts", s);
  return s;
}
const fwdStartTs = fwdStarts;
function fwdSetBars(list) {
  const s = fwdStarts();
  for (const b of Object.keys(s)) if (!list.includes(b)) delete s[b];   // 拿掉的週期：下次加回來重新開始算（中間沒記的不補）
  lsSet("fwdStarts", s); lsSet("fwdBars", list); fwdStarts();
}
// 合併兩份紀錄（匯入備份時用）：同一筆取進度比較後面的狀態；手動標記以目前手機的為主，沒有才用另一份的
const FWD_RANK = { wait: 0, open: 1, expired: 2, void: 2, tp: 2, sl: 2 };
function fwdMerge(cur, other) {
  const m = new Map(cur.map(x => [x.k, x]));
  for (const y of other || []) {
    const x = m.get(y.k); if (!x) { m.set(y.k, y); continue; }
    const z = (FWD_RANK[y.st] ?? 0) > (FWD_RANK[x.st] ?? 0) ? { ...x, ...y } : { ...y, ...x };
    z.m = x.m || y.m; if (x.chg || y.chg) z.chg = 1; if (x.ord || y.ord) z.ord = 1; z.seen = Math.min(x.seen || Infinity, y.seen || Infinity);
    m.set(y.k, z);
  }
  return [...m.values()].sort((a, b) => a.ts - b.ts).slice(-FWD_MAX);
}
const fwdStat = r => r.status === "profit" || r.status === "loss" ? "open" : r.status;
// 作廢的原因：sl＝沒碰到取值價就先到止損價；ma90＝兩條 K 線越過 MA90（舊紀錄沒有這欄＝不知道）
const fwdVr = r => r.cancelSL ? "sl" : "ma90";
const FWD_VR = { sl: "先到止損價", ma90: "越過 MA90" };
// 掛單標示寫進前瞻紀錄：標示的那一刻就記住（之後清除標示也不會不見）。since＝開始自動判斷的時間，之前的取值不自動標「沒下單」
const FWD_ORD = "fwdOrd";
function fwdOrd() {
  let O = lsJSON(FWD_ORD, null);
  if (!O || typeof O.k !== "object") {           // 第一次：現有的掛單標示補進來
    O = { since: Date.now(), k: {} };
    for (const [key, v] of Object.entries(lsJSON("orders", {}))) { const p = key.split("|"), o = asOrder(v); if (p.length === 3 && o?.ts) O.k[`${key}|${o.ts}`] = 1; }
    lsSet(FWD_ORD, O);
  }
  return O;
}
// 「我已成交」：前瞻紀錄的實際成交自動記成「有成交」（之後建立的紀錄也一樣）
// mAuto＝這個「有成交」是按「我已成交」自動記的（取消已成交時才拿得掉；你自己點的不動）
// mkt＝市價直接成交（按下時現價已在取值價錯的那一邊）：記 mk="market"，不算進「碰到沒成交」比例
function fwdMarkFill(inst, bar, b, ts, mkt) {
  const O = fwdOrd(), k = `${inst}|${bar}|${b}|${ts}`; O.k[k] = 2;
  O.mk = O.mk || {}; if (mkt) O.mk[k] = 1; else delete O.mk[k];
  lsSet(FWD_ORD, O);
  const log = lsJSON(FWD_KEY, []), x = log.find(y => y.k === k);
  if (x) { x.ord = 1; if (!x.m) { x.m = "fill"; x.mAuto = 1; } if (x.mAuto) { if (mkt) x.mk = "market"; else delete x.mk; } lsSet(FWD_KEY, log); }
}
// 取消已成交（或還沒結束就清除標示）：回到「有掛單」，自動記的「有成交」拿掉
function fwdUnfill(inst, bar, b, ts) {
  const O = fwdOrd(), k = `${inst}|${bar}|${b}|${ts}`;
  if (O.k[k] === 2) O.k[k] = 1; if (O.mk) delete O.mk[k]; lsSet(FWD_ORD, O);
  const log = lsJSON(FWD_KEY, []), x = log.find(y => y.k === k);
  if (x?.mAuto) { delete x.m; delete x.mAuto; delete x.mk; lsSet(FWD_KEY, log); }
}
function fwdMarkOrd(inst, bar, b, ts) {
  const O = fwdOrd(), k = `${inst}|${bar}|${b}|${ts}`; O.k[k] = 1; lsSet(FWD_ORD, O);
  const log = lsJSON(FWD_KEY, []), x = log.find(y => y.k === k); if (x && !x.ord) { x.ord = 1; lsSet(FWD_KEY, log); }
}
// 實際成交標記：你點的優先；有掛單標示但還沒點＝待確認（""）；進場了卻沒有掛單標示＝自動「沒下單」
const fwdMk = (x, O) => x.m || (x.at != null && !x.ord && !O.k[x.k] && x.ts >= O.since ? "none" : "");
const fwdAuto = (x, O) => !x.m && fwdMk(x, O) === "none";

function fwdLog(res) {
  if (res.pending || !res.pairs || !fwdBars().includes(res.bar)) return;
  const start = fwdStarts()[res.bar], ms = FBAR_MS[res.bar] || 0, log = lsJSON(FWD_KEY, []), idx = new Map(log.map((x, i) => [x.k, i]));
  let ch = false; const ord = fwdOrd();
  for (const p of res.pairs) for (const r of p.rounds || []) {
    if (r.status === "skipped" || r.e.ts + ms < start) continue;      // 開始記錄前就收盤的取值不算（那是過去的資料）
    const k = `${res.inst}|${res.bar}|${p.b}|${r.e.ts}`, i = idx.get(k), st = fwdStat(r), at = r.entryAt?.ts ?? null, rt = r.result?.ts ?? r.voidAt ?? null;
    if (i == null) {
      const rk = r.e.risk;
      log.push({ k, inst: res.inst, bar: res.bar, b: p.b, ts: r.e.ts, long: r.long ? 1 : 0, en: r.entry, tp: r.tp, sl: r.sl, seen: Date.now(),
        high: rk?.high ? 1 : 0, risk: rk ? [...rk.tags, ...(rk.against ? ["日線逆向"] : [])] : [], st, at, rt, ...(ord.k[k] ? { ord: 1 } : {}), ...(ord.k[k] === 2 ? { m: "fill", mAuto: 1, ...(ord.mk?.[k] ? { mk: "market" } : {}) } : {}), ...(st === "void" ? { vr: fwdVr(r) } : {}) });
      idx.set(k, log.length - 1); ch = true; continue;
    }
    const x = log[i];
    if (!x.ord && ord.k[k]) { x.ord = 1; ch = true; }
    if (ord.k[k] === 2 && !x.m) { x.m = "fill"; x.mAuto = 1; if (ord.mk?.[k]) x.mk = "market"; ch = true; }   // 使用者按了「我已成交」＝實際成交
    if (FWD_DONE.has(x.st) || x.chg) continue;
    if (x.en !== r.entry || x.tp !== r.tp || x.sl !== r.sl) { x.chg = 1; ch = true; continue; }
    if (x.st !== st || x.at !== at || x.rt !== rt) { Object.assign(x, { st, at, rt }); ch = true; }
    if (st === "void" && x.vr !== fwdVr(r)) { x.vr = fwdVr(r); ch = true; }
  }
  if (!ch) return;
  log.sort((a, b) => a.ts - b.ts);
  while (log.length > FWD_MAX) log.shift();
  lsSet(FWD_KEY, log);
}

// ---- 策略成績單：這個幣、這條線、這組止盈止損，過去有沒有優勢（資料在檔案最後的 SCORE，研究程式產生，每 3 個月更新） ----
// 判定規則固定（知識庫 R-012～R-014）：⚪ 少於 100 單；🔴 每單 ≤ 0；🟢 每單 ≥ +0.10%、t ≥ 2、至少 3/4 的年份賺、近 6 個月沒有轉虧；其餘 🟡
const GRADE = { g: { ic: "🟢", name: "有優勢", say: "每單明顯為正、各年大多賺、近期沒有轉虧" },
  y: { ic: "🟡", name: "微弱", say: "每單是正的，但統計上不夠明顯，或某些年份虧" },
  r: { ic: "🔴", name: "沒有優勢", say: "扣掉成本後每單是虧的" },
  n: { ic: "⚪", name: "資料不足", say: "單數少於 100，還不能判斷（不代表沒有優勢）" } };
function scoreGrade(r) {
  const [n, m, t, , , ys, , , , l6m] = r, pos = ys.filter(v => v > 0).length;
  return n < 100 ? "n" : m <= 0 ? "r" : m >= 0.10 && t >= 2 && pos >= Math.ceil(ys.length * 0.75) && l6m >= 0 ? "g" : "y";
}
// 回傳 null＝這個幣／週期／線沒有成績單；none＝有資料，但這組止盈止損沒算過
function scoreOf(inst, bar, b, plan) {
  if (b === "A") return null;
  const S = scoreSrc(inst, bar, b); if (!S) return null;
  const p = plan || planFor(inst, bar, b), k = `${+p.tp}/${+p.sl}`;
  const r = (p.unit || "%") === "%" ? S.c[k] : null;
  if (!r) return { S, k, none: true };
  const [n, m, t, w, y0, ys, mx, dd, l6n, l6m] = r;
  return { S, k, n, m, t, w, y0, ys, mx, dd, l6n, l6m, g: scoreGrade(r) };
}
// 一組止盈止損的成績（跟研究程式 gen_score.py 同一套算法）：trades＝[{ ts: 取值時間, end: 結束時間, win }]，依結束時間排序
const SC_COST = { tp: 0.04, sl: 0.10 };   // 止盈：進場 0.02＋止盈 0.02；止損：進場 0.02＋止損 0.05＋滑價 0.03
const twYear = ts => new Date(ts + 8 * 3600e3).getUTCFullYear();
function scoreStats(trades, tp, sl, now) {
  const x = trades.map(t => t.win ? tp - SC_COST.tp : -sl - SC_COST.sl), n = x.length; if (!n) return null;
  const m = x.reduce((a, b) => a + b, 0) / n, sd = n > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)) : 0;
  const ys = new Map(); trades.forEach((t, i) => { const y = twYear(t.ts); ys.has(y) || ys.set(y, []); ys.get(y).push(x[i]); });
  const yy = [...ys.keys()].sort((a, b) => a - b);
  let run = 0, mx = 0, eq = 0, pk = 0, dd = 0;
  trades.forEach((t, i) => { run = t.win ? 0 : run + 1; mx = Math.max(mx, run); eq += x[i]; pk = Math.max(pk, eq); dd = Math.max(dd, pk - eq); });
  const l6 = x.filter((v, i) => trades[i].end > now - 182 * 864e5), r2 = v => Math.round(v * 100) / 100;
  return [n, Math.round(m * 1000) / 1000, sd ? Math.round(m / sd * Math.sqrt(n) * 10) / 10 : 0, r2(trades.filter(t => t.win).length / n), yy[0],
    yy.map(y => r2(ys.get(y).reduce((a, b) => a + b, 0) / ys.get(y).length)), mx, Math.round(dd * 10) / 10, l6.length, l6.length ? r2(l6.reduce((a, b) => a + b, 0) / l6.length) : 0];
}
// 成績單來源：內建（研究程式、精確模式）或這支手機自己分析的（回測頁「🔍 分析這個幣」）
// 兩個都有時：手機用精確模式、而且比內建新才換成手機的；快速模式偏保守（XRP 每單 +0.24% vs 精確 +0.42%），不蓋過內建
const SC_LOCAL = "scoreLocal";
const SCORE_K1 = "2026-12-20";   // 這天起健康檢查的高風險訊號照系統追蹤（佔住這條線、不算成績）；之前產生的內建成績單是把它們直接拿掉
// 規則版本：2＝加了「沒碰到取值價就先到止損價＝作廢」；手機上舊版本算的結果不蓋過內建（沒有內建時照用，詳細頁會提醒重新檢查）
const SC_RV = 2;
const scoreLocalOld = (inst, bar, b) => { const L = lsJSON(SC_LOCAL, {})[`${inst}|${bar}|${b}`]; return !!L && !((L.rv || 0) >= SC_RV); };
function scoreSrc(inst, bar, b) {
  const L = lsJSON(SC_LOCAL, {})[`${inst}|${bar}|${b}`], B = typeof SCORE === "undefined" ? null : SCORE.data[`${inst}|${bar}|${b}`];
  if (L && (!B || (L.mode === "fine" && (L.rv || 0) >= SC_RV && L.updated >= SCORE.updated))) return { ...L, local: true };
  return B ? { ...B, updated: SCORE.updated, since: SCORE.since, mode: "fine" } : null;
}
const gradeOk = g => { const f = lsJSON("alertGrade", "all"); return !g || f === "all" || g === "g" || (f === "gy" && g === "y"); };
const SC = (() => {
  let sheet = null;
  const sg = v => (v > 0 ? "+" : "") + v.toFixed(2) + "%", cl = v => v > 0 ? "up" : v < 0 ? "down" : "";
  const name = inst => inst.replace("-USDT-SWAP", "").replace("-USDT", "（現貨）");
  const be = (tp, sl) => (sl + 0.02 + 0.05 + 0.03) / (tp + sl - 0.02 + 0.05 + 0.03);
  // 前瞻紀錄的平均：跟上面的成績同樣條件——不算高風險訊號、只算這組止盈止損（plan）的單；other＝因此沒算進來的已結束單數
  function fwd(inst, bar, b, plan) {
    const all = lsJSON(FWD_KEY, []).filter(x => x.inst === inst && x.bar === bar && x.b === b && !x.chg && (x.st === "tp" || x.st === "sl"));
    const pctU = (plan.unit || "%") === "%";
    const same = x => { const tick = 10 ** -pxd(x.inst, x.en), tol = 1.5 * (pctU ? tick / x.en * 100 : tick) + 1e-9, d = v => pctU ? Math.abs(v - x.en) / x.en * 100 : Math.abs(v - x.en);
      return Math.abs(d(x.tp) - +plan.tp) <= tol && Math.abs(d(x.sl) - +plan.sl) <= tol; };   // 止盈止損價有捨去到最小價格單位，容許 1.5 格的差
    const xs = all.filter(x => !x.high && same(x));
    const v = xs.map(x => x.st === "tp" ? Math.abs(x.tp - x.en) / x.en * 100 - SC_COST.tp : -Math.abs(x.sl - x.en) / x.en * 100 - SC_COST.sl);
    // 市價直接成交、之後先到止損價而作廢的單：系統記作廢（不算進平均），但你實際是虧了一次止損，另外寫出筆數
    const mkv = lsJSON(FWD_KEY, []).filter(x => x.inst === inst && x.bar === bar && x.b === b && x.mk === "market" && x.st === "void" && x.vr === "sl").length;
    return { n: v.length, m: v.length ? v.reduce((a, c) => a + c, 0) / v.length : 0, high: all.filter(x => x.high).length, other: all.filter(x => !x.high && !same(x)).length, mkv };
  }
  function block(R, title) {
    const [tp, sl] = R.k.split("/").map(Number);
    return `<table class="fwd-t sc-t"><tr><th colspan="2">${title}</th></tr>
      <tr><td>單數</td><td class="num">${R.n}</td></tr>
      <tr><td>每單（扣成本）</td><td class="num ${cl(R.m)}"><b>${sg(R.m)}</b></td></tr>
      <tr><td>t 值（≥ 2 才算明顯）</td><td class="num">${R.t.toFixed(1)}</td></tr>
      <tr><td>止盈比例／打平要</td><td class="num">${(R.w * 100).toFixed(0)}%／${(be(tp, sl) * 100).toFixed(0)}%</td></tr>
      <tr><td>逐年</td><td class="num">${R.ys.map((v, i) => `<span class="${cl(v)}">${String(R.y0 + i).slice(2)}年 ${sg(v)}</span>`).join("<br>")}</td></tr>
      <tr><td>近 6 個月</td><td class="num ${cl(R.l6m)}">${R.l6n ? `${sg(R.l6m)}（${R.l6n} 單）` : "—"}</td></tr>
      <tr><td>最多連虧</td><td class="num">${R.mx} 單</td></tr>
      <tr><td>最大回撤（每單 % 加總）</td><td class="num">${R.dd.toFixed(1)} 個百分點</td></tr></table>`;
  }
  function detail(inst, bar, b) {
    const R = scoreOf(inst, bar, b), head = `${name(inst)} ${bar} MA${b}`;
    const goA = `<a class="pp-btn primary sc-go" href="backtest.html?analyze=${encodeURIComponent(inst)}&bar=${encodeURIComponent(bar)}">🔍 到回測頁分析這個幣（${bar}）</a>`;
    if (!R) return `<h2>${esc(head)}</h2><div class="pp-note">這個幣種或週期還沒有成績單（內建的只有 2 小時週期、預設清單 8 個合約）。可以在手機上自己分析：用跟內建一樣的方法與判定規則，精確模式第一次約 2～3 分鐘（之後重跑只要幾秒）。</div>${goA}`;
    const p = planFor(inst, bar, b), srcName = { d: "預設", c: "自訂", r: "推薦" }[planSrc(inst, bar, b)], D = scoreOf(inst, bar, b, PLAN_DEFAULT);
    const core = ["1", "1.5", "2", "2.5", "3"].flatMap(tp => ["1", "1.5", "1.8", "2", "2.5"].map(sl => R.S.c[`${tp}/${sl}`])).filter(Boolean);
    const pos = core.filter(r => r[1] > 0).length;
    const main = R.none ? D : R, G = GRADE[main.g], [ftp, fsl] = main.k.split("/").map(Number), F = fwd(inst, bar, b, { tp: ftp, sl: fsl, unit: "%" });
    return `<h2>${esc(head)}</h2>
      ${scoreLocalOld(inst, bar, b) ? `<div class="pp-note err">⚠ 這支手機的結果是舊規則算的，規則已改，請重新健康檢查。${R.S.local ? "" : "（目前先顯示內建成績單）"}</div>` : ""}
      <div class="sc-big g-${main.g}">${G.ic} ${G.name}<small>${G.say}</small></div>
      ${R.none ? `<div class="pp-note">你目前的止盈止損 ＋${p.tp}${p.unit === "%" ? "%" : ""}／－${p.sl}${p.unit === "%" ? "%" : ""} 沒有預先算好的成績（只算了常見的組合），以下是預設 ＋${PLAN_DEFAULT.tp}%／－${PLAN_DEFAULT.sl}% 的成績；要看你這組請到回測頁自己跑。</div>`
        : `<div class="pp-note">依你目前的止盈止損 <b>＋${p.tp}%／－${p.sl}%</b>（${srcName}）。</div>`}
      ${block(main, R.none ? `預設 ＋${PLAN_DEFAULT.tp}%／－${PLAN_DEFAULT.sl}%` : `＋${p.tp}%／－${p.sl}%`)}
      ${!R.none && R.k !== D.k ? `<div class="pp-note">對照預設 ＋${PLAN_DEFAULT.tp}%／－${PLAN_DEFAULT.sl}%：${GRADE[D.g].ic} 每單 <b class="${cl(D.m)}">${sg(D.m)}</b>（${D.n} 單、t ${D.t.toFixed(1)}）。</div>` : ""}
      <div class="pp-note">換其他止盈止損看看：常見的 ${core.length} 組裡有 <b>${pos}</b> 組是賺的${core.length ? (pos >= core.length * 0.8 ? "——大部分組合都賺，代表這條線本身有優勢，不是剛好挑到一組好數字。" : pos <= core.length * 0.4 ? "——大部分組合都虧，換數字救不太回來。" : "——好壞參半。") : ""}</div>
      <div class="pp-note">📒 前瞻紀錄（開始記錄後系統的前瞻結果，跟上面同樣不算高風險、只算 ＋${ftp}%／－${fsl}% 這組）：${F.n ? `<b class="${cl(F.m)}">${sg(F.m)}</b>／單（${F.n} 單${F.n < 30 ? "，還太少，先別下結論" : ""}）` : "還沒有符合的已結束單。"}${F.high || F.other || F.mkv ? `<br><small>沒算進來：${[F.high && `高風險 ${F.high} 單`, F.other && `其他止盈止損 ${F.other} 單`, F.mkv && `市價直接成交後先到止損價作廢 ${F.mkv} 單（系統記作廢，你實際已虧止損）`].filter(Boolean).join("、")}（在「📒 前瞻紀錄」面板看得到）。</small>` : ""}<br><small>前瞻紀錄跟取值總覽一樣，價格碰到取值價就算成交；上面的成績要穿過取值價 0.05% 才算，比較保守，兩者會有一點差。</small></div>
      <details class="dhelp"><summary>ⓘ 這些數字怎麼來的？</summary><div class="pp-note">
        ${R.S.local ? `這支手機在 ${R.S.updated} 自己分析的（${R.S.mode === "fine" ? "精確" : "快速"}模式${R.S.mode === "fine" ? "" : "：交叉當根不算進場、同一根 K 棒分不出先後一律算止損，<b>數字明顯偏保守、燈號可能低一級</b>，要定案請用精確模式重新分析"}）。` : `內建資料（研究程式、精確模式）。${!SCORE.k1 && R.S.updated < SCORE_K1 ? "這份是舊算法：高風險訊號直接拿掉、不佔住這條線；現在回測頁的健康檢查改成跟取值總覽一樣照常追蹤（佔住這條線、只是不算成績），在手機上重新檢查的數字會有些不同。" : ""}`}
        ${R.S.from} 起（${R.S.since} 年以前的不算）到 ${R.S.updated} 的 ${bar} K 棒，用跟回測頁健康檢查一樣的規則：略過高風險訊號（照取值總覽一樣追蹤，只是不算成績）、價格要穿過取值價 0.05% 才算成交（取值總覽碰到就算，這裡比較保守）；每單扣手續費（進場 0.02%、止盈 0.02%、止損 0.05%）與止損滑價 0.03%。<br>
        判定：⚪ 少於 100 單；🔴 每單 ≤ 0；🟢 每單 ≥ +0.10%、t ≥ 2、至少 3/4 的年份賺、近 6 個月沒有轉虧；其餘 🟡。規則固定，不會為了某個幣調整。<br>
        預設 2.5%／2.4% 是用這批資料替全部幣統一選的，數字可能略為樂觀；真正的檢驗看前瞻紀錄。<b>過去的表現不代表未來。</b>每 3 個月更新一次（資料更新：${R.S.updated}）。</div></details>${goA.replace("分析這個幣", "重新分析這個幣")}`;
  }
  function overview(bar, ids) {
    const f = lsJSON("alertGrade", "all");
    const rows = ids.flatMap(id => PLAN_LINES.map(b => ({ id, b, R: scoreOf(id, bar, b) })));
    return `<h2>📋 策略成績單 <small>${bar}</small></h2>
      <div class="pp-note">每個幣、每條線，依你目前的止盈止損，過去有沒有優勢。點一列看詳細。內建資料更新：${typeof SCORE === "undefined" ? "—" : SCORE.updated}；「沒有成績單」的可以點進去，到回測頁用手機分析。</div>
      <div class="sc-list">${rows.map(({ id, b, R }) => { const G = R && !R.none ? GRADE[R.g] : null;
        return `<button class="sc-row" data-scd="${esc(id)}" data-b="${b}"><span>${esc(name(id))} MA${b}${R?.S.local ? " <small>手機自算</small>" : ""}</span><span>${G ? `${G.ic} ${G.name}` : R ? "— 這組沒算過" : "— 沒有成績單"}</span><span class="num ${R && !R.none ? cl(R.m) : ""}">${R && !R.none ? sg(R.m) : ""}</span></button>`; }).join("")}</div>
      <h3>新取值的提醒要發給哪些？</h3>
      <div class="pp-seg">${[["all", "全部"], ["gy", "🟢＋🟡"], ["g", "只有 🟢"]].map(([k, t]) => `<button data-agf="${k}" aria-pressed="${f === k}">${t}</button>`).join("")}</div>
      <div class="pp-note">沒選到的線照樣顯示取值，只是不跳提醒、不響。沒有成績單的線一律照常提醒；你已標示掛單的那一單照常提醒。</div>`;
  }
  let view = null;
  function show() { sheet.querySelector("#scBody").innerHTML = view.d ? detail(view.inst, view.bar, view.b) : overview(view.bar, view.ids); }
  function open(v) {
    if (!sheet) {
      sheet = document.createElement("div"); sheet.className = "pp-mask"; sheet.hidden = true;
      sheet.innerHTML = `<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="策略成績單"><div class="pp-head"><button class="pp-btn" data-sca="back" hidden>‹ 全部</button><span></span><button class="pp-btn primary" data-sca="close">完成</button></div><div id="scBody" class="fwd-body"></div></div>`;
      document.body.appendChild(sheet);
      sheet.addEventListener("click", e => {
        if (e.target === sheet || e.target.closest('[data-sca="close"]')) { sheet.hidden = true; document.documentElement.classList.remove("pp-lock"); return; }
        if (e.target.closest('[data-sca="back"]')) { view = { ...view, d: false }; sheet.querySelector('[data-sca="back"]').hidden = true; return show(); }
        const r = e.target.closest("[data-scd]"); if (r) { view = { ...view, d: true, inst: r.dataset.scd, b: +r.dataset.b }; sheet.querySelector('[data-sca="back"]').hidden = false; return show(); }
        const f = e.target.closest("[data-agf]"); if (f) { lsSet("alertGrade", f.dataset.agf); show(); window.dispatchEvent(new Event("gradechange")); }
      });
    }
    view = v; sheet.querySelector('[data-sca="back"]').hidden = !(v.d && v.ids);
    sheet.hidden = false; document.documentElement.classList.add("pp-lock"); show();
  }
  return { open };
})();
// 前瞻紀錄面板：統計、最近紀錄、手動標記實際有沒有成交、匯出 CSV
const FWD = (() => {
  const COST = { in: 0.02, tp: 0.02, sl: 0.05, slip: 0.03 };   // 跟回測預設一樣
  const ST = { wait: "等待進場", open: "持倉中", tp: "止盈", sl: "止損", void: "作廢", expired: "未進場" };
  const MK = [["fill", "有成交"], ["miss", "碰到沒成交"], ["none", "沒下單"]];
  let sheet = null, filter = "all", fbar = "all";
  const pct = (a, b) => Math.abs(a - b) / b * 100;
  const net = x => x.st === "tp" ? pct(x.tp, x.en) - COST.in - COST.tp : -pct(x.sl, x.en) - COST.in - COST.sl - COST.slip;
  const sgn = v => (v > 0 ? "+" : "") + v.toFixed(2) + "%";
  const cls = v => v > 0 ? "up" : v < 0 ? "down" : "";
  function stat(xs) {
    const d = xs.filter(x => x.st === "tp" || x.st === "sl"), n = d.length, w = d.filter(x => x.st === "tp").length;
    const v = d.map(net), m = n ? v.reduce((a, b) => a + b, 0) / n : 0;
    const be = n ? d.reduce((a, x) => a + (pct(x.sl, x.en) + COST.in + COST.sl + COST.slip) / (pct(x.tp, x.en) + pct(x.sl, x.en) - COST.tp + COST.sl + COST.slip), 0) / n : 0;
    return { n, w, m, be, sum: v.reduce((a, b) => a + b, 0) };
  }
  const row = (name, s) => `<tr><td>${name}</td><td class="num">${s.n}</td><td class="num">${s.n ? (s.w / s.n * 100).toFixed(0) + "%" : "—"}</td><td class="num">${s.n ? (s.be * 100).toFixed(0) + "%" : "—"}</td><td class="num ${cls(s.m)}">${s.n ? sgn(s.m) : "—"}</td></tr>`;
  function render() {
    if (!sheet || sheet.hidden) return;
    const bars = fwdBars(), starts = fwdStarts(), inLog = [...new Set(lsJSON(FWD_KEY, []).map(x => x.bar))];
    if (fbar !== "all" && !inLog.includes(fbar)) fbar = "all";
    const all = lsJSON(FWD_KEY, []).filter(x => fbar === "all" || x.bar === fbar), log = all.filter(x => !x.chg);
    const start = Math.min(...(fbar === "all" ? Object.values(starts) : [starts[fbar] || Infinity]), ...log.map(x => x.ts));
    const sc = [sheet.querySelector(".pp-sheet"), sheet.querySelector("#fwdBody")], keep = sc.map(el => el.scrollTop);
    requestAnimationFrame(() => sc.forEach((el, i) => { el.scrollTop = keep[i]; }));
    const body = sheet.querySelector("#fwdBody"), days = isFinite(start) ? Math.max(0, (Date.now() - start) / 864e5) : 0;
    const groups = new Map(); for (const x of log) { const g = `${x.inst.replace("-USDT-SWAP", "").replace("-USDT", "（現貨）")} ${x.bar} MA${x.b}`; groups.has(g) || groups.set(g, []); groups.get(g).push(x); }
    const cnt = k => log.filter(x => x.st === k).length;
    const O = fwdOrd(), ent = log.filter(x => x.at != null), mk = k => ent.filter(x => fwdMk(x, O) === k).length, mkt = ent.filter(x => fwdMk(x, O) === "fill" && x.mk === "market").length, mf = mk("fill") - mkt, mm = mk("miss"), mn = mk("none");
    const todo = ent.filter(x => !fwdMk(x, O));
    const shown = (filter === "high" ? log.filter(x => x.high) : filter === "mark" ? todo : log).slice(-40).reverse();
    body.innerHTML = `
      <h3>要記錄的週期</h3>
      <div class="pp-seg fwd-bars">${FWD_BAR_OK.map(b => `<button data-fwdb="${b}" aria-pressed="${bars.includes(b)}">${b}</button>`).join("")}</div>
      <div class="pp-note">可以選多個。取值總覽開著時，畫面上看的週期即時記錄，其他選了的週期每 5 分鐘在背景更新一次（不跳提醒）；切換畫面週期不影響記錄。每個週期從選取那一刻開始記：${bars.map(b => `${b} ${starts[b] ? tw(starts[b]) : ""} 起`).join("、") || "（沒有選）"}。選越多，背景要讀的資料越多。</div>
      ${inLog.length > 1 ? `<h3>統計範圍</h3><div class="pp-seg">${["all", ...FWD_BAR_OK.filter(b => inLog.includes(b))].map(b => `<button data-fwdsb="${b}" aria-pressed="${fbar === b}">${b === "all" ? "全部週期" : b}</button>`).join("")}</div>` : ""}
      <div class="pp-note">${fbar === "all" ? "" : `${fbar}：`}從 <b>${isFinite(start) ? tw(start) : "—"}</b> 開始記錄（${days.toFixed(1)} 天），共 ${log.length} 筆取值：止盈 ${cnt("tp")}、止損 ${cnt("sl")}、持倉中 ${cnt("open")}、等待 ${cnt("wait")}、作廢 ${cnt("void")}、未進場 ${cnt("expired")}${all.length - log.length ? `；另有 ${all.length - log.length} 筆止盈止損中途改過、不列入統計` : ""}。</div>
      <div class="pp-note">只記開始之後才出現的取值，是真正的「未來資料」。每單已扣手續費 0.02%／0.02%／0.05% 與止損滑價 0.03%（跟回測預設一樣）。至少要累積約 100 單已結束的單，數字才有參考價值${log.length ? "" : "；網頁開著時會自動記錄"}。</div>
      <h3>統計（已結束的單）</h3>
      <table class="fwd-t"><tr><th></th><th>單數</th><th>賺</th><th>打平要</th><th>每單</th></tr>
        ${row("全部", stat(log))}${row("一般訊號", stat(log.filter(x => !x.high)))}${row("⚠ 高風險", stat(log.filter(x => x.high)))}
        ${[...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([g, xs]) => row(esc(g), stat(xs))).join("")}</table>
      <div class="pp-note">${(() => {   // 比對基準直接從內建成績單算（成績單更新時跟著變，不會過時）
        const k = `${PLAN_DEFAULT.tp}/${PLAN_DEFAULT.sl}`, rs = typeof SCORE === "undefined" ? [] : Object.entries(SCORE.data).filter(([, v]) => v.c[k]).map(([id, v]) => [id.split("|")[0], v.c[k]]);
        const n = rs.reduce((a, [, r]) => a + r[0], 0); if (!n) return "";
        const m = rs.reduce((a, [, r]) => a + r[0] * r[1], 0) / n, coins = new Set(rs.map(([id]) => id)).size;
        return `回測基準（內建成績單：${coins} 個合約、${SCORE.since} 年起到 ${SCORE.updated}，預設 ＋${PLAN_DEFAULT.tp}%／－${PLAN_DEFAULT.sl}%、滑價 0.03%＋穿價 0.05%）：略過高風險後共 ${n} 單，平均每單約 ${m >= 0 ? "+" : ""}${m.toFixed(2)}%。`; })()}高風險訊號照做的話明顯較差，這裡的「高風險」那一列就是用來檢驗這件事。</div>
      <h3>實際成交</h3>
      <div class="pp-note">回測假設價格碰到取值價就成交（再加穿價 0.05%）。實際掛單要排隊，有沒有成交只有你在交易所看得到，所以要靠你確認：
        <br>・沒有「📌 我已掛這一單」標示的單：自動記為<b>沒下單</b>（不算進成交比例）。
        <br>・在取值總覽按過「✅ 我已成交」的單：自動記成<b>有成交</b>（按「取消已成交」會拿掉）。按的時候現價已在取值價錯的那一邊（一般限價單直接用市價成交）的，記成<b>市價直接成交</b>，不算進「碰到沒成交」的比例。
        <br>・其他有標示、價格也碰到的單：列在「待確認」，請點<b>有成交</b>或<b>碰到沒成交</b>。網頁不會自動當成有成交，否則就驗證不了穿價的假設。
        <br>${mf + mm ? `目前 <b>${mm}</b>／${mf + mm} 單碰到沒成交（${(mm / (mf + mm) * 100).toFixed(0)}%）` : "還沒有確認的單"}${mkt ? `；市價直接成交 ${mkt} 單（不算進比例）` : ""}${mn ? `；沒下單 ${mn} 單` : ""}${todo.length ? `；<b>待確認 ${todo.length} 單</b>` : ""}。</div>
      <div class="pp-seg">${[["all", "全部"], ["high", "⚠ 高風險"], ["mark", `待確認${todo.length ? ` ${todo.length}` : ""}`]].map(([k, t]) => `<button data-fwdf="${k}" aria-pressed="${filter === k}">${t}</button>`).join("")}</div>
      <div class="fwd-list">${shown.length ? shown.map(x => {
        const d = pxd(x.inst, x.en), nm = `${x.inst.replace("-USDT-SWAP", "").replace("-USDT", "（現貨）")} ${x.bar} MA${x.b}`;
        const res = x.st === "tp" || x.st === "sl" ? ` <b class="${cls(net(x))}">${sgn(net(x))}</b>` : "";
        return `<div class="fwd-i"><div><b>${esc(nm)}</b> <span class="${x.long ? "up" : "down"}">${x.long ? "做多" : "做空"}</span> ${fmt(x.en, d)}
          <small>${tw(x.ts)}</small></div>
          <div>${ST[x.st] || x.st}${x.st === "void" && FWD_VR[x.vr] ? `（${FWD_VR[x.vr]}）` : ""}${res}${x.high ? ` <span class="risk">⚠ ${esc(x.risk.join("、"))}</span>` : ""}</div>
          ${x.at != null ? `${fwdAuto(x, O) ? `<div class="pp-note">自動：這一單沒有掛單標示 → 沒下單（有下單的話請點「有成交」或「碰到沒成交」）</div>`
            : x.m === "fill" && x.mk === "market" ? `<div class="pp-note">市價直接成交：你按「✅ 我已成交」時現價已在取值價錯的那一邊，不算進「碰到沒成交」比例</div>`
            : x.m ? "" : x.ord || O.k[x.k] ? `<div class="pp-note">📌 你有標示掛單，網頁推算價格已碰到取值價，請確認：</div>`
            : `<div class="pp-note">這一單在開始自動判斷之前，請自己標記：</div>`}
            <div class="pp-seg fwd-m">${MK.map(([k, t]) => `<button data-fwdm="${esc(x.k)}" data-v="${k}" aria-pressed="${fwdMk(x, O) === k}">${t}</button>`).join("")}</div>` : ""}</div>`;
      }).join("") : `<div class="pp-note">（沒有紀錄）</div>`}</div>
      <button class="pp-btn primary" data-fwd="csv">⬇ 匯出 CSV（全部 ${all.length} 筆）</button>`;
  }
  function csv() {
    const all = lsJSON(FWD_KEY, []), O = fwdOrd(), t = v => v == null ? "" : new Date(v).toISOString();
    const head = ["inst", "bar", "line", "signal_utc", "side", "entry", "tp", "sl", "high_risk", "risk", "status", "void_reason", "entered_utc", "end_utc", "net_pct", "manual", "order_marked", "plan_changed", "first_seen_utc"];
    const rows = all.map(x => [x.inst, x.bar, x.b, t(x.ts), x.long ? "long" : "short", x.en, x.tp, x.sl, x.high, x.risk.join("/"), x.st, x.st === "void" ? x.vr || "" : "", t(x.at), t(x.rt),
      x.st === "tp" || x.st === "sl" ? net(x).toFixed(4) : "", x.m ? x.m + (x.mk === "market" ? "(market)" : "") : fwdAuto(x, O) ? "none(auto)" : "", x.ord ? 1 : "", x.chg ? 1 : "", t(x.seen)]);
    const blob = new Blob(["\ufeff" + [head, ...rows].map(r => r.join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"), d = new Date();
    a.href = URL.createObjectURL(blob); a.download = `forward-log-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.csv`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function open() {
    fwdStartTs();
    if (!sheet) {
      sheet = document.createElement("div"); sheet.className = "pp-mask"; sheet.hidden = true;
      sheet.innerHTML = `<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="訊號前瞻紀錄">
        <div class="pp-head"><h2>📒 訊號前瞻紀錄</h2><button class="pp-btn primary" data-fwd="close">完成</button></div><div id="fwdBody" class="fwd-body"></div></div>`;
      document.body.appendChild(sheet);
      sheet.addEventListener("click", e => {
        if (e.target === sheet || e.target.closest('[data-fwd="close"]')) { sheet.hidden = true; document.documentElement.classList.remove("pp-lock"); return; }
        if (e.target.closest('[data-fwd="csv"]')) return csv();
        const f = e.target.closest("[data-fwdf]"); if (f) { filter = f.dataset.fwdf; return render(); }
        const sb = e.target.closest("[data-fwdsb]"); if (sb) { fbar = sb.dataset.fwdsb; return render(); }
        const fb = e.target.closest("[data-fwdb]");
        if (fb) { const b = fb.dataset.fwdb, cur = fwdBars(), on = cur.includes(b);
          if (on && cur.length === 1) { uiTell("⚠ 至少要記錄 1 個週期", "前瞻紀錄至少要留一個週期，請先勾選別的週期再停止這個。"); return; }
          const apply = () => { fwdSetBars(on ? cur.filter(x => x !== b) : FWD_BAR_OK.filter(x => x === b || cur.includes(x))); window.dispatchEvent(new Event("fwdbars")); render(); };
          if (on) uiAsk(`⏸ 停止記錄 ${b}`, `已記下的 ${b} 紀錄會保留；之後再加回來，會從那時候重新開始記（中間的不補）。`, "停止記錄").then(ok => ok && apply());
          else apply();
          return; }
        const m = e.target.closest("[data-fwdm]");
        if (m) { const log = lsJSON(FWD_KEY, []), x = log.find(y => y.k === m.dataset.fwdm); if (x) { x.m = x.m === m.dataset.v ? undefined : m.dataset.v; delete x.mAuto; if (x.m !== "fill") delete x.mk; lsSet(FWD_KEY, log); } render(); }
      });
    }
    sheet.hidden = false; document.documentElement.classList.add("pp-lock"); render();
  }
  return { open };
})();
// 策略 A：新訊號、止盈、止損時提醒（取值總覽的「📈 策略A」關掉時不提醒）；同一根 K 棒分不出先後時，等小週期 K 棒讀到再判斷
// 「📈 策略A」關掉時也照樣記錄（只是不提醒），之後打開才不會一次補跳一堆舊提醒
function checkAlertsA(res) {
  const r = res.A?.round; if (!r || r.need?.length) return;   // 同一根 K 棒分不出先後、小週期 K 棒還沒讀到：先不判斷，免得先跳「已止損」再改口
  const seen = lsJSON("planSeen", {}), key = `${res.inst}|${res.bar}|A`, now = `${r.e.ts}:${r.status}`, prev = seen[key];
  seen[key] = now; lsSet("planSeen", seen);
  if (!lsJSON("showA", false) || res.silent || res.only || !prev || prev === now) return;
  const [pts, pst] = prev.split(":"), name = instName(res.inst), d = pxd(res.inst, r.entry), side = r.long ? "做多" : "做空";
  if (+pts !== r.e.ts) notify([`${name} ${res.bar} 策略A 新訊號：${side}，進場約 ${fmt(r.entry, d)}，止盈 ${fmt(r.tp, d)}、止損 ${fmt(r.sl, d)}`]);
  else if ((r.status === "tp" || r.status === "sl") && pst !== r.status) notify([`${name} ${res.bar} 策略A ${ALERT_WORD[r.status]}：${side}，進場 ${fmt(r.entry, d)}`]);
}
// ---- 收盤前預告：把還沒收盤的 K 棒用現價算進 MA，交叉且符合取值條件，持續 20 秒以上就先預告 ----
// 記錄（preSeen）：幣種|週期|線 → { ts: 哪根 K 棒, since: 第一次看到, done: 已預告 }
const PRE_HOLD = 20000;
function liveCross(res) {
  const live = res.candles.at(-1);
  if (!live || live.confirm) return {};
  const out = {};
  for (const p of crossCompute(res.candles.slice(-95))) {
    const e = p.events.at(-1);
    if (e && e.ts === live.ts && e.rule) out[p.b] = e;
  }
  return out;
}
function previewCheck(res, silent) {
  if (!res.pairs || !res.candles) return;
  const st = lsJSON("preSeen", {}), now = Date.now(), live = liveCross(res), msgs = [], name = instName(res.inst), silent0 = silent;
  const liveTs = res.candles.at(-1)?.confirm ? null : res.candles.at(-1)?.ts, closeAt = ts => tw(ts + FBAR_MS[res.bar]).split(" ")[1];
  res.preview = {};
  for (const p of res.pairs) {
    const key = `${res.inst}|${res.bar}|${p.b}`, s0 = st[key], e = live[p.b];
    const silent = (silent0 && !getOrder(res.inst, p.b, res.bar)) || (res.only && !res.only.has(p.b));   // 有掛單標示的線：切換週期後、背景檢查時也照常提醒
    // 上一根預告過的 K 棒已收盤：收盤結果有取值＝成立（正式提醒會另外跳），沒有＝取消
    if (s0 && s0.ts !== liveTs) {
      const ok = p.events.some(x => x.ts === s0.ts && x.rule);
      const mine = getOrder(res.inst, p.b, res.bar), my = mine?.pre && mine.ts === s0.ts, preOrd = !my ? "" : mine.mf ? "，你的單已成交，請考慮平倉，平倉後按「我已手動出場」" : "，你已預先掛單，請撤單";
      if ((s0.done || preOrd) && !ok && !silent) { msgs.push(`${name} ${res.bar} MA${p.b} 預告取消：收盤時交叉消失，沒有取值${preOrd}`); if (my) (res.preMsg = res.preMsg || new Set()).add(p.b); }   // 「我的單」的提醒（ordAlerts）同一件事不再跳
      delete st[key];
    }
    const cur = st[key];
    // 系統這一輪已進場、還沒止盈止損：期間的新取值會「略過」，所以不預告
    const holding = p.round && (p.round.status === "profit" || p.round.status === "loss");
    if (e && holding) {
      if (cur?.done && !silent) msgs.push(`${name} ${res.bar} MA${p.b} 預告取消：這一輪已進場持倉中，新取值會略過`);
      if (cur) delete st[key];
      continue;
    }
    if (e) {
      const c = cur || (st[key] = { ts: liveTs, since: now, done: false });
      const ready = now - c.since >= PRE_HOLD;
      if (ready && !c.done) {
        c.done = true;
        if (!silent) msgs.push(`⏳ ${name} ${res.bar} MA${p.b} 預告：可能取值 約 ${fmt(e.value, pxd(res.inst, e.value))}（${e.golden ? "做多" : "做空"}），${closeAt(liveTs)} 收盤確認`);
      }
      res.preview[p.b] = { ts: liveTs, value: e.value, golden: e.golden, ready: c.done, close: closeAt(liveTs), f90: f90Live(res.candles, e.golden) };
    } else if (cur) {
      const mine = getOrder(res.inst, p.b, res.bar), my = mine?.pre && mine.ts === cur.ts;
      const preOrd = !my ? "" : mine.mf ? "；你的單已成交，K 棒還沒收盤，交叉可能再出現；收盤後沒有取值再考慮平倉" : "；你已預先掛單，請考慮撤單";
      if (cur.done && !silent) { msgs.push(`${name} ${res.bar} MA${p.b} 預告取消：交叉又消失了（K 棒還沒收盤，可能再出現）${preOrd}`); if (my) (res.preMsg = res.preMsg || new Set()).add(p.b); }
      delete st[key];
    }
  }
  for (const k of Object.keys(st)) if (now - st[k].since > 8 * 864e5) delete st[k];   // 太舊的清掉
  lsSet("preSeen", st);
  if (msgs.length) notify(msgs);
}
// ---- 螢幕常亮（Wake Lock）：打開後這個網頁在前景時螢幕不會自動關 ----
const WAKE = (() => {
  let lock = null;
  const on = () => { try { return localStorage.getItem("wakeOn") === "1"; } catch { return false; } };
  async function apply() {
    if (!on() || document.hidden || !navigator.wakeLock) return;
    if (lock && !lock.released) return;
    try { lock = await navigator.wakeLock.request("screen"); } catch { lock = null; }
  }
  document.addEventListener("visibilitychange", apply);
  return {
    supported: () => !!navigator.wakeLock, on,
    async set(v) {
      try { localStorage.setItem("wakeOn", v ? "1" : "0"); } catch {}
      if (v) await apply(); else { try { await lock?.release(); } catch {} lock = null; }
      return !!(lock && !lock.released) === v || !v;
    },
    apply,
  };
})();
// ---- 提示音：電腦沒有震動，用網頁自己發出「叮咚」聲（瀏覽器規定要先在頁面上點過一下才能出聲）----
const SND = (() => {
  let ac = null, last = 0;
  const off = () => { try { return localStorage.getItem("sndOff") === "1"; } catch { return false; } };
  function unlock() {
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") ac.resume(); } catch {}
  }
  ["pointerdown", "keydown", "touchstart"].forEach(ev => document.addEventListener(ev, unlock, { passive: true }));
  // low：高風險訊號用的低沉兩聲
  function play(low) {
    if (off() || Date.now() - last < 3000) return;   // 3 秒內只響一次
    unlock(); if (!ac || ac.state !== "running") return;
    last = Date.now();
    const t0 = ac.currentTime;
    (low ? [[392, 0], [262, 0.3]] : [[880, 0], [1320, 0.18], [880, 0.5], [1320, 0.68]]).forEach(([f, dt]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = low ? "triangle" : "sine"; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t0 + dt); g.gain.exponentialRampToValueAtTime(0.35, t0 + dt + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.3);
      o.start(t0 + dt); o.stop(t0 + dt + 0.32);
    });
  }
  return { play, off, ready: () => ac?.state === "running",
    set(v) { try { localStorage.setItem("sndOff", v ? "0" : "1"); } catch {} unlock(); if (v) { last = 0; play(); } },
    test(low) { unlock(); last = 0; play(low); } };
})();
// 高風險訊號的提示音：low＝低沉兩聲（預設）、mute＝不響不震動（畫面上的提醒照常）、same＝跟一般一樣
const riskSnd = () => lsJSON("riskSnd", "low");
// 一般操作的短提示（已複製、已匯出…）：不響、不震動、不跳系統通知，跟交易提醒分開
function uiToast(msg, ms = 2500) {
  const doc = uiDoc(), t = doc.createElement("div");
  t.setAttribute("role", "status"); t.textContent = msg;
  t.style.cssText = "position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 24px);transform:translateX(-50%);z-index:80;background:var(--panel2,#21262d);color:var(--text,#e6edf3);border:1px solid var(--line,#30363d);border-radius:999px;padding:8px 16px;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.35);max-width:calc(100% - 32px);text-align:center;pointer-events:none";
  doc.body.appendChild(t); setTimeout(() => t.remove(), ms);
}
function notify(msgs, opt = {}) {
  const rs = opt.risk ? riskSnd() : "same";
  if (rs !== "mute") {
    try { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(rs === "low" ? [400] : [200, 100, 200]); } catch {}
    SND.play(rs === "low");
  }
  try {
    if (window.Notification && Notification.permission === "granted")
      new Notification(msgs.length > 1 ? `交叉取值提醒（${msgs.length} 則）` : "交叉取值提醒", { body: msgs.join("\n"), tag: "xalert" });
  } catch {}
  let box = document.getElementById("toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
  // 合併：畫面上的提醒（含還沒消失的）超過 3 則，就收成一則「有 N 則提醒」，點開看明細
  const all = [...box.querySelectorAll(".toast:not(.tsum)")].map(t => t.dataset.m).concat(msgs);
  const sum = box.querySelector(".tsum")?.dataset.list;
  const list = (sum ? JSON.parse(sum) : []).concat(all);
  box.innerHTML = "";
  const add = (el, ms) => { box.appendChild(el); el._t = setTimeout(() => el.remove(), ms); };
  if (list.length <= 3) {
    list.forEach(m => {
      const t = document.createElement("div"); t.className = "toast"; t.dataset.m = m; t.textContent = (/⚠ 高風險/.test(m) ? "⚠️ " : "🔔 ") + m; if (/⚠ 高風險/.test(m)) t.classList.add("trisk");
      t.onclick = () => t.remove(); add(t, 15000);
    });
    return;
  }
  const t = document.createElement("div"); t.className = "toast tsum"; t.dataset.list = JSON.stringify(list);
  t.innerHTML = `<div class="tsh"><b>🔔 有 ${list.length} 則提醒</b><span>點開看明細</span><button class="tx" aria-label="關閉">✕</button></div>
    <ul>${list.map(m => `<li>${esc(m)}</li>`).join("")}</ul>`;
  t.onclick = e => {
    if (e.target.closest(".tx")) return t.remove();
    clearTimeout(t._t); t.classList.toggle("open");
    t.querySelector(".tsh span").textContent = t.classList.contains("open") ? "點一下收合" : "點開看明細";
    if (!t.classList.contains("open")) t._t = setTimeout(() => t.remove(), 20000);
  };
  add(t, 20000);
}

// ================= 行情頁的交叉取值卡片（精簡：每條線一列，點一下跳到 圖表） =================
// 卡片與圖用的取值狀態摘要（哪一單、狀態、止盈止損、策略A）：行情頁拿來比對下面卡片跟圖是否一致
const sigOf = res => !res?.pairs ? "" : JSON.stringify([res.inst, res.bar, res.pairs.map(p => [p.b, p.round?.e.ts, p.round?.status, p.round?.tp, p.round?.sl]),
  lsJSON("showA", false) && res.A?.round ? [res.A.round.e.ts, res.A.round.status, res.A.round.tp, res.A.round.sl] : null]);
const XC = (() => {
  let result = null, getInst = () => "BTC-USDT", onUpdate = () => {}, onPick = null;
  function render() {
    $("xInst").textContent = BAR_NAME[crossBar()] || crossBar();
    if (!result) return;
    const px = result.price;
    $("xGrid").innerHTML = result.pairs.map(r => {
      const L = r.round ? r.round.e : r.latest, E = r.lastEvent, color = esc(colorOf(r.b));
      if (!L) return `<div class="xrow"><i style="background:${color}"></i><span class="xk">MA${r.b}</span><span class="xmeta" style="grid-column:3/-1">近期沒有符合規則的交叉</span></div>`;
      const d = pxd(result.inst, L.value), dist = (px - L.value) / L.value * 100;
      return `<button class="xrow" data-ts="${L.ts}" aria-label="跳到 MA${r.b} 取值點">
        <i style="background:${color}"></i><span class="xk">MA${r.b}</span><span class="xv">${fmt(L.value, d)}</span>
        <span class="xd">${statusChip(result.inst, r.round)}</span>
        <span class="xsub"><span class="xtag ${L.golden ? "up" : "down"}">${L.golden ? "黃金交叉" : "死亡交叉"}</span><span class="xt">${tw(L.ts)}</span></span></button>`;
    }).join("");
    // 紀錄只列有取值的交叉
    const rows = result.pairs.flatMap(r => r.events.filter(e => e.rule).map(e => ({ ...e, pair: `${r.a}×${r.b}`, b: r.b }))).sort((p, q) => q.ts - p.ts).slice(0, 12);
    $("xHist").innerHTML = `<tr><th>時間</th><th>線</th><th>交叉</th><th style="text-align:right">取值</th></tr>` +
      rows.map(e => `<tr><td>${tw(e.ts)}</td><td>${e.pair}</td><td class="${e.golden ? "up" : "down"}">${e.golden ? "黃金" : "死亡"}</td>
        <td class="num">MA${e.b} ${fmt(e.value, pxd(result.inst, e.value))}</td></tr>`).join("");
  }
  async function refresh() {
    try {
      const res = await loadCross(getInst(), crossBar(), true);
      if (res.inst !== getInst() || res.bar !== crossBar()) return;   // 讀的途中換了交易對或週期：這份已經過時，不蓋掉新的
      result = res; render(); onUpdate();
      for (let n = 0; n < 12 && res.pending; n++) { await refineRounds(res); if (result === res) { render(); onUpdate(); } }
      checkAlerts(res);
    } catch (e) {
      if (!result) $("xGrid").innerHTML = `<div class="xmeta err">${e instanceof TypeError ? "無法連線 OKX，稍後自動重試" : esc("讀取失敗：" + e.message)}</div>`;
    }
  }
  // 在 圖表上畫取值水平虛線；超出範圍時在上緣或下緣標示
  // opt.noTpSl：指定時間模式不畫止盈止損（那是「現在」的單，畫在過去的圖上會誤會）
  const ST_NAME = { tp: "已止盈", sl: "已止損", expired: "未進場", void: "作廢", skipped: "略過" };
  const liveR = R => R && ["wait", "profit", "loss"].includes(R.status) && !R.result;
  function drawLevels(ctx, y, lo, hi, x0, x1, opt = {}) {
    if (!result || result.inst !== getInst()) return;
    ctx.save(); ctx.font = "11px ui-monospace, Menlo, monospace"; ctx.textBaseline = "middle"; ctx.textAlign = "left";
    // 左右的標籤共用一份「已用的位置」：同一高度、左右寬度又重疊時往下（靠近下緣時往上）錯開，不互相蓋住
    const used = [];
    const place = (yy, xa, xb) => { const dn = yy > y(lo) - 20 ? -1 : 1;
      while (used.some(u => Math.abs(u.y - yy) < 17 && u.a < xb && xa < u.b)) yy += 17 * dn;
      used.push({ y: yy, a: xa, b: xb }); return yy; };
    const val = r => (r.round ? r.round.e : r.latest)?.value || 0;
    [...result.pairs].sort((p, q) => val(q) - val(p)).forEach((r, k) => {   // 價格高的先放，錯開時上下順序跟價格一樣
      const LL = r.round ? r.round.e : r.latest; if (!LL) return;
      const ended = r.round && !liveR(r.round);
      if (ended ? opt.ended === false : opt.live === false) return;   // 已結束的單：虛線、標籤變淡，標籤寫出狀態（跟卡片變暗一致）
      const v = LL.value, color = colorOf(r.b), text = `${result.bar} MA${r.b}取值 ${fmt(v, pxd(result.inst, v))}${ended ? `（${r.round.status === "void" ? `作廢・${r.round.cancelSL ? "先到止損價" : "越過 MA90"}` : ST_NAME[r.round.status] || "已結束"}）` : ""}`;
      let yy, label = text;
      ctx.globalAlpha = ended ? 0.45 : 1;
      if (v >= lo && v <= hi) {
        yy = y(v);
        ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash([6, 4]);
        ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke(); ctx.setLineDash([]);
      } else {
        const above = v > hi; label = (above ? "↑ " : "↓ ") + text;
        yy = above ? y(hi) + 10 : y(lo) - 10;
      }
      const w = ctx.measureText(label).width + 10; yy = place(yy, x0 + 4, x0 + 4 + w);
      ctx.fillStyle = "rgba(13,17,23,0.85)"; ctx.fillRect(x0 + 4, yy - 8, w, 16);
      ctx.fillStyle = color; ctx.fillText(label, x0 + 9, yy);
      ctx.globalAlpha = 1;
    });
    if (!opt.noTpSl) {
      // 還沒結束的單（等待進場、持倉中）：止盈（綠）、止損（紅）虛線，標籤靠右；數字跟卡片的掛單資訊一樣（已固定的用固定的）
      // 策略A（有打開時）也畫，連進場線；超出畫面的寫「↑／↓」放在上下邊；標籤底色半透明，不完全蓋住後面的 K 棒
      ctx.textAlign = "right";
      const items = opt.tpsl === false ? [] : result.pairs.flatMap(r => liveR(r.round) ? [["止盈", r.round.tp, "#2ea043", `MA${r.b}`], ["止損", r.round.sl, "#f85149", `MA${r.b}`]] : []);
      const A = lsJSON("showA", false) && opt.A !== false ? result.A?.round : null;
      if (liveR(A)) items.push(["進場", A.entry, "#f0b429", "策略A"], ["止盈", A.tp, "#2ea043", "策略A"], ["止損", A.sl, "#f85149", "策略A"]);
      // 預告（還沒收盤）：預告取值線（你標示了預先掛單就寫「預掛」）和預估止盈止損，收盤前價格還會變
      if (opt.pre !== false) (opt.preList || []).forEach(v => { const who = `MA${v.b}`, w = v.filled ? "已成交" : v.mine ? "預掛" : "預告";   // 按了「我已成交」：圖上寫已成交（價格仍是系統的取值與止盈止損）
        items.push([`${w} 約`, v.value, "#d29922", who], ...(opt.tpsl === false ? [] : [[`${w}止盈`, v.tp, "#2ea043", who], [`${w}止損`, v.sl, "#f85149", who]])); });
      items.filter(x => x[1] != null).sort((p, q) => p[1] < lo && q[1] < lo ? p[1] - q[1] : q[1] - p[1]).forEach(([t, v, c, who]) => {
        const inView = v >= lo && v <= hi, txt = `${result.bar} ${who} ${t} ${fmt(v, pxd(result.inst, v))}`;
        let yy = inView ? y(v) : v > hi ? y(hi) + 10 : y(lo) - 10;
        const label = inView ? txt : (v > hi ? "↑ " : "↓ ") + txt;
        if (inView) { ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.setLineDash(t === "進場" || /約$/.test(t) ? [6, 4] : /^(預|已成交)/.test(t) ? [1, 5] : [2, 4]);
          ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke(); ctx.setLineDash([]); }
        const w = ctx.measureText(label).width + 10; yy = place(yy, x1 - 4 - w, x1 - 4);
        ctx.fillStyle = "rgba(13,17,23,0.6)"; ctx.fillRect(x1 - 4 - w, yy - 8, w, 16);
        ctx.fillStyle = c; ctx.fillText(label, x1 - 9, yy);
      });
    }
    ctx.restore();
  }
  function init(opts) {
    getInst = opts.getInst; onUpdate = opts.onUpdate || onUpdate;
    onPick = opts.onPick || null;
    $("xGrid").addEventListener("click", e => { const b = e.target.closest("[data-ts]"); if (b && onPick) onPick(+b.dataset.ts); });
    render(); refresh();
    setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    window.addEventListener("storage", e => { if (e.key === "xBar") { result = null; render(); refresh(); } });
  }
  return { init, refresh, drawLevels, get: () => result, sig: () => sigOf(result) };
})();

// ================= 共用：交易對清單（兩個頁面同一份） =================
const PP = (() => {
  const KEY = "xList", DEF = ["BTC", "ETH", "SOL", "XRP", "BNB", "OKB", "LTC", "SPCX"].map(c => `${c}-USDT-SWAP`), MAX = 30, API5 = "https://www.okx.com/api/v5";
  const POPULAR = ["BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "ADA", "LTC", "TRX", "AVAX", "LINK", "TON"];
  const listeners = [];
  let instruments = null, market = "SWAP", sheet = null;
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const isSwap = id => /-SWAP$/.test(id);
  const coin = id => id.split("-")[0];
  const label = id => `${coin(id)} ${isSwap(id) ? "永續" : "現貨"}`;
  function getList() {
    try { const v = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(v) && v.length) return v.filter(x => typeof x === "string"); } catch {}
    return [...DEF];
  }
  function setList(l) {
    try { localStorage.setItem(KEY, JSON.stringify(l)); } catch {}
    listeners.forEach(f => f());
  }
  window.addEventListener("storage", e => { if (e.key === KEY) listeners.forEach(f => f()); });

  // 交易對下拉選單：現貨、永續分組，最後一項是「新增／管理」
  function fillSelect(sel, current) {
    const l = getList(), grp = (name, arr) => arr.length
      ? `<optgroup label="${name}">${arr.map(id => `<option value="${esc(id)}">${esc(label(id))}</option>`).join("")}</optgroup>` : "";
    let html = grp("現貨", l.filter(x => !isSwap(x))) + grp("永續合約", l.filter(isSwap));
    if (current && !l.includes(current)) html += grp("其他", [current]);
    sel.innerHTML = html + `<option value="__manage">＋ 新增／管理交易對…</option>`;
    sel.value = current;
  }
  function bindSelect(sel, get, set) {
    const render = () => fillSelect(sel, get());
    listeners.push(render); render();
    sel.addEventListener("change", () => {
      if (sel.value === "__manage") { sel.value = get(); open(); }
      else set(sel.value);
    });
    return render;
  }

  // ---------- 管理視窗 ----------
  function build() {
    sheet = document.createElement("div");
    sheet.className = "pp-mask"; sheet.hidden = true;
    sheet.innerHTML = `<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="管理交易對">
      <div class="pp-head"><h2>管理交易對</h2><button class="pp-btn primary" data-pp="close">完成</button></div>
      <div class="pp-seg" role="group" aria-label="市場"><button data-mkt="SPOT" aria-pressed="false">現貨</button><button data-mkt="SWAP" aria-pressed="true">永續合約</button></div>
      <input type="search" id="ppQ" placeholder="輸入幣種英文代號，例如 ADA、PEPE" autocapitalize="characters" spellcheck="false" aria-label="搜尋交易對">
      <div class="pp-results" id="ppResults"><span class="pp-note">讀取 OKX 交易對清單中…</span></div>
      <h3>我的交易對 <span id="ppCount"></span></h3>
      <div class="pp-mine" id="ppMine"></div>
      <div class="pp-note">這份清單在行情、交叉取值總覽兩個頁面共用，存在這支手機的瀏覽器裡。</div>
    </div>`;
    document.body.appendChild(sheet);
    sheet.addEventListener("click", e => {
      if (e.target === sheet || e.target.closest('[data-pp="close"]')) return close();
      if (e.target.closest('[data-pp="retry"]')) return loadInstruments(true);
      const m = e.target.closest("[data-mkt]");
      if (m) { market = m.dataset.mkt; sheet.querySelectorAll("[data-mkt]").forEach(b => b.setAttribute("aria-pressed", b === m)); return renderResults(); }
      const add = e.target.closest("[data-add]");
      if (add && !add.disabled) { const l = getList(); l.push(add.dataset.add); setList(l); return renderSheet(); }
      const act = e.target.closest("[data-act]");
      if (act && !act.disabled) {
        const l = getList(), i = +act.dataset.i;
        if (act.dataset.act === "del") {
          if (l.length <= 1) return;
          // 刪除前確認；這個幣有掛單標示（含要你撤單的）時特別提醒：刪掉後取值總覽就看不到那些標示
          const id = l[i], nm = `${coin(id)} ${isSwap(id) ? "永續" : "現貨"}`, ords = Object.keys(lsJSON("orders", {})).filter(k => k.split("|")[0] === id);
          const msg = ords.length ? `這個幣還有 ${ords.length} 筆「我已掛單」標示（${[...new Set(ords.map(k => k.split("|")[1]).filter(b => FBAR_MS[b]))].join("、") || "舊格式"}）。\n移除後取值總覽就看不到它們，也不會再提醒（包括「請撤單」）。\n\n請先確認交易所的單已經處理好。標示會保留，之後加回這個幣就會再出現。`
            : `移除後取值總覽不再顯示、也不再提醒這個幣。之後可以再加回來（止盈止損設定、筆記會保留）。`;
          uiAsk(`✕ 移除 ${nm}`, msg, "移除", "取消").then(ok => { if (!ok) return; const L2 = getList(), j = L2.indexOf(id); if (j >= 0 && L2.length > 1) { L2.splice(j, 1); setList(L2); } renderSheet(); });
          return;
        }
        else { const j = act.dataset.act === "up" ? i - 1 : i + 1; [l[i], l[j]] = [l[j], l[i]]; }
        setList(l); renderSheet();
      }
    });
    sheet.querySelector("#ppQ").addEventListener("input", renderResults);
    sheet.querySelector("#ppQ").addEventListener("compositionend", renderResults);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !sheet.hidden) close(); });
  }
  function renderSheet() { renderMine(); renderResults(); }
  function renderMine() {
    const l = getList();
    sheet.querySelector("#ppCount").textContent = `${l.length} / ${MAX}`;
    sheet.querySelector("#ppMine").innerHTML = l.map((id, i) => `<div class="pp-row"><span>${esc(coin(id))}<small>${isSwap(id) ? "永續" : "現貨"}</small></span>
      <button class="pp-icon" data-act="up" data-i="${i}" aria-label="上移 ${esc(id)}" ${i === 0 ? "disabled" : ""}>↑</button>
      <button class="pp-icon" data-act="down" data-i="${i}" aria-label="下移 ${esc(id)}" ${i === l.length - 1 ? "disabled" : ""}>↓</button>
      <button class="pp-icon" data-act="del" data-i="${i}" aria-label="移除 ${esc(id)}" ${l.length === 1 ? "disabled" : ""}>✕</button></div>`).join("");
  }
  function renderResults() {
    const box = sheet.querySelector("#ppResults");
    if (!instruments) return;
    const l = getList(), q = normQ(sheet.querySelector("#ppQ").value);
    let ids = instruments[market];
    ids = q ? ids.filter(id => coin(id).includes(q)).sort((a, b) => coin(a).indexOf(q) - coin(b).indexOf(q) || a.length - b.length)
            : POPULAR.map(c => market === "SPOT" ? `${c}-USDT` : `${c}-USDT-SWAP`).filter(id => ids.includes(id));
    box.innerHTML = ids.slice(0, 40).map(id => {
      const has = l.includes(id);
      return `<button data-add="${esc(id)}" ${has || l.length >= MAX ? "disabled" : ""}>${has ? "✓" : "＋"} ${esc(coin(id))}</button>`;
    }).join("") || `<span class="pp-note">找不到「${esc(q)}」。請確認幣種代號（英文字母），或切換「現貨／永續合約」。</span>`;
  }
  // 搜尋字正規化：全形→半形；注音鍵盤打出的符號換回對應的英文鍵位；只留英數
  const ZY = "ㄅ1ㄆqㄇaㄈzㄉ2ㄊwㄋsㄌxˇ3ㄍeㄎdㄏcˋ4ㄐrㄑfㄒvㄓ5ㄔtㄕgㄖbˊ6ㄗyㄘhㄙn˙7ㄧuㄨjㄩmㄚ8ㄛiㄜkㄝ,ㄞ9ㄟoㄠlㄡ.ㄢ0ㄣpㄤ;ㄥ/ㄦ-";
  const ZYMAP = {}; for (let i = 0; i < ZY.length; i += 2) ZYMAP[ZY[i]] = ZY[i + 1];
  function normQ(v) {
    return String(v).normalize("NFKC").replace(/./g, ch => ZYMAP[ch] ?? ch).toUpperCase().replace(/[^A-Z0-9]/g, "");
  }
  // 交易對清單：先用手機裡存的（一天內有效），再背景更新；讀取逾時 15 秒，可重試
  const CACHE = "ppInst";
  async function loadInstruments(force) {
    if (instruments && !force) return renderResults();
    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(CACHE)); } catch {}
    if (cached?.SPOT?.length && !instruments) { instruments = cached; renderResults(); if (Date.now() - cached.t < 864e5 && !force) return; }
    const box = sheet.querySelector("#ppResults");
    if (!instruments) box.innerHTML = `<span class="pp-note">讀取 OKX 交易對清單中…</span>`;
    try {
      const get = async t => {
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const r = await fetch(`${API5}/public/instruments?instType=${t}`, { signal: ctl.signal, cache: "no-store" });
          const j = await r.json(); if (j.code !== "0") throw new Error(j.msg || j.code); return j.data;
        } finally { clearTimeout(timer); }
      };
      const [spot, swap] = await Promise.all([get("SPOT"), get("SWAP")]);
      instruments = {
        t: Date.now(),
        SPOT: spot.filter(x => x.quoteCcy === "USDT" && x.state === "live").map(x => x.instId).sort(),
        SWAP: swap.filter(x => x.settleCcy === "USDT" && x.state === "live").map(x => x.instId).sort(),
      };
      try { localStorage.setItem(CACHE, JSON.stringify(instruments)); } catch {}
      renderResults();
    } catch (e) {
      if (instruments) return;   // 已有舊清單可用
      box.innerHTML = `<span class="pp-note err">無法讀取 OKX 交易對清單（${esc(e.name === "AbortError" ? "逾時" : e.message)}）。</span>
        <button data-pp="retry">重新讀取</button>`;
    }
  }
  function open() { if (!sheet) build(); sheet.hidden = false; document.documentElement.classList.add("pp-lock"); renderSheet(); loadInstruments(); }
  function close() { sheet.hidden = true; document.documentElement.classList.remove("pp-lock"); }
  return { getList, setList, bindSelect, open, onChange: f => listeners.push(f), label, isSwap, coin };
})();

// ================= 共用：K 棒週期按鈕（可自訂要顯示哪些） =================
const BT = (() => {
  const ALL = [["1m", "1分"], ["3m", "3分"], ["5m", "5分"], ["15m", "15分"], ["30m", "30分"], ["1H", "1時"], ["2H", "2時"],
               ["4H", "4時"], ["6H", "6時"], ["12H", "12時"], ["1D", "日"], ["1W", "週"]];
  const KEY = "barTabs", DEF = ["1m", "3m", "5m", "15m", "1H", "2H", "1D"];
  const order = b => ALL.findIndex(x => x[0] === b);
  function get() {
    try { const v = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(v) && v.length) return v.filter(b => order(b) >= 0).sort((a, b) => order(a) - order(b)); } catch {}
    return [...DEF];
  }
  function mount(box, getBar, setBar) {
    box.classList.add("bt-tabs");
    const panel = document.createElement("div");
    panel.className = "bt-panel"; panel.hidden = true;
    box.after(panel);
    function render() {
      const tabs = get(), cur = getBar();
      const show = tabs.includes(cur) ? tabs : [...tabs, cur].sort((a, b) => order(a) - order(b));
      box.innerHTML = show.map(b => `<button data-bar="${b}" aria-pressed="${b === cur}">${ALL[order(b)][1]}</button>`).join("") +
        `<button class="bt-gear" aria-label="設定要顯示的週期" aria-expanded="${!panel.hidden}">⚙</button>`;
      panel.innerHTML = `<span class="pp-note">選擇要顯示的 K 棒週期（至少一個）</span><div class="bt-all">` +
        ALL.map(([b, n]) => `<button data-toggle="${b}" aria-pressed="${tabs.includes(b)}">${n}</button>`).join("") + `</div>`;
    }
    box.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.classList.contains("bt-gear")) { panel.hidden = !panel.hidden; return render(); }
      setBar(b.dataset.bar); render();
    });
    panel.addEventListener("click", e => {
      const b = e.target.closest("[data-toggle]"); if (!b) return;
      let tabs = get();
      tabs = tabs.includes(b.dataset.toggle) ? tabs.filter(x => x !== b.dataset.toggle) : [...tabs, b.dataset.toggle];
      if (!tabs.length) return;
      try { localStorage.setItem(KEY, JSON.stringify(tabs)); } catch {}
      render();
    });
    window.addEventListener("storage", e => { if (e.key === KEY) render(); });
    render();
    return render;
  }
  return { mount, ALL };
})();

// ================= 共用：備份成手機裡的文字檔（匯出／匯入／定期提醒） =================
const BK = (() => {
  const SKIP = new Set(["ppInst", "planSeen", "preSeen", "wakeOn", "sndOff", "fineCache", "tickDec", "bkLast", "bkHash", "bkEvery", "bkSnooze"]);
  const MARK = "===== 以下為還原用資料，請勿修改 =====";
  const DAY = 864e5;
  let sheet = null;
  const pad = n => String(n).padStart(2, "0");
  const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function collect() {
    const data = {};
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (!SKIP.has(k)) data[k] = localStorage.getItem(k); } } catch {}
    return data;
  }
  function hash(data) {
    const s = JSON.stringify(Object.keys(data).sort().map(k => [k, data[k]]));
    let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return String(h);
  }
  const every = () => lsJSON("bkEvery", 3);   // 天；0 = 不提醒
  // ---- 同步（QR 碼／連結）：資料壓縮後放在網址 # 後面，不會傳到任何伺服器 ----
  const LOCAL = new Set(["xBar", "xSort", "xFreq", "xTab", "xOrdView", "inst", "bkEvery", "btTab", "btPage", "syncParts", "fwdLog", "fwdStart", "fwdStarts", "fwdBars", "xMore", "notifyDismiss", "planV", "alertGrade", "scoreLocal", "fwdOrd", "planSnap", "histPct", "xCompact"]);   // 前瞻紀錄太大，不放進 QR（備份檔有）   // 每台裝置自己的畫面偏好，不同步
  // 止盈止損跟預設一樣的不用帶（沒自訂、只是舊設定複製出來的），可以少很多資料；MA 線比對預設、策略 A 比對 1.5%／2%
  const samePlan = (p, q) => +p.tp === +q.tp && +p.sl === +q.sl && (p.unit || "%") === (q.unit || "%") && (p.u == null || +p.u === +(q.u ?? planDefault().u));
  function slimPlans(d) {
    if (!d.plans) return;
    try {
      const all = JSON.parse(d.plans), def = planDefault();
      for (const [k, p] of Object.entries(all)) if (!p.src && samePlan(p, k.split("|")[2] === "A" ? A_PLAN : def)) delete all[k];   // 有來源（自訂／推薦）的照帶，到另一台標示才一樣
      if (Object.keys(all).length) d.plans = JSON.stringify(all); else delete d.plans;
    } catch {}
  }
  // 已固定的止盈止損（planSnap）整份太大：只帶你有掛單標示的單和近 10 天的，另一台才不會用目前設定重算已進場、已標示的單
  function snapPart() {
    const all = lsJSON("planSnap", {}), ords = lsJSON("orders", {}), keep = {}, old = Date.now() - 10 * 864e5;
    const mk = new Set(Object.entries(ords).map(([k, v]) => { const o = asOrder(v); return o?.ts ? `${k}|${o.ts}` : ""; }));
    for (const [k, v] of Object.entries(all)) if (mk.has(k) || +k.split("|").pop() >= old) keep[k] = v;
    return Object.keys(keep).length ? JSON.stringify(keep) : null;
  }
  const syncData = () => { const d = collect(); for (const k of LOCAL) delete d[k]; slimPlans(d); const sp = snapPart(); if (sp) d.planSnapSync = sp; return d; };
  const b64u = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function encode(obj) {
    const raw = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) return "1." + b64u(await pipe(raw, new CompressionStream("deflate-raw")));
    return "0." + b64u(raw);
  }
  async function decode(code) {
    const [v, body] = code.split(".");
    let bytes = unb64u(body);
    if (v === "1") bytes = await pipe(bytes, new DecompressionStream("deflate-raw"));
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const syncUrl = code => new URL("cross.html", location.href).href.split("#")[0] + "#sync=" + code;
  // 資料太多放不進一張 QR 碼：拆成好幾張（#syncp=編號-第幾張-共幾張.內容），掃描時自動湊齊
  const PART = 1100;
  const partUrls = code => { const id = Math.random().toString(36).slice(2, 6), n = Math.ceil(code.length / PART);
    return Array.from({ length: n }, (_, i) => new URL("cross.html", location.href).href.split("#")[0] + `#syncp=${id}-${i + 1}-${n}.${code.slice(i * PART, (i + 1) * PART)}`); };
  const PART_RE = /#syncp=([a-z0-9]{4})-(\d+)-(\d+)\.([\w.-]+)/;
  // 收集分張：回傳完整的 code，還沒收齊回傳 { got, n }
  function addPart(m) {
    const [, id, i, n, body] = m; let st = lsJSON("syncParts", null);
    if (!st || st.id !== id || Date.now() - st.t > 30 * 6e4) st = { id, n: +n, parts: {}, t: Date.now() };
    st.parts[i] = body; lsSet("syncParts", st);
    const got = Object.keys(st.parts).length;
    if (got < st.n) return { got, n: st.n };
    localStorage.removeItem("syncParts");
    return Array.from({ length: st.n }, (_, k) => st.parts[k + 1]).join("");
  }
  // 各項資料大概占多少（給「為什麼那麼大」的說明）
  const NAMES = { notes: "筆記", plans: "止盈止損", orders: "掛單標記", planManual: "手動狀態", btCfg: "回測設定", btCmp: "策略比較設定", xList: "交易對清單", maLines: "K 線設定", maTool: "畫線工具", barTabs: "週期按鈕" };
  const bigItems = d => { const tot = Object.values(d).reduce((a, v) => a + new TextEncoder().encode(v).length, 0) || 1;
    return Object.entries(d).map(([k, v]) => [NAMES[k] || k, new TextEncoder().encode(v).length]).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, n]) => `${k} ${Math.round(n / tot * 100)}%`).join("、"); };
  let qrTimer = null;
  let qrLib = null;
  const loadQR = () => qrLib || (qrLib = new Promise((ok, bad) => {
    const sc = document.createElement("script");
    sc.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js";
    sc.onload = () => ok(window.qrcode); sc.onerror = () => { qrLib = null; bad(new Error("QR 元件載入失敗，請確認網路")); };
    document.head.appendChild(sc);
  }));
  const summary = d => {
    const n = k => { try { return Object.keys(JSON.parse(d[k] || "{}")).length; } catch { return 0; } };
    const list = (() => { try { return JSON.parse(d.xList || "[]").length; } catch { return 0; } })();
    return `交易對 ${list} 個、已掛單 ${n("orders")} 筆、筆記 ${n("notes")} 則、自訂止盈止損 ${n("plans")} 組`;
  };
  async function makeSync() {
    const box = sheet.querySelector("#syncBox");
    clearInterval(qrTimer);
    box.innerHTML = `<div class="pp-note">產生中…</div>`;
    try {
      const d = syncData(), code = await encode({ t: Date.now(), d }), url = syncUrl(code);
      const svg = text => { const q = qrLib0(0, "L"); q.addData(text, "Byte"); q.make(); return q.createSvgTag({ cellSize: 4, margin: 4, scalable: true }); };
      const qrLib0 = await loadQR();
      let qr = "", parts = null;
      try { qr = `<div class="sync-qr">${svg(url)}</div>`; }
      catch (e) {
        if (!/overflow/i.test(e.message || e)) throw e;
        parts = partUrls(code);
        if (parts.length > 12) qr = `<div class="pp-note err">資料太多（約 ${(code.length / 1024).toFixed(1)} KB），QR 碼要 ${parts.length} 張才放得下：請改用下面的「複製連結」或「分享」。占最多的是：${bigItems(d)}。</div>`;
        else qr = `<div class="pp-note">資料約 ${(code.length / 1024).toFixed(1)} KB，一張 QR 碼放不下（占最多的是：${bigItems(d)}），已拆成 <b>${parts.length} 張</b>，會自動輪流顯示。
            在另一台按「📷 掃描 QR 碼」一直對準這裡，收齊會自動匯入。</div>
          <div class="sync-qr">${parts.map((u, k) => `<div data-qp="${k}"${k ? " hidden" : ""}>${svg(u)}</div>`).join("")}</div>
          <div class="qp-nav"><button class="pp-btn" data-bk="qpPrev">‹</button><b id="qpNo">第 1／${parts.length} 張</b><button class="pp-btn" data-bk="qpNext">›</button><button class="pp-btn" data-bk="qpPlay">⏸ 暫停</button></div>`;
      }
      box.innerHTML = `${qr}<div class="pp-note">內容：${summary(d)}。${parts ? "" : "在另一台打開這個網頁的「備份／同步」，按「📷 掃描 QR 碼」對準這裡（也可以用手機相機直接掃），確認後匯入（會覆蓋那台的資料）。"}</div>
        <div class="sync-btns"><button class="pp-btn" data-bk="copy">📋 複製連結</button>${navigator.share ? `<button class="pp-btn" data-bk="share">📤 分享</button>` : ""}</div>
        <div class="pp-note">電腦沒有相機時：在手機按「分享」傳到 LINE（例如傳給自己），再到電腦打開連結。連結含有你的資料，請勿傳給別人。</div>`;
      box.dataset.url = url;
      if (parts && parts.length <= 12) { box.dataset.qp = "0"; box.dataset.qn = parts.length; qrPlay(true); }
    } catch (e) { box.innerHTML = `<div class="pp-note err">產生失敗：${esc(e.message || e)}</div>`; }
  }
  function qrShow(k) {
    const box = sheet.querySelector("#syncBox"), n = +box.dataset.qn; if (!n) return;
    k = (k + n) % n; box.dataset.qp = k;
    box.querySelectorAll("[data-qp]").forEach(el => el.hidden = +el.dataset.qp !== k);
    const no = box.querySelector("#qpNo"); if (no) no.textContent = `第 ${k + 1}／${n} 張`;
  }
  function qrPlay(on) {
    clearInterval(qrTimer); qrTimer = null;
    const box = sheet.querySelector("#syncBox"), b = box.querySelector('[data-bk="qpPlay"]');
    if (on) qrTimer = setInterval(() => { if (sheet.hidden || !box.dataset.qn) return clearInterval(qrTimer); qrShow(+box.dataset.qp + 1); }, 1600);
    if (b) b.textContent = on ? "⏸ 暫停" : "▶ 輪播";
  }
  async function copySync() {
    const url = sheet.querySelector("#syncBox").dataset.url; if (!url) return;
    try { await navigator.clipboard.writeText(url); uiToast("已複製同步連結"); }
    catch { uiTell("📋 複製同步連結", `沒辦法自動複製，請長按下面的連結自己複製：\n\n${url}`); }
  }
  async function shareSync() {
    const url = sheet.querySelector("#syncBox").dataset.url; if (!url) return;
    try { await navigator.share({ title: "交叉取值 同步", url }); } catch {}
  }
  // 打開帶有 #sync= 的網址：確認後匯入
  async function receive() {
    const p = PART_RE.exec(location.hash);
    if (p) {
      history.replaceState(null, "", location.pathname + location.search);
      const r = addPart(p);
      if (typeof r === "string") return applyCode(r);
      return uiTell(`📷 已收到第 ${p[2]}／${p[3]} 張`, `目前收齊 ${r.got}／${r.n} 張。\n請繼續掃描其他張；用這個網頁「備份／同步」裡的「📷 掃描 QR 碼」可以一次掃完。`);
    }
    const m = /^#sync=([01]\.[\w-]+)$/.exec(location.hash); if (!m) return;
    history.replaceState(null, "", location.pathname + location.search);
    await applyCode(m[1]);
  }
  // 匯入後：把這台原本的「我的單」跟匯入的合併；留下這台的那一單，它固定的止盈止損也用這台的
  function mergeOrdersIn(curOrders, curDel, curSnap, curRes) {
    try {   // 清除標示時記下的「你的單結果」（ordRes）：兩邊合併，同一單用比較新的
      const inR = lsJSON("ordRes", {}), R = { ...(curRes || {}) };
      for (const [k, v] of Object.entries(inR)) if (!R[k] || (v?.at || 0) > (R[k].at || 0)) R[k] = v;
      if (Object.keys(R).length) lsSet("ordRes", R);
    } catch {}
    try {
      const { O, D, win } = ordMerge(curOrders, curDel, lsJSON("orders", {}), lsJSON("ordDel", {}));
      lsSet("orders", O); if (Object.keys(D).length) lsSet("ordDel", D);
      const sn = lsJSON("planSnap", {}); let ch = false;
      for (const [k, w] of Object.entries(win)) { const o = asOrder(O[k]), sk = `${k}|${o?.ts}`; if (w === "cur" && curSnap[sk]) { sn[sk] = curSnap[sk]; ch = true; } }
      if (ch) lsSet("planSnap", sn);
    } catch {}
  }
  async function applyCode(code) {
    try {
      const obj = await decode(code);
      if (!obj?.d || typeof obj.d !== "object") throw new Error("內容不完整");
      const mins = Math.round((Date.now() - obj.t) / 6e4);
      const age = mins < 1 ? "剛剛" : mins < 60 ? `${mins} 分鐘前` : mins < 1440 ? `${Math.round(mins / 60)} 小時前` : `${Math.round(mins / 1440)} 天前`;
      if (!(await uiAsk("🔄 匯入同步資料", `產生時間：${age}${mins >= 30 ? "（有點舊，確認是最新的再匯入）" : ""}\n內容：${summary(obj.d)}\n\n這台裝置的交易對、止盈止損、筆記會被覆蓋。\n「我的單」會合併：兩邊的標示都保留，同一單用比較新的。`, "匯入"))) return;
      const curOrders = lsJSON("orders", {}), curDel = lsJSON("ordDel", {}), curSnap = lsJSON("planSnap", {}), curRes = lsJSON("ordRes", {});
      for (const k of Object.keys(collect())) if (!LOCAL.has(k)) localStorage.removeItem(k);   // 全部同步項目先清掉（止盈止損沒帶＝都用預設）
      for (const [k, v] of Object.entries(obj.d)) if (typeof v === "string" && !SKIP.has(k) && !LOCAL.has(k) && k !== "planSnapSync") localStorage.setItem(k, v);
      try { if (obj.d.planSnapSync) lsSet("planSnap", { ...lsJSON("planSnap", {}), ...JSON.parse(obj.d.planSnapSync) }); } catch {}   // 已固定的止盈止損：合併（以傳過來的為主）
      mergeOrdersIn(curOrders, curDel, curSnap, curRes);
      localStorage.removeItem("planSeen");   // 提醒紀錄重新開始，避免匯入後一次跳一堆
      lsSet("bkHash", hash(collect()));
      await uiTell("✅ 已同步", "頁面將重新載入。", "重新載入"); location.reload();
    } catch (e) { uiTell("⚠ 同步失敗", `這個連結無法讀取（${e.message}）`); }
  }
  // ---- 網頁內掃描 QR 碼：不用另外開相機 App ----
  let scan = null;
  const loadJsQR = () => new Promise((ok, bad) => {
    if (window.jsQR) return ok(window.jsQR);
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js";
    sc.onload = () => ok(window.jsQR); sc.onerror = () => bad(new Error("掃描元件載入失敗，請確認網路"));
    document.head.appendChild(sc);
  });
  function stopScan() {
    if (!scan) return;
    scan.stop = true; scan.stream?.getTracks().forEach(t => t.stop());
    sheet?.querySelector("#scanBox")?.replaceChildren(); scan = null;
  }
  async function startScan() {
    stopScan();
    const box = sheet.querySelector("#scanBox");
    box.innerHTML = `<div class="scan"><video playsinline muted></video><i></i></div>
      <div class="pp-note" id="scanMsg">把另一台裝置上的同步 QR 碼放進框裡…</div>
      <button class="pp-btn" data-bk="scanStop">取消掃描</button>`;
    const video = box.querySelector("video"), msg = box.querySelector("#scanMsg");
    const me = scan = { stop: false, stream: null };
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("這個瀏覽器不支援網頁開相機");
      me.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (me.stop) return me.stream.getTracks().forEach(t => t.stop());
      video.srcObject = me.stream; await video.play();
      let detect;
      if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats?.())?.includes("qr_code")) {
        const bd = new BarcodeDetector({ formats: ["qr_code"] });
        detect = async () => (await bd.detect(video))[0]?.rawValue;
      } else {
        const jsQR = await loadJsQR(), cv = document.createElement("canvas"), cx = cv.getContext("2d", { willReadFrequently: true });
        detect = async () => {
          const w = video.videoWidth, h = video.videoHeight; if (!w) return null;
          const k = Math.min(1, 1000 / Math.max(w, h)); cv.width = w * k; cv.height = h * k;
          cx.drawImage(video, 0, 0, cv.width, cv.height);
          return jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: "dontInvert" })?.data;
        };
      }
      while (!me.stop) {
        let text = null; try { text = await detect(); } catch {}
        const m = text && /#sync=([01]\.[\w-]+)/.exec(text);
        if (m) { navigator.vibrate?.(80); stopScan(); return applyCode(m[1]); }
        const p = text && PART_RE.exec(text);
        if (p) {
          const r = addPart(p);
          if (typeof r === "string") { navigator.vibrate?.(80); stopScan(); return applyCode(r); }
          if (msg.dataset.last !== p[2]) { navigator.vibrate?.(30); msg.dataset.last = p[2]; }
          msg.textContent = `已掃到 ${r.got}／${r.n} 張，繼續對準（會自動輪流顯示下一張）…`;
          await sleep(150); continue;
        }
        if (text) msg.textContent = "這不是同步用的 QR 碼，請掃描「備份／同步」產生的 QR 碼";
        await sleep(250);
      }
    } catch (e) {
      const denied = /NotAllowed|Permission/i.test(e.name + e.message);
      if (scan === me) { stopScan(); box.innerHTML = `<div class="pp-note err">${denied ? "沒有相機權限：請在瀏覽器網址列左邊的設定允許相機，再按一次掃描。" : esc("無法開啟相機：" + (e.message || e))}</div>`; }
    }
  }
  function exportFile() {
    const data = collect(), now = new Date();
    const notes = (() => { try { return JSON.parse(data.notes || "{}"); } catch { return {}; } })();
    const plans = (() => { try { return JSON.parse(data.plans || "{}"); } catch { return {}; } })();
    const lines = [`交叉取值 備份　${stamp(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`, "",
      "【筆記】", ...(Object.keys(notes).length ? Object.entries(notes).map(([k, v]) => `■ ${k}\n${v}\n`) : ["（無）"]), "",
      "【自訂止盈止損】", ...(Object.keys(plans).length ? Object.entries(plans).map(([k, p]) => `${k}：止盈 ${p.tp}${p.unit === "%" ? "%" : ""}　止損 ${p.sl}${p.unit === "%" ? "%" : ""}（${p.unit === "%" ? "百分比" : "價差"}）`) : ["（無）"]), "",
      MARK, JSON.stringify({ v: 1, t: now.getTime(), data })];
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `btc-backup-${stamp(now)}.txt`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    lsSet("bkLast", Date.now()); lsSet("bkHash", hash(data)); localStorage.removeItem("bkSnooze");
    hideBanner(); renderSheet();
    uiToast("已匯出備份檔到手機的「下載」資料夾");
  }
  async function importFile(file) {
    try {
      const text = await file.text(), i = text.indexOf(MARK);
      if (i < 0) throw new Error("不是這個網站的備份檔");
      const obj = JSON.parse(text.slice(i + MARK.length).trim());
      if (!obj?.data || typeof obj.data !== "object") throw new Error("備份檔內容不完整");
      // 備份時間：新的備份檔有 t；舊的從第一行「交叉取值 備份　YYYY-MM-DD HH:MM」讀
      const bt = obj.t || (m => m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : null)(text.match(/備份\s+(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/));
      const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? "剛剛" : m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.round(m / 60)} 小時前` : `${Math.round(m / 1440)} 天前`; };
      const fmtT = t => new Date(t).toLocaleString("zh-TW", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
      const myLast = Math.max(0, ...Object.values(lsJSON("orders", {})).map(ordTime), ...Object.values(lsJSON("ordDel", {})).map(v => +v?.at || 0));
      const newer = bt && myLast > bt + 6e4;
      const msg = `${bt ? `備份時間：${fmtT(bt)}（${ago(bt)}）` : "備份時間：不知道（舊格式）"}\n內容：${summary(obj.data)}`
        + (newer ? `\n\n⚠ 這台在備份之後還有操作（最後一次標示我的單：${fmtT(myLast)}）。` : "")
        + `\n\n筆記、止盈止損、交易對等設定會被備份檔覆蓋。\n「我的單」會合併：兩邊的標示都保留，同一單用比較新的。\n前瞻紀錄也會合併，不會變少。`;
      if (!(await uiAsk("📂 用備份檔還原", msg, "還原"))) return;
      const curOrders = lsJSON("orders", {}), curDel = lsJSON("ordDel", {}), curSnap = lsJSON("planSnap", {}), curRes = lsJSON("ordRes", {});
      const curOrd = lsJSON(FWD_ORD, null), curLog = lsJSON(FWD_KEY, []), curStarts = lsJSON("fwdStarts", null), curBars = lsJSON("fwdBars", null);
      for (const k of Object.keys(collect())) localStorage.removeItem(k);
      for (const [k, v] of Object.entries(obj.data)) if (typeof v === "string" && !SKIP.has(k)) localStorage.setItem(k, v);
      // 前瞻紀錄：合併而不是取代；記錄的週期取兩邊的聯集，開始時間取比較早的
      const bkLog = lsJSON(FWD_KEY, []), bkStarts = lsJSON("fwdStarts", null) || {}, bkBars = lsJSON("fwdBars", null) || [];
      lsSet(FWD_KEY, fwdMerge(curLog, bkLog));
      mergeOrdersIn(curOrders, curDel, curSnap, curRes);
      const bkOrd = lsJSON(FWD_ORD, null);                 // 掛單標示紀錄：聯集，開始時間取比較早的
      if (curOrd || bkOrd) lsSet(FWD_ORD, { since: Math.min(curOrd?.since ?? Infinity, bkOrd?.since ?? Infinity), k: { ...(bkOrd?.k || {}), ...(curOrd?.k || {}) } });
      const st = { ...bkStarts }; for (const [b, t] of Object.entries(curStarts || {})) st[b] = st[b] ? Math.min(st[b], t) : t;
      if (curStarts || Object.keys(bkStarts).length) lsSet("fwdStarts", st);
      if (curBars || bkBars.length) lsSet("fwdBars", [...new Set([...(curBars || []), ...bkBars])]);
      lsSet("bkHash", hash(collect())); lsSet("bkLast", Date.now());
      await uiTell("✅ 已還原", "頁面將重新載入。", "重新載入"); location.reload();
    } catch (e) { uiTell("⚠ 還原失敗", e.message); }
  }
  // 提醒：超過設定天數、且資料有變動才提醒；「稍後」延後一天
  function due() {
    const n = every(); if (!n) return false;
    const data = collect(); if (!Object.keys(data).length || hash(data) === lsJSON("bkHash", "")) return false;
    if (Date.now() < lsJSON("bkSnooze", 0)) return false;
    return Date.now() - lsJSON("bkLast", 0) >= n * DAY;
  }
  function hideBanner() { document.getElementById("bkBanner")?.remove(); }
  function check() {
    if (!due()) return hideBanner();
    if (document.getElementById("bkBanner")) return;
    const days = Math.floor((Date.now() - lsJSON("bkLast", 0)) / DAY);
    const b = document.createElement("div"); b.id = "bkBanner"; b.className = "bk-banner";
    b.innerHTML = `<span>💾 已 ${days} 天沒備份筆記與設定</span>
      <button data-bk="export" class="ok">立即備份</button><button data-bk="later">稍後</button>`;
    b.addEventListener("click", e => {
      const k = e.target.closest("[data-bk]")?.dataset.bk;
      if (k === "export") exportFile();
      if (k === "later") { lsSet("bkSnooze", Date.now() + DAY); hideBanner(); }
    });
    document.querySelector("main")?.prepend(b);
  }
  function renderSheet() {
    if (!sheet || sheet.hidden) return;
    const last = lsJSON("bkLast", 0), n = every();
    sheet.querySelector("#bkInfo").textContent = last ? `上次備份：${new Date(last).toLocaleString("zh-TW", { hour12: false })}` : "還沒有備份過";
    sheet.querySelectorAll("[data-every]").forEach(b => b.setAttribute("aria-pressed", +b.dataset.every === n));
  }
  function open() {
    if (!sheet) {
      sheet = document.createElement("div"); sheet.className = "pp-mask"; sheet.hidden = true;
      sheet.innerHTML = `<div class="pp-sheet" role="dialog" aria-modal="true" aria-label="備份與還原">
        <div class="pp-head"><h2>備份與同步</h2><button class="pp-btn primary" data-bk="close">完成</button></div>
        <h3>📱 手機 ⇄ 電腦同步</h3>
        <div class="sync-btns"><button class="pp-btn primary" data-bk="sync">產生 QR 碼<small>給另一台掃</small></button>
          <button class="pp-btn primary" data-bk="scan">📷 掃描 QR 碼<small>從另一台匯入</small></button></div>
        <div id="scanBox"></div>
        <div id="syncBox"></div>
        <h3>💾 備份檔</h3>
        <div class="pp-note">筆記、止盈止損、交易對清單、K 線顏色等都存在這支手機的瀏覽器裡。匯出會在手機「下載」資料夾產生一個文字檔，可用記事本打開；資料不見或換手機時用「匯入」還原。</div>
        <button class="pp-btn primary" data-bk="export">💾 匯出備份檔</button>
        <button class="pp-btn" data-bk="import">📂 匯入還原（選擇備份檔）</button>
        <input type="file" id="bkFile" accept=".txt,text/plain" hidden>
        <div class="pp-note" id="bkInfo"></div>
        <h3>提醒備份（打開網頁時，資料有變動且超過天數）</h3>
        <div class="pp-seg">${[[1, "每天"], [3, "3 天"], [7, "7 天"], [0, "不提醒"]].map(([d, t]) => `<button data-every="${d}" aria-pressed="false">${t}</button>`).join("")}</div>
        <div class="pp-note">提醒時按一下「立即備份」即可。瀏覽器不允許網頁在沒有按按鈕的情況下自動存檔。</div>
      </div>`;
      document.body.appendChild(sheet);
      sheet.addEventListener("click", e => {
        if (e.target === sheet || e.target.closest('[data-bk="close"]')) { stopScan(); sheet.hidden = true; document.documentElement.classList.remove("pp-lock"); return; }
        const k = e.target.closest("[data-bk]")?.dataset.bk;
        if (k === "export") return exportFile();
        if (k === "import") return sheet.querySelector("#bkFile").click();
        if (k === "sync") { stopScan(); return makeSync(); }
        if (k === "qpPrev" || k === "qpNext") { qrPlay(false); return qrShow(+sheet.querySelector("#syncBox").dataset.qp + (k === "qpNext" ? 1 : -1)); }
        if (k === "qpPlay") return qrPlay(!qrTimer);
        if (k === "scan") { clearInterval(qrTimer); const sb = sheet.querySelector("#syncBox"); sb.innerHTML = ""; delete sb.dataset.qn; return startScan(); }
        if (k === "scanStop") return stopScan();
        if (k === "copy") return copySync();
        if (k === "share") return shareSync();
        const ev = e.target.closest("[data-every]");
        if (ev) { lsSet("bkEvery", +ev.dataset.every); renderSheet(); check(); }
      });
      sheet.querySelector("#bkFile").addEventListener("change", e => { const f = e.target.files[0]; e.target.value = ""; if (f) importFile(f); });
    }
    clearInterval(qrTimer); sheet.querySelector("#syncBox").innerHTML = ""; delete sheet.querySelector("#syncBox").dataset.url; delete sheet.querySelector("#syncBox").dataset.qn;
    sheet.hidden = false; document.documentElement.classList.add("pp-lock"); renderSheet();
  }
  function init() {
    if (!lsJSON("bkLast", 0)) lsSet("bkLast", Date.now());   // 第一次使用：從今天開始算，不馬上提醒
    receive(); window.addEventListener("hashchange", receive);
    setTimeout(check, 1500);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
  }
  return { open, init, exportFile, check };
})();

// ==SCORE-BEGIN== 由研究程式產生（gen_score.py），請勿手改
const SCORE = { updated: "2026-12-21", since: 2023, k1: true, data: {"BTC-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[229,-0.021,-0.3,0.52,2023,[0.22,-0.25,-0.14,0.07],7,24.7,26,-0.07],"1/1.5":[219,-0.034,-0.4,0.61,2023,[0.13,-0.41,-0.12,0.28],6,36.2,24,0.11],"1/1.8":[217,-0.015,-0.2,0.66,2023,[0.15,-0.37,-0.09,0.26],5,33.4,24,0.13],"1/2":[215,-0.065,-0.7,0.67,2023,[0.09,-0.38,-0.18,0.21],5,40.4,24,0.07],"1/2.5":[209,-0.147,-1.3,0.69,2023,[0.02,-0.58,-0.32,0.31],5,59.0,24,0.22],"1.5/1":[222,0.065,0.8,0.45,2023,[0.33,-0.36,0.09,0.18],7,21.4,25,-0.08],"1.5/1.5":[207,0.026,0.2,0.53,2023,[0.23,-0.6,0.02,0.53],6,34.8,23,0.26],"1.5/1.8":[202,0.096,0.8,0.59,2023,[0.2,-0.41,0.15,0.51],5,24.7,23,0.29],"1.5/2":[199,0.047,0.4,0.6,2023,[0.12,-0.39,0.04,0.45],5,26.2,23,0.22],"1.5/2.5":[191,0.036,0.3,0.65,2023,[0.03,-0.44,-0.02,0.58],5,30.3,23,0.4],"2/1":[219,0.144,1.4,0.41,2023,[0.46,-0.38,0.11,0.37],7,22.7,25,0.12],"2/1.5":[200,0.144,1.1,0.49,2023,[0.42,-0.61,0.14,0.72],6,35.8,23,0.41],"2/1.8":[191,0.161,1.2,0.53,2023,[0.37,-0.49,0.16,0.67],5,29.4,23,0.45],"2/2":[188,0.168,1.1,0.56,2023,[0.29,-0.39,0.17,0.67],5,27.6,22,0.48],"2/2.5":[180,0.161,1.0,0.61,2023,[0.19,-0.52,0.18,0.82],4,30.3,22,0.72],"2.5/1":[211,0.182,1.5,0.36,2023,[0.65,-0.44,0.01,0.47],12,27.0,25,0.18],"2.5/1.5":[187,0.224,1.5,0.45,2023,[0.55,-0.63,0.08,0.93],6,34.5,22,0.61],"2.5/1.8":[176,0.255,1.5,0.49,2023,[0.55,-0.51,0.1,0.87],5,27.8,22,0.68],"2.5/2":[172,0.26,1.5,0.52,2023,[0.46,-0.41,0.05,0.94],5,29.7,20,0.86],"2.5/2.5":[161,0.26,1.3,0.57,2023,[0.44,-0.58,-0.07,1.13],5,32.0,20,1.19],"3/1":[202,0.086,0.7,0.29,2023,[0.43,-0.42,-0.04,0.39],12,27.8,24,0.42],"3/1.5":[173,0.14,0.8,0.38,2023,[0.27,-0.58,0.04,0.96],8,33.5,21,1.01],"3/1.8":[162,0.14,0.7,0.42,2023,[0.35,-0.42,-0.09,0.77],8,32.9,21,0.88],"3/2":[156,0.138,0.7,0.44,2023,[0.3,-0.41,-0.11,0.83],7,32.3,19,1.1],"3/2.5":[142,0.102,0.4,0.49,2023,[0.26,-0.75,-0.27,1.06],6,40.5,19,1.5],"2.5/3":[140,0.196,0.8,0.59,2023,[0.21,-0.08,-0.42,0.92],4,23.1,16,1.07],"2.5/3.5":[132,0.027,0.1,0.6,2023,[-0.03,-0.19,-0.46,0.68],4,32.0,14,0.73],"3/3":[121,0.005,0.0,0.51,2023,[-0.16,-0.36,-0.58,0.94],5,35.2,15,1.34],"3/3.5":[113,-0.175,-0.6,0.52,2023,[-0.53,-0.55,-0.32,0.7],4,46.2,13,1.45],"3.5/2.5":[130,0.104,0.4,0.45,2023,[0.24,-1.04,-0.13,1.27],6,45.2,19,1.87],"3.5/3":[108,-0.002,-0.0,0.47,2023,[-0.29,-0.69,-0.48,1.27],5,48.1,14,2.05],"3.5/3.5":[102,-0.208,-0.6,0.48,2023,[-0.32,-1.16,-0.78,1.19],5,68.9,12,2.28],"4/2.5":[119,0.046,0.2,0.4,2023,[0.68,-1.25,-0.08,1.02],9,48.6,12,1.77],"4/3":[97,-0.116,-0.3,0.42,2023,[0.29,-0.91,-0.5,0.72],5,41.9,8,1.31],"4/3.5":[91,-0.36,-0.9,0.43,2023,[0.33,-1.48,-0.81,0.52],5,66.2,6,1.44],"2/3":[163,0.191,1.0,0.65,2023,[0.12,-0.06,0.1,0.6],3,15.1,21,0.51],"2.5/2.2":[166,0.309,1.7,0.55,2023,[0.49,-0.42,0.01,1.1],5,29.1,20,1.03],"2.5/2.3":[164,0.267,1.4,0.55,2023,[0.45,-0.5,-0.04,1.07],5,29.8,20,1.0],"2.5/2.4":[162,0.256,1.3,0.56,2023,[0.41,-0.52,-0.02,1.04],5,28.5,20,0.97],"2.5/2.7":[157,0.282,1.4,0.59,2023,[0.47,-0.38,-0.25,1.08],5,30.6,20,1.15]}},"BTC-USDT-SWAP|2H|30":{"from":"2023-01","c":{"1/1":[183,0.104,1.4,0.58,2023,[0.15,0.0,0.26,-0.02],7,9.2,20,-0.17],"1/1.5":[182,0.06,0.7,0.65,2023,[0.12,-0.11,0.32,-0.13],7,15.4,20,-0.32],"1/1.8":[181,-0.004,-0.0,0.66,2023,[0.08,-0.24,0.31,-0.21],7,19.9,19,-0.39],"1/2":[181,-0.004,-0.0,0.69,2023,[0.01,-0.11,0.26,-0.22],5,15.8,19,-0.33],"1/2.5":[178,0.08,0.7,0.75,2023,[0.1,0.05,0.3,-0.16],3,11.9,18,-0.03],"1.5/1":[181,0.159,1.7,0.49,2023,[0.27,0.02,0.24,0.05],7,10.4,20,-0.08],"1.5/1.5":[178,0.085,0.7,0.55,2023,[0.24,-0.11,0.18,-0.03],7,17.3,19,-0.15],"1.5/1.8":[175,0.039,0.3,0.58,2023,[0.18,-0.26,0.26,-0.08],7,23.0,17,-0.32],"1.5/2":[173,0.02,0.1,0.6,2023,[0.12,-0.28,0.27,-0.08],6,24.7,17,-0.22],"1.5/2.5":[167,0.099,0.7,0.66,2023,[0.19,-0.1,0.27,-0.01],4,20.7,16,-0.06],"2/1":[179,0.199,1.8,0.42,2023,[0.35,0.17,0.32,-0.11],7,9.8,20,-0.49],"2/1.5":[173,0.129,0.9,0.49,2023,[0.31,0.09,0.18,-0.14],7,12.6,19,-0.48],"2/1.8":[168,0.007,0.0,0.49,2023,[0.17,-0.07,0.13,-0.29],7,18.4,17,-0.76],"2/2":[166,-0.046,-0.3,0.51,2023,[0.09,-0.07,0.14,-0.41],6,24.5,17,-0.91],"2/2.5":[159,0.125,0.7,0.6,2023,[0.38,0.16,0.11,-0.25],4,22.5,16,-0.61],"2.5/1":[178,0.14,1.1,0.35,2023,[0.32,0.12,0.26,-0.21],11,12.9,20,-0.57],"2.5/1.5":[170,0.024,0.2,0.4,2023,[0.28,-0.04,0.0,-0.25],9,23.8,19,-0.53],"2.5/1.8":[164,-0.092,-0.5,0.41,2023,[0.16,-0.22,0.04,-0.45],8,33.4,17,-0.87],"2.5/2":[160,-0.162,-0.9,0.42,2023,[-0.0,-0.18,0.05,-0.58],6,34.0,17,-1.03],"2.5/2.5":[152,-0.037,-0.2,0.51,2023,[0.31,0.0,0.0,-0.58],5,39.3,16,-1.02],"3/1":[174,0.183,1.3,0.32,2023,[0.33,0.19,0.35,-0.19],11,12.4,20,-0.49],"3/1.5":[162,0.089,0.5,0.37,2023,[0.39,-0.16,0.08,-0.04],9,18.9,19,-0.4],"3/1.8":[157,-0.043,-0.2,0.38,2023,[0.27,-0.37,0.12,-0.28],8,24.3,17,-0.76],"3/2":[154,-0.063,-0.3,0.4,2023,[0.26,-0.32,0.15,-0.41],6,25.1,17,-0.91],"3/2.5":[145,0.084,0.4,0.48,2023,[0.65,-0.15,0.1,-0.38],5,26.8,16,-0.86],"2.5/3":[148,-0.17,-0.7,0.53,2023,[0.09,-0.24,0.1,-0.72],5,47.3,16,-1.02],"2.5/3.5":[139,-0.025,-0.1,0.59,2023,[0.14,-0.17,0.37,-0.48],4,32.9,14,-0.14],"3/3":[141,-0.049,-0.2,0.5,2023,[0.45,-0.45,0.21,-0.5],4,33.4,16,-0.83],"3/3.5":[131,0.056,0.2,0.56,2023,[0.5,-0.43,0.47,-0.42],4,23.4,14,-0.32],"3.5/2.5":[140,0.084,0.3,0.44,2023,[0.43,-0.1,0.17,-0.21],5,24.4,16,-0.71],"3.5/3":[135,-0.087,-0.3,0.46,2023,[0.18,-0.44,0.18,-0.32],4,32.2,16,-0.64],"3.5/3.5":[123,-0.041,-0.1,0.5,2023,[0.52,-0.44,0.18,-0.54],4,40.1,13,-0.88],"4/2.5":[131,0.054,0.2,0.4,2023,[0.18,0.27,0.38,-0.61],5,36.0,17,-0.67],"4/3":[126,-0.13,-0.4,0.42,2023,[-0.1,-0.04,0.43,-0.75],5,40.5,17,-0.61],"4/3.5":[113,-0.188,-0.5,0.45,2023,[0.18,-0.09,0.33,-1.08],5,49.0,14,-0.9],"2/3":[155,0.034,0.2,0.62,2023,[0.2,-0.01,0.23,-0.35],4,29.6,16,-0.57],"2.5/2.2":[158,-0.101,-0.5,0.46,2023,[-0.02,-0.11,0.15,-0.45],6,33.3,17,-0.9],"2.5/2.3":[156,-0.126,-0.6,0.47,2023,[0.03,-0.1,0.1,-0.59],6,38.8,16,-1.19],"2.5/2.4":[154,-0.052,-0.3,0.49,2023,[0.19,-0.02,0.05,-0.52],5,34.1,16,-0.95],"2.5/2.7":[151,-0.048,-0.2,0.52,2023,[0.22,-0.09,0.14,-0.55],5,36.3,16,-0.83]}},"ETH-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[213,0.012,0.2,0.54,2023,[0.21,-0.05,-0.05,-0.07],7,14.1,30,-0.14],"1/1.5":[207,-0.017,-0.2,0.62,2023,[0.24,-0.12,-0.11,-0.07],5,23.0,27,0.01],"1/1.8":[203,-0.054,-0.6,0.65,2023,[0.16,-0.14,-0.13,-0.1],5,25.8,27,0.01],"1/2":[200,-0.035,-0.3,0.68,2023,[0.15,-0.1,-0.12,-0.06],3,24.4,26,0.14],"1/2.5":[196,-0.039,-0.3,0.72,2023,[0.14,-0.23,-0.09,0.05],3,25.2,25,0.25],"1.5/1":[203,0.098,1.1,0.47,2023,[0.1,0.13,0.13,0.02],7,7.7,28,-0.09],"1.5/1.5":[194,0.056,0.5,0.54,2023,[-0.01,0.12,0.02,0.1],4,12.0,26,0.17],"1.5/1.8":[189,0.056,0.5,0.58,2023,[-0.14,0.13,0.07,0.16],4,14.0,26,0.3],"1.5/2":[185,0.055,0.4,0.61,2023,[-0.15,0.05,0.09,0.22],4,14.8,25,0.46],"1.5/2.5":[179,0.054,0.4,0.65,2023,[-0.03,-0.09,0.08,0.27],4,16.7,24,0.61],"2/1":[198,0.167,1.6,0.41,2023,[0.19,0.21,0.23,0.03],8,8.8,27,-0.08],"2/1.5":[185,0.151,1.2,0.49,2023,[0.14,0.14,0.18,0.14],6,11.0,23,0.1],"2/1.8":[178,0.16,1.1,0.53,2023,[0.03,0.16,0.22,0.22],5,11.1,23,0.28],"2/2":[173,0.2,1.3,0.57,2023,[0.09,0.07,0.25,0.4],5,10.9,22,0.67],"2/2.5":[164,0.18,1.0,0.61,2023,[0.19,-0.1,0.15,0.52],4,14.9,22,0.92],"2.5/1":[194,0.258,2.1,0.38,2023,[0.26,0.09,0.44,0.22],10,11.0,27,0.09],"2.5/1.5":[179,0.237,1.6,0.45,2023,[0.25,0.1,0.35,0.23],5,10.3,22,0.25],"2.5/1.8":[172,0.255,1.5,0.49,2023,[0.22,0.03,0.41,0.34],5,13.5,22,0.48],"2.5/2":[167,0.33,1.9,0.53,2023,[0.31,0.02,0.45,0.54],5,15.7,21,0.94],"2.5/2.5":[157,0.333,1.7,0.58,2023,[0.47,-0.2,0.46,0.63],5,21.2,21,1.01],"3/1":[192,0.274,2.0,0.34,2023,[0.37,-0.06,0.54,0.22],10,14.6,27,0.25],"3/1.5":[175,0.276,1.6,0.41,2023,[0.31,0.07,0.46,0.22],7,14.0,22,0.47],"3/1.8":[168,0.327,1.7,0.46,2023,[0.27,0.12,0.53,0.34],7,14.8,22,0.75],"3/2":[161,0.351,1.8,0.48,2023,[0.36,0.05,0.58,0.36],5,17.6,20,0.94],"3/2.5":[148,0.368,1.6,0.53,2023,[0.53,-0.13,0.61,0.42],6,20.1,20,1.01],"2.5/3":[148,0.244,1.1,0.6,2023,[0.35,-0.03,0.28,0.39],3,15.7,20,0.79],"2.5/3.5":[141,0.225,0.9,0.63,2023,[-0.01,-0.09,0.35,0.62],3,20.2,18,0.78],"3/3":[141,0.295,1.2,0.56,2023,[0.36,0.19,0.34,0.29],4,19.2,19,0.73],"3/3.5":[134,0.316,1.1,0.6,2023,[0.18,-0.04,0.62,0.42],4,20.6,16,0.5],"3.5/2.5":[143,0.366,1.4,0.49,2023,[0.53,0.09,0.5,0.34],7,19.9,20,1.04],"3.5/3":[135,0.35,1.2,0.53,2023,[0.57,0.46,0.26,0.18],4,18.8,19,0.7],"3.5/3.5":[124,0.329,1.0,0.56,2023,[0.25,0.23,0.52,0.27],4,21.9,16,0.37],"4/2.5":[137,0.465,1.7,0.47,2023,[0.68,0.21,0.68,0.27],7,22.0,18,1.04],"4/3":[126,0.542,1.7,0.52,2023,[0.85,0.65,0.43,0.31],4,16.9,16,0.87],"4/3.5":[112,0.45,1.3,0.54,2023,[0.56,0.42,0.5,0.33],4,17.3,13,0.47],"2/3":[156,0.079,0.4,0.63,2023,[0.12,-0.06,-0.02,0.32],3,17.9,21,0.76],"2.5/2.2":[166,0.309,1.7,0.55,2023,[0.53,-0.15,0.42,0.46],5,17.9,21,0.87],"2.5/2.3":[163,0.313,1.7,0.56,2023,[0.52,-0.15,0.38,0.54],5,19.0,21,1.07],"2.5/2.4":[160,0.352,1.8,0.57,2023,[0.51,-0.2,0.54,0.58],5,20.1,21,1.04],"2.5/2.7":[154,0.24,1.1,0.58,2023,[0.23,-0.1,0.33,0.51],4,21.9,20,0.88]}},"ETH-USDT-SWAP|2H|30":{"from":"2022-12","c":{"1/1":[157,0.068,0.8,0.57,2023,[-0.05,-0.04,0.2,0.17],6,11.9,22,0.3],"1/1.5":[156,0.107,1.1,0.67,2023,[-0.11,0.2,0.29,0.08],6,10.9,21,0.23],"1/1.8":[154,0.161,1.6,0.72,2023,[-0.13,0.19,0.5,0.13],6,15.1,21,0.28],"1/2":[153,0.18,1.7,0.75,2023,[-0.01,0.13,0.46,0.15],5,16.4,21,0.23],"1/2.5":[151,0.206,1.7,0.79,2023,[0.0,0.19,0.48,0.17],5,19.3,19,0.4],"1.5/1":[152,0.146,1.4,0.49,2023,[-0.01,0.08,0.28,0.25],6,8.1,21,0.36],"1.5/1.5":[148,0.199,1.6,0.59,2023,[-0.11,0.35,0.44,0.14],6,9.7,20,0.24],"1.5/1.8":[146,0.263,2.0,0.64,2023,[-0.13,0.34,0.69,0.19],6,12.7,20,0.28],"1.5/2":[145,0.282,2.0,0.67,2023,[-0.08,0.37,0.65,0.21],5,13.9,20,0.21],"1.5/2.5":[144,0.389,2.6,0.74,2023,[0.14,0.45,0.65,0.33],5,15.8,19,0.61],"2/1":[151,0.136,1.1,0.4,2023,[-0.16,0.14,0.31,0.27],6,12.1,21,0.5],"2/1.5":[147,0.241,1.6,0.52,2023,[-0.19,0.38,0.58,0.23],6,13.3,20,0.54],"2/1.8":[145,0.31,1.9,0.57,2023,[-0.23,0.35,0.86,0.29],6,15.0,20,0.61],"2/2":[144,0.325,2.0,0.6,2023,[-0.18,0.38,0.8,0.31],5,13.6,20,0.54],"2/2.5":[141,0.44,2.4,0.67,2023,[0.08,0.44,0.79,0.44],4,14.2,19,1.0],"2.5/1":[150,0.015,0.1,0.31,2023,[-0.1,-0.04,-0.01,0.21],8,12.6,21,0.43],"2.5/1.5":[146,0.208,1.2,0.45,2023,[-0.1,0.32,0.26,0.38],8,13.4,20,0.63],"2.5/1.8":[143,0.295,1.6,0.5,2023,[-0.2,0.4,0.66,0.34],9,21.9,20,0.72],"2.5/2":[142,0.308,1.6,0.53,2023,[-0.15,0.43,0.58,0.36],9,22.0,20,0.64],"2.5/2.5":[139,0.421,2.0,0.6,2023,[0.16,0.49,0.53,0.49],6,21.4,19,1.13],"3/1":[150,0.091,0.6,0.29,2023,[0.05,0.11,0.14,0.08],9,9.9,21,0.25],"3/1.5":[144,0.205,1.1,0.4,2023,[-0.33,0.43,0.48,0.25],10,20.9,20,0.45],"3/1.8":[141,0.34,1.7,0.46,2023,[-0.23,0.46,0.96,0.2],9,19.4,20,0.53],"3/2":[140,0.358,1.7,0.49,2023,[-0.17,0.5,0.88,0.22],9,20.5,20,0.43],"3/2.5":[137,0.525,2.2,0.56,2023,[0.18,0.74,0.83,0.33],6,19.7,19,0.91],"2.5/3":[137,0.147,0.6,0.58,2023,[-0.32,0.3,0.33,0.24],7,30.5,18,0.92],"2.5/3.5":[132,-0.065,-0.2,0.58,2023,[-0.77,0.26,0.14,0.04],7,37.6,18,0.78],"3/3":[134,0.247,0.9,0.55,2023,[-0.27,0.54,0.64,0.02],7,28.5,18,0.6],"3/3.5":[129,0.011,0.0,0.55,2023,[-0.66,0.42,0.45,-0.23],7,33.5,18,0.41],"3.5/2.5":[135,0.542,2.1,0.52,2023,[0.43,0.79,0.79,0.17],6,18.2,18,0.77],"3.5/3":[129,0.307,1.1,0.52,2023,[0.07,0.57,0.79,-0.21],6,23.7,17,0.37],"3.5/3.5":[123,0.073,0.2,0.52,2023,[-0.32,0.4,0.73,-0.49],6,30.3,17,0.14],"4/2.5":[132,0.531,1.9,0.48,2023,[0.57,0.68,0.87,-0.02],7,20.6,17,0.49],"4/3":[126,0.43,1.4,0.5,2023,[0.18,0.85,0.87,-0.23],7,27.6,16,0.43],"4/3.5":[120,0.18,0.5,0.5,2023,[-0.24,0.68,0.79,-0.53],7,34.6,16,0.18],"2/3":[138,0.273,1.3,0.67,2023,[-0.25,0.27,0.66,0.37],4,19.7,18,1.12],"2.5/2.2":[140,0.386,1.9,0.56,2023,[-0.06,0.48,0.5,0.61],8,22.5,19,1.21],"2.5/2.3":[140,0.412,2.0,0.58,2023,[0.03,0.43,0.6,0.57],7,21.4,19,1.18],"2.5/2.4":[139,0.426,2.1,0.59,2023,[0.21,0.39,0.56,0.53],6,20.2,19,1.15],"2.5/2.7":[140,0.318,1.5,0.59,2023,[-0.02,0.41,0.45,0.41],7,26.6,19,1.08]}},"SOL-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[173,0.079,1.0,0.57,2023,[-0.18,0.21,0.18,0.08],6,12.9,28,0.37],"1/1.5":[173,0.087,0.9,0.66,2023,[-0.11,0.15,0.29,0.01],6,18.9,28,0.5],"1/1.8":[173,0.1,1.0,0.7,2023,[0.01,0.19,0.28,-0.05],6,22.6,28,0.45],"1/2":[172,0.088,0.8,0.72,2023,[0.02,0.21,0.23,-0.08],5,26.8,27,0.51],"1/2.5":[172,0.091,0.8,0.76,2023,[0.07,0.09,0.28,-0.05],4,19.5,27,0.43],"1.5/1":[171,0.113,1.1,0.47,2023,[-0.15,0.34,0.12,0.11],11,17.3,28,0.55],"1.5/1.5":[170,0.164,1.4,0.58,2023,[-0.03,0.34,0.22,0.11],9,19.4,28,0.59],"1.5/1.8":[170,0.215,1.7,0.63,2023,[0.02,0.48,0.26,0.1],9,18.9,28,0.5],"1.5/2":[168,0.252,1.9,0.66,2023,[0.04,0.57,0.27,0.13],6,20.7,27,0.67],"1.5/2.5":[165,0.23,1.6,0.7,2023,[0.15,0.42,0.27,0.11],4,18.7,27,0.56],"2/1":[169,0.204,1.7,0.43,2023,[-0.05,0.39,0.07,0.34],11,13.4,27,0.83],"2/1.5":[165,0.256,1.8,0.52,2023,[0.13,0.48,0.0,0.36],9,18.1,26,1.0],"2/1.8":[164,0.289,1.9,0.57,2023,[0.09,0.64,-0.07,0.43],9,17.1,26,0.92],"2/2":[163,0.291,1.9,0.59,2023,[0.1,0.64,-0.07,0.44],6,20.9,26,1.02],"2/2.5":[159,0.239,1.4,0.62,2023,[0.22,0.52,-0.14,0.34],4,25.2,26,0.91],"2.5/1":[168,0.193,1.5,0.36,2023,[-0.08,0.2,0.03,0.51],11,14.9,27,1.01],"2.5/1.5":[163,0.293,1.8,0.47,2023,[0.31,0.18,0.07,0.55],8,16.1,26,1.21],"2.5/1.8":[162,0.334,1.9,0.51,2023,[0.28,0.33,0.11,0.55],8,15.2,26,1.12],"2.5/2":[161,0.392,2.2,0.55,2023,[0.31,0.41,0.24,0.56],6,18.4,26,1.23],"2.5/2.5":[156,0.319,1.6,0.58,2023,[0.47,0.2,0.14,0.46],6,20.7,26,1.1],"3/1":[164,0.113,0.8,0.3,2023,[-0.06,0.12,-0.11,0.42],13,16.4,24,0.93],"3/1.5":[156,0.271,1.5,0.41,2023,[0.41,0.22,-0.16,0.58],12,24.6,21,1.44],"3/1.8":[154,0.278,1.4,0.45,2023,[0.24,0.41,-0.06,0.47],8,27.8,21,1.34],"3/2":[153,0.347,1.7,0.48,2023,[0.28,0.49,0.09,0.49],8,30.1,21,1.51],"3/2.5":[149,0.348,1.5,0.53,2023,[0.43,0.47,0.1,0.37],6,36.9,21,1.37],"2.5/3":[151,0.251,1.1,0.6,2023,[0.2,0.21,0.08,0.45],5,18.4,26,0.96],"2.5/3.5":[146,0.426,1.8,0.66,2023,[0.73,0.17,0.21,0.62],5,20.3,26,1.06],"3/3":[143,0.29,1.1,0.56,2023,[0.12,0.5,0.12,0.36],5,33.2,21,1.23],"3/3.5":[137,0.47,1.7,0.62,2023,[0.62,0.48,0.29,0.5],5,32.5,21,1.4],"3.5/2.5":[145,0.493,2.0,0.51,2023,[0.71,0.51,0.34,0.43],6,30.4,20,1.04],"3.5/3":[138,0.37,1.3,0.53,2023,[0.38,0.54,0.29,0.26],5,36.0,20,0.84],"3.5/3.5":[132,0.572,1.9,0.59,2023,[0.94,0.52,0.5,0.41],5,34.4,20,0.99],"4/2.5":[140,0.493,1.8,0.47,2023,[0.88,0.24,0.68,0.24],6,37.0,18,1.04],"4/3":[133,0.403,1.3,0.5,2023,[0.54,0.23,0.67,0.23],6,37.0,18,0.82],"4/3.5":[127,0.567,1.7,0.55,2023,[0.99,0.18,0.68,0.52],6,35.3,17,1.29],"2/3":[154,0.12,0.6,0.64,2023,[-0.03,0.32,-0.23,0.35],4,24.7,26,0.79],"2.5/2.2":[160,0.377,2.0,0.56,2023,[0.58,0.32,0.14,0.48],6,23.2,26,1.18],"2.5/2.3":[158,0.399,2.1,0.58,2023,[0.55,0.27,0.23,0.54],6,15.9,26,1.15],"2.5/2.4":[157,0.375,1.9,0.58,2023,[0.51,0.3,0.18,0.5],6,18.2,26,1.12],"2.5/2.7":[153,0.225,1.1,0.58,2023,[0.32,0.11,0.12,0.33],6,25.4,26,1.04]}},"SOL-USDT-SWAP|2H|30":{"from":"2023-02","c":{"1/1":[140,0.048,0.5,0.56,2023,[-0.04,-0.04,0.32,-0.02],6,9.1,25,-0.11],"1/1.5":[140,0.009,0.1,0.63,2023,[-0.28,-0.01,0.4,-0.06],5,11.2,25,-0.17],"1/1.8":[140,0.061,0.5,0.69,2023,[-0.15,-0.04,0.42,0.03],4,11.1,25,0.04],"1/2":[140,0.129,1.1,0.73,2023,[-0.13,0.05,0.39,0.19],3,8.8,25,0.23],"1/2.5":[140,0.045,0.3,0.74,2023,[-0.19,-0.0,0.29,0.07],3,14.2,25,0.11],"1.5/1":[140,0.125,1.2,0.48,2023,[0.06,0.01,0.26,0.18],7,11.1,25,0.13],"1.5/1.5":[140,0.105,0.8,0.56,2023,[-0.22,0.05,0.41,0.16],5,10.0,25,0.11],"1.5/1.8":[139,0.179,1.3,0.62,2023,[-0.06,0.01,0.48,0.28],4,10.5,25,0.38],"1.5/2":[138,0.222,1.5,0.65,2023,[-0.03,0.11,0.43,0.36],4,10.1,24,0.57],"1.5/2.5":[138,0.077,0.5,0.66,2023,[-0.24,0.03,0.28,0.21],4,16.0,24,0.45],"2/1":[139,0.243,1.9,0.44,2023,[0.28,0.06,0.38,0.28],7,10.9,25,0.25],"2/1.5":[139,0.27,1.8,0.53,2023,[0.01,0.13,0.47,0.45],5,10.8,25,0.39],"2/1.8":[138,0.366,2.3,0.59,2023,[0.22,0.08,0.54,0.61],4,9.4,25,0.72],"2/2":[137,0.419,2.5,0.62,2023,[0.26,0.2,0.47,0.71],4,8.7,24,0.94],"2/2.5":[137,0.329,1.8,0.64,2023,[0.05,0.23,0.44,0.56],4,11.6,24,0.82],"2.5/1":[137,0.199,1.4,0.36,2023,[0.16,-0.11,0.62,0.18],10,14.9,24,0.23],"2.5/1.5":[135,0.265,1.5,0.46,2023,[-0.03,-0.13,0.76,0.48],5,12.3,23,0.52],"2.5/1.8":[134,0.41,2.2,0.53,2023,[0.21,-0.2,0.86,0.81],4,11.8,23,0.94],"2.5/2":[134,0.452,2.3,0.56,2023,[0.25,-0.07,0.79,0.86],4,8.7,23,1.07],"2.5/2.5":[134,0.308,1.4,0.57,2023,[0.01,-0.21,0.77,0.68],4,14.2,23,0.92],"3/1":[137,0.234,1.4,0.33,2023,[0.21,-0.09,0.6,0.25],10,13.9,24,0.25],"3/1.5":[134,0.34,1.7,0.43,2023,[0.02,-0.08,0.75,0.68],5,10.1,22,0.68],"3/1.8":[132,0.42,2.0,0.48,2023,[0.29,-0.15,0.85,0.74],4,10.1,21,0.65],"3/2":[132,0.507,2.3,0.52,2023,[0.35,0.15,0.77,0.79],4,8.4,21,0.79],"3/2.5":[132,0.348,1.4,0.53,2023,[0.09,0.03,0.74,0.58],4,11.9,21,0.58],"2.5/3":[134,0.344,1.5,0.62,2023,[0.13,0.14,0.61,0.51],4,19.3,23,0.77],"2.5/3.5":[129,0.346,1.4,0.65,2023,[0.16,-0.04,0.64,0.61],3,19.6,22,0.81],"3/3":[132,0.343,1.3,0.57,2023,[0.03,0.43,0.54,0.36],4,16.2,21,0.36],"3/3.5":[127,0.326,1.1,0.6,2023,[0.02,0.26,0.55,0.45],3,15.3,20,0.34],"3.5/2.5":[130,0.383,1.4,0.49,2023,[0.23,0.09,0.63,0.61],4,13.9,20,0.43],"3.5/3":[130,0.432,1.5,0.54,2023,[0.18,0.73,0.4,0.37],4,13.9,20,0.18],"3.5/3.5":[125,0.41,1.3,0.57,2023,[0.18,0.55,0.4,0.46],3,15.7,19,0.12],"4/2.5":[129,0.451,1.6,0.47,2023,[0.46,0.13,0.68,0.58],5,18.0,19,0.51],"4/3":[129,0.512,1.6,0.51,2023,[0.43,0.82,0.43,0.32],4,19.8,19,0.24],"4/3.5":[124,0.485,1.4,0.54,2023,[0.45,0.62,0.43,0.42],4,20.2,18,0.18],"2/3":[137,0.298,1.5,0.67,2023,[0.16,0.32,0.27,0.4],4,16.1,24,0.69],"2.5/2.2":[134,0.4,2.0,0.57,2023,[0.16,-0.05,0.71,0.79],4,10.7,23,1.01],"2.5/2.3":[134,0.356,1.7,0.57,2023,[0.11,-0.1,0.68,0.75],4,11.7,23,0.98],"2.5/2.4":[134,0.35,1.6,0.57,2023,[0.06,-0.16,0.81,0.72],4,12.8,23,0.95],"2.5/2.7":[134,0.34,1.5,0.6,2023,[0.08,-0.02,0.71,0.61],4,16.0,23,0.86]}},"XRP-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[313,0.118,2.1,0.59,2023,[0.09,0.17,0.11,0.09],6,10.8,45,0.14],"1/1.5":[310,0.209,3.1,0.71,2023,[0.3,0.2,0.13,0.2],4,11.5,43,0.31],"1/1.8":[309,0.201,2.8,0.73,2023,[0.3,0.22,0.11,0.18],4,16.8,42,0.35],"1/2":[305,0.228,3.0,0.76,2023,[0.28,0.34,0.11,0.16],4,16.3,42,0.3],"1/2.5":[299,0.246,3.0,0.8,2023,[0.25,0.36,0.12,0.26],4,18.2,42,0.28],"1.5/1":[308,0.163,2.2,0.49,2023,[0.13,0.21,0.11,0.2],10,12.5,45,0.21],"1.5/1.5":[304,0.282,3.3,0.62,2023,[0.4,0.26,0.15,0.33],5,15.5,43,0.53],"1.5/1.8":[299,0.291,3.1,0.65,2023,[0.43,0.22,0.18,0.34],4,18.3,42,0.66],"1.5/2":[294,0.334,3.5,0.68,2023,[0.5,0.34,0.18,0.32],5,17.9,42,0.61],"1.5/2.5":[286,0.395,3.7,0.74,2023,[0.45,0.36,0.31,0.47],5,16.4,42,0.59],"2/1":[305,0.154,1.8,0.41,2023,[0.08,0.2,0.19,0.13],10,13.9,42,0.21],"2/1.5":[301,0.292,2.9,0.53,2023,[0.39,0.23,0.3,0.26],6,19.4,41,0.57],"2/1.8":[296,0.33,3.0,0.58,2023,[0.47,0.21,0.33,0.31],6,24.3,40,0.8],"2/2":[291,0.369,3.2,0.61,2023,[0.59,0.27,0.34,0.28],6,24.2,40,0.74],"2/2.5":[282,0.375,2.9,0.65,2023,[0.44,0.18,0.36,0.53],6,20.7,40,0.71],"2.5/1":[303,0.216,2.2,0.37,2023,[0.15,0.19,0.22,0.3],10,12.9,42,0.43],"2.5/1.5":[296,0.361,3.1,0.48,2023,[0.43,0.27,0.29,0.46],6,19.5,41,0.88],"2.5/1.8":[289,0.393,3.1,0.53,2023,[0.46,0.25,0.4,0.47],6,22.7,40,1.04],"2.5/2":[283,0.414,3.1,0.55,2023,[0.53,0.34,0.4,0.38],6,27.1,40,0.98],"2.5/2.5":[275,0.418,2.8,0.6,2023,[0.41,0.19,0.42,0.67],6,22.5,40,0.94],"3/1":[301,0.208,1.9,0.32,2023,[0.22,0.08,0.31,0.23],10,11.3,42,0.25],"3/1.5":[292,0.336,2.5,0.42,2023,[0.46,0.18,0.41,0.31],6,15.1,40,0.57],"3/1.8":[284,0.376,2.6,0.47,2023,[0.5,0.2,0.53,0.27],6,18.1,38,0.66],"3/2":[275,0.384,2.5,0.49,2023,[0.57,0.28,0.5,0.16],6,23.1,38,0.56],"3/2.5":[265,0.316,1.9,0.52,2023,[0.43,-0.03,0.5,0.36],8,24.8,38,0.47],"2.5/3":[267,0.44,2.7,0.64,2023,[0.47,0.19,0.37,0.76],6,28.1,40,0.93],"2.5/3.5":[262,0.471,2.7,0.67,2023,[0.72,0.19,0.24,0.77],5,33.0,39,1.06],"3/3":[255,0.37,2.0,0.57,2023,[0.57,-0.07,0.45,0.51],8,26.9,37,0.5],"3/3.5":[247,0.357,1.7,0.6,2023,[0.64,-0.15,0.36,0.57],8,31.2,35,0.71],"3.5/2.5":[255,0.228,1.2,0.47,2023,[0.38,-0.25,0.61,0.12],8,33.9,36,0.26],"3.5/3":[245,0.274,1.3,0.51,2023,[0.53,-0.32,0.57,0.24],8,39.8,35,0.27],"3.5/3.5":[237,0.302,1.3,0.55,2023,[0.7,-0.45,0.46,0.41],8,42.5,33,0.68],"4/2.5":[247,0.295,1.4,0.44,2023,[0.33,-0.09,0.78,0.07],8,32.6,33,0.18],"4/3":[239,0.327,1.4,0.49,2023,[0.49,-0.13,0.74,0.08],8,34.8,33,0.11],"4/3.5":[229,0.395,1.6,0.53,2023,[0.67,-0.24,0.7,0.34],8,40.0,30,0.68],"2/3":[277,0.407,2.9,0.69,2023,[0.46,0.22,0.32,0.64],6,26.1,40,0.69],"2.5/2.2":[279,0.464,3.3,0.58,2023,[0.53,0.28,0.5,0.54],6,21.0,40,1.03],"2.5/2.3":[278,0.467,3.3,0.59,2023,[0.49,0.31,0.53,0.55],7,19.0,40,1.0],"2.5/2.4":[276,0.429,2.9,0.59,2023,[0.45,0.23,0.49,0.55],6,20.4,40,0.97],"2.5/2.7":[275,0.375,2.4,0.6,2023,[0.33,0.17,0.34,0.68],6,26.5,40,1.01]}},"XRP-USDT-SWAP|2H|30":{"from":"2023-01","c":{"1/1":[211,0.052,0.7,0.56,2023,[-0.07,-0.01,0.11,0.21],7,16.1,27,0.27],"1/1.5":[211,0.062,0.7,0.65,2023,[-0.04,0.02,0.11,0.2],4,10.2,27,0.2],"1/1.8":[210,0.102,1.1,0.7,2023,[-0.04,-0.09,0.17,0.41],4,15.7,27,0.43],"1/2":[210,0.144,1.5,0.73,2023,[0.04,-0.04,0.24,0.37],4,13.1,27,0.39],"1/2.5":[207,0.169,1.6,0.78,2023,[0.11,-0.1,0.25,0.43],2,11.4,27,0.43],"1.5/1":[211,0.077,0.9,0.46,2023,[-0.1,0.1,0.21,0.15],15,19.8,27,0.23],"1.5/1.5":[210,0.076,0.7,0.55,2023,[-0.12,0.09,0.17,0.22],6,17.0,27,0.44],"1.5/1.8":[209,0.077,0.7,0.59,2023,[-0.14,0.02,0.12,0.39],4,20.5,27,0.71],"1.5/2":[209,0.131,1.1,0.63,2023,[-0.07,0.08,0.18,0.4],4,19.6,27,0.67],"1.5/2.5":[205,0.153,1.2,0.68,2023,[0.02,-0.09,0.22,0.51],3,14.3,27,0.71],"2/1":[211,0.06,0.6,0.38,2023,[-0.19,0.21,0.16,0.14],15,24.9,27,0.15],"2/1.5":[208,0.026,0.2,0.46,2023,[-0.19,0.14,0.11,0.1],6,21.2,26,0.18],"2/1.8":[207,0.114,0.8,0.52,2023,[-0.16,0.23,0.11,0.37],6,21.2,26,0.48],"2/2":[207,0.156,1.1,0.56,2023,[-0.07,0.3,0.17,0.28],6,20.2,27,0.31],"2/2.5":[202,0.154,1.0,0.6,2023,[0.02,0.12,0.25,0.27],6,15.6,27,0.27],"2.5/1":[210,0.104,0.9,0.34,2023,[-0.15,0.28,0.37,-0.02],22,27.2,26,-0.28],"2.5/1.5":[206,0.075,0.5,0.41,2023,[-0.25,0.31,0.35,-0.03],9,27.7,24,-0.25],"2.5/1.8":[203,0.183,1.2,0.48,2023,[-0.14,0.46,0.37,0.13],8,26.3,23,-0.0],"2.5/2":[203,0.259,1.6,0.52,2023,[0.03,0.56,0.45,0.02],7,22.0,24,-0.2],"2.5/2.5":[196,0.317,1.8,0.58,2023,[0.18,0.48,0.56,0.05],6,16.2,23,-0.18],"3/1":[207,0.077,0.6,0.29,2023,[-0.07,0.11,0.41,-0.13],28,30.8,26,-0.32],"3/1.5":[201,0.056,0.4,0.36,2023,[-0.18,0.15,0.41,-0.12],14,34.3,23,-0.21],"3/1.8":[199,0.127,0.7,0.42,2023,[-0.04,0.21,0.53,-0.2],13,34.0,23,-0.42],"3/2":[197,0.263,1.5,0.47,2023,[0.22,0.32,0.63,-0.17],12,28.1,23,-0.56],"3/2.5":[189,0.342,1.7,0.53,2023,[0.42,0.43,0.59,-0.16],7,24.9,22,-0.58],"2.5/3":[194,0.454,2.4,0.64,2023,[0.58,0.77,0.57,-0.19],6,21.4,23,-0.44],"2.5/3.5":[193,0.325,1.6,0.65,2023,[0.51,0.75,0.35,-0.43],6,38.9,23,-0.7],"3/3":[186,0.582,2.7,0.61,2023,[0.9,0.76,0.72,-0.22],6,22.3,21,-0.5],"3/3.5":[185,0.407,1.7,0.61,2023,[0.73,0.72,0.48,-0.48],6,38.9,21,-0.79],"3.5/2.5":[185,0.446,2.0,0.5,2023,[0.43,0.5,0.88,-0.09],7,23.4,22,-0.4],"3.5/3":[180,0.654,2.7,0.57,2023,[0.91,0.74,1.04,-0.24],6,24.7,21,-0.29],"3.5/3.5":[179,0.502,1.9,0.58,2023,[0.85,0.7,0.79,-0.52],6,35.9,21,-0.57],"4/2.5":[184,0.537,2.2,0.48,2023,[0.45,0.6,1.03,0.02],7,22.0,21,-0.41],"4/3":[179,0.765,2.9,0.55,2023,[0.95,0.86,1.2,-0.13],6,20.2,20,-0.28],"4/3.5":[178,0.605,2.1,0.56,2023,[0.88,0.83,0.94,-0.42],6,29.2,20,-0.58],"2/3":[200,0.29,1.7,0.67,2023,[0.36,0.45,0.24,0.09],6,21.3,27,0.09],"2.5/2.2":[200,0.223,1.3,0.53,2023,[0.04,0.54,0.42,-0.09],7,20.4,24,-0.32],"2.5/2.3":[200,0.224,1.3,0.54,2023,[-0.01,0.5,0.38,0.09],7,19.1,24,-0.17],"2.5/2.4":[197,0.295,1.7,0.56,2023,[0.06,0.52,0.6,0.04],7,20.4,24,-0.23],"2.5/2.7":[195,0.302,1.6,0.59,2023,[0.18,0.52,0.56,-0.04],6,18.2,23,-0.28]}},"BNB-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[286,-0.005,-0.1,0.53,2023,[-0.08,-0.13,0.06,0.13],6,17.6,34,0.11],"1/1.5":[279,-0.013,-0.2,0.62,2023,[0.03,-0.3,0.06,0.16],5,26.9,33,0.11],"1/1.8":[276,0.017,0.2,0.67,2023,[0.05,-0.28,0.1,0.2],5,27.3,32,0.24],"1/2":[274,0.011,0.1,0.69,2023,[0.03,-0.3,0.07,0.24],5,28.0,32,0.39],"1/2.5":[260,0.002,0.0,0.73,2023,[-0.14,-0.12,0.1,0.17],3,23.0,29,0.22],"1.5/1":[282,0.035,0.5,0.44,2023,[-0.04,-0.1,0.18,0.09],6,13.1,33,0.06],"1.5/1.5":[272,0.009,0.1,0.53,2023,[0.02,-0.28,0.15,0.13],6,29.8,32,0.03],"1.5/1.8":[268,0.031,0.3,0.57,2023,[0.06,-0.25,0.21,0.11],6,32.7,31,0.05],"1.5/2":[264,0.058,0.5,0.61,2023,[0.11,-0.21,0.17,0.17],5,27.5,31,0.2],"1.5/2.5":[244,0.096,0.8,0.66,2023,[0.02,-0.0,0.29,0.08],4,13.5,28,0.15],"2/1":[274,-0.028,-0.3,0.35,2023,[-0.05,-0.16,0.02,0.07],8,20.7,31,0.08],"2/1.5":[260,-0.066,-0.6,0.43,2023,[0.01,-0.34,-0.07,0.13],7,42.3,30,0.06],"2/1.8":[256,-0.045,-0.4,0.48,2023,[-0.0,-0.24,-0.03,0.09],7,41.7,29,0.1],"2/2":[253,-0.03,-0.2,0.51,2023,[0.06,-0.2,-0.1,0.12],7,37.2,29,0.28],"2/2.5":[231,0.085,0.6,0.59,2023,[-0.05,-0.01,0.14,0.26],5,25.1,26,0.56],"2.5/1":[267,-0.087,-0.9,0.28,2023,[-0.08,-0.36,-0.04,0.12],11,42.6,30,-0.03],"2.5/1.5":[253,-0.092,-0.7,0.37,2023,[-0.05,-0.46,-0.07,0.21],7,51.5,29,-0.06],"2.5/1.8":[248,-0.019,-0.1,0.43,2023,[0.1,-0.33,-0.01,0.18],7,42.3,28,-0.03],"2.5/2":[245,0.022,0.1,0.47,2023,[0.18,-0.29,-0.01,0.22],7,36.4,28,0.18],"2.5/2.5":[220,0.16,0.9,0.55,2023,[0.06,0.07,0.08,0.42],5,21.4,25,0.44],"3/1":[259,-0.081,-0.7,0.25,2023,[-0.15,-0.48,0.07,0.23],12,48.0,30,0.12],"3/1.5":[246,-0.136,-1.0,0.32,2023,[-0.18,-0.59,0.02,0.21],9,61.4,30,0.07],"3/1.8":[240,-0.078,-0.5,0.38,2023,[-0.01,-0.51,0.03,0.21],8,54.1,28,0.18],"3/2":[235,0.01,0.1,0.42,2023,[0.17,-0.44,0.07,0.26],7,38.1,28,0.43],"3/2.5":[212,0.206,1.1,0.5,2023,[0.18,-0.08,0.3,0.42],4,16.8,26,0.82],"2.5/3":[208,0.134,0.7,0.58,2023,[0.03,0.0,-0.09,0.57],5,20.6,23,0.77],"2.5/3.5":[198,-0.05,-0.2,0.59,2023,[-0.12,-0.21,-0.31,0.44],5,37.6,19,0.87],"3/3":[197,0.13,0.6,0.53,2023,[0.05,-0.31,0.13,0.63],4,30.4,23,1.38],"3/3.5":[184,-0.142,-0.6,0.53,2023,[-0.12,-0.59,-0.09,0.28],4,52.2,18,0.77],"3.5/2.5":[204,0.341,1.6,0.49,2023,[0.55,-0.18,0.36,0.59],6,20.9,26,1.13],"3.5/3":[191,0.3,1.3,0.52,2023,[0.18,-0.17,0.18,0.94],5,25.0,23,1.75],"3.5/3.5":[177,-0.05,-0.2,0.5,2023,[0.0,-0.46,0.11,0.18],4,49.0,18,1.11],"4/2.5":[189,0.211,0.9,0.43,2023,[0.54,-0.19,0.15,0.35],6,25.5,19,0.85],"4/3":[179,0.174,0.7,0.46,2023,[0.28,-0.18,-0.1,0.67],5,35.3,17,1.47],"4/3.5":[167,-0.16,-0.5,0.46,2023,[0.1,-0.51,-0.22,-0.02],5,66.2,14,0.72],"2/3":[220,0.028,0.2,0.62,2023,[-0.22,-0.16,0.11,0.4],5,36.3,24,0.91],"2.5/2.2":[237,-0.01,-0.1,0.48,2023,[0.08,-0.24,-0.09,0.2],6,36.0,27,0.17],"2.5/2.3":[233,-0.001,-0.0,0.49,2023,[0.03,-0.21,-0.06,0.24],6,36.2,27,0.12],"2.5/2.4":[226,0.046,0.3,0.51,2023,[0.07,-0.11,-0.11,0.32],6,24.0,26,0.36],"2.5/2.7":[216,0.147,0.8,0.56,2023,[0.02,0.22,-0.06,0.39],5,23.8,25,0.36]}},"BNB-USDT-SWAP|2H|30":{"from":"2023-01","c":{"1/1":[189,-0.032,-0.4,0.52,2023,[-0.05,0.16,-0.15,-0.03],6,16.5,32,-0.07],"1/1.5":[186,0.038,0.4,0.64,2023,[0.02,0.32,-0.17,0.07],4,15.4,32,0.08],"1/1.8":[185,0.079,0.8,0.69,2023,[0.13,0.32,-0.11,0.03],4,12.8,32,-0.02],"1/2":[184,0.062,0.6,0.71,2023,[0.08,0.36,-0.08,-0.04],3,16.7,32,-0.09],"1/2.5":[181,0.016,0.1,0.73,2023,[0.12,0.37,-0.2,-0.15],3,27.7,31,-0.19],"1.5/1":[185,-0.062,-0.7,0.41,2023,[-0.07,0.04,-0.02,-0.19],10,22.0,31,-0.36],"1.5/1.5":[180,-0.002,-0.0,0.52,2023,[-0.01,0.27,-0.1,-0.1],5,16.9,31,-0.22],"1.5/1.8":[175,0.058,0.5,0.58,2023,[0.15,0.34,-0.05,-0.14],4,19.2,30,-0.33],"1.5/2":[174,0.048,0.4,0.6,2023,[0.07,0.47,-0.02,-0.24],4,23.7,30,-0.44],"1.5/2.5":[169,-0.005,-0.0,0.64,2023,[0.11,0.42,-0.13,-0.33],4,32.9,29,-0.5],"2/1":[182,-0.024,-0.2,0.35,2023,[0.1,-0.14,0.14,-0.27],12,23.5,30,-0.39],"2/1.5":[175,-0.074,-0.6,0.43,2023,[-0.01,-0.07,0.08,-0.33],7,26.6,28,-0.46],"2/1.8":[169,-0.073,-0.5,0.47,2023,[0.12,-0.03,0.07,-0.49],7,31.3,27,-0.61],"2/2":[168,-0.118,-0.8,0.49,2023,[0.02,-0.01,0.1,-0.61],7,34.4,27,-0.75],"2/2.5":[161,-0.249,-1.4,0.52,2023,[-0.21,-0.19,-0.02,-0.61],6,46.8,25,-0.78],"2.5/1":[181,-0.018,-0.1,0.3,2023,[0.04,-0.08,0.27,-0.37],13,23.4,30,-0.51],"2.5/1.5":[171,-0.104,-0.7,0.37,2023,[-0.16,-0.05,0.19,-0.44],8,27.6,28,-0.59],"2.5/1.8":[164,0.014,0.1,0.44,2023,[0.28,0.02,0.23,-0.52],7,26.9,27,-0.61],"2.5/2":[163,-0.03,-0.2,0.45,2023,[0.18,0.05,0.28,-0.65],7,33.1,27,-0.75],"2.5/2.5":[156,-0.135,-0.7,0.49,2023,[0.06,-0.15,0.16,-0.65],6,34.1,25,-0.78],"3/1":[180,0.005,0.0,0.27,2023,[-0.04,0.06,0.33,-0.36],13,21.2,30,-0.56],"3/1.5":[168,-0.107,-0.6,0.33,2023,[-0.18,-0.08,0.3,-0.51],8,26.6,28,-0.62],"3/1.8":[161,0.002,0.0,0.39,2023,[0.3,0.01,0.37,-0.71],8,35.8,27,-0.82],"3/2":[160,-0.044,-0.2,0.41,2023,[0.19,0.05,0.31,-0.74],8,39.7,27,-0.79],"3/2.5":[153,-0.202,-0.9,0.43,2023,[-0.1,-0.17,0.18,-0.75],7,39.9,25,-0.82],"2.5/3":[148,-0.057,-0.2,0.55,2023,[0.18,-0.15,0.15,-0.47],4,27.7,23,-0.44],"2.5/3.5":[143,0.044,0.2,0.6,2023,[0.39,-0.0,0.04,-0.29],4,26.8,20,-0.27],"3/3":[145,-0.091,-0.4,0.5,2023,[0.01,-0.27,0.23,-0.41],5,27.3,23,-0.2],"3/3.5":[139,0.034,0.1,0.55,2023,[0.2,-0.1,0.27,-0.32],5,24.0,19,-0.15],"3.5/2.5":[149,-0.2,-0.8,0.4,2023,[0.11,-0.52,0.36,-0.85],7,48.0,24,-0.83],"3.5/3":[140,-0.054,-0.2,0.46,2023,[0.36,-0.69,0.43,-0.48],5,31.7,22,-0.42],"3.5/3.5":[133,0.063,0.2,0.52,2023,[0.43,-0.54,0.49,-0.31],5,27.6,17,-0.28],"4/2.5":[143,-0.169,-0.6,0.37,2023,[0.32,-0.76,0.26,-0.6],7,48.5,22,-0.51],"4/3":[133,-0.18,-0.6,0.41,2023,[0.64,-0.91,0.33,-0.96],7,55.3,20,-0.63],"4/3.5":[126,-0.06,-0.2,0.47,2023,[0.75,-0.73,0.39,-0.9],6,41.0,15,-0.58],"2/3":[154,-0.176,-0.9,0.58,2023,[-0.06,-0.19,-0.11,-0.36],4,38.0,24,-0.36],"2.5/2.2":[162,-0.126,-0.7,0.46,2023,[0.14,-0.06,0.18,-0.79],7,39.3,27,-0.89],"2.5/2.3":[159,-0.138,-0.7,0.47,2023,[0.09,-0.04,0.19,-0.82],6,40.0,26,-0.9],"2.5/2.4":[157,-0.099,-0.5,0.48,2023,[0.1,-0.1,0.21,-0.64],6,33.2,26,-0.78],"2.5/2.7":[154,-0.102,-0.5,0.51,2023,[0.22,-0.25,0.14,-0.59],4,34.5,24,-0.61]}},"OKB-USDT-SWAP|2H|15":{"from":"2025-09","c":{"1/1":[98,0.14,1.4,0.6,2025,[0.19,0.12],3,6.6,31,-0.04],"1/1.5":[95,0.232,2.0,0.72,2025,[0.21,0.24],3,8.0,30,0.02],"1/1.8":[95,0.207,1.6,0.74,2025,[0.13,0.23],3,7.5,30,0.1],"1/2":[93,0.302,2.3,0.78,2025,[0.19,0.34],3,6.3,30,0.14],"1/2.5":[91,0.373,2.7,0.84,2025,[0.5,0.33],1,5.9,29,0.22],"1.5/1":[96,0.1,0.8,0.47,2025,[0.07,0.11],6,7.4,30,0.09],"1.5/1.5":[91,0.216,1.4,0.59,2025,[-0.07,0.32],6,13.4,28,0.04],"1.5/1.8":[90,0.228,1.3,0.63,2025,[-0.0,0.31],5,11.7,28,0.14],"1.5/2":[87,0.314,1.8,0.68,2025,[0.07,0.4],4,11.6,27,0.01],"1.5/2.5":[84,0.397,2.0,0.74,2025,[0.54,0.35],2,9.9,26,0.05],"2/1":[93,0.052,0.3,0.38,2025,[0.05,0.05],10,14.2,28,-0.23],"2/1.5":[88,0.14,0.7,0.49,2025,[0.03,0.18],9,18.1,26,-0.37],"2/1.8":[86,0.165,0.8,0.53,2025,[0.11,0.18],6,16.9,26,-0.27],"2/2":[81,0.406,1.8,0.62,2025,[0.19,0.49],5,15.3,24,0.1],"2/2.5":[79,0.575,2.4,0.7,2025,[0.92,0.44],2,14.2,23,0.18],"2.5/1":[93,0.048,0.3,0.32,2025,[0.09,0.04],10,12.7,28,-0.21],"2.5/1.5":[88,0.107,0.5,0.42,2025,[0.09,0.11],9,19.0,26,-0.35],"2.5/1.8":[86,0.179,0.8,0.48,2025,[0.19,0.18],7,14.9,26,-0.22],"2.5/2":[81,0.377,1.5,0.54,2025,[0.28,0.42],5,14.0,24,-0.01],"2.5/2.5":[78,0.514,1.8,0.62,2025,[1.08,0.29],3,14.7,23,0.04],"3/1":[92,0.136,0.7,0.3,2025,[0.08,0.15],10,11.7,28,-0.09],"3/1.5":[87,0.234,1.0,0.4,2025,[0.11,0.28],9,17.0,26,-0.2],"3/1.8":[85,0.273,1.0,0.45,2025,[0.21,0.29],8,15.2,26,-0.22],"3/2":[79,0.398,1.4,0.49,2025,[0.32,0.43],5,13.4,24,0.01],"3/2.5":[77,0.361,1.1,0.53,2025,[0.54,0.28],3,13.2,23,0.06],"2.5/3":[75,0.607,2.0,0.67,2025,[0.94,0.47],2,17.0,22,-0.07],"2.5/3.5":[75,0.44,1.3,0.67,2025,[0.81,0.29],2,24.5,22,-0.29],"3/3":[71,0.485,1.4,0.59,2025,[0.48,0.49],3,17.0,21,-0.21],"3/3.5":[71,0.281,0.7,0.59,2025,[0.28,0.28],3,25.0,21,-0.48],"3.5/2.5":[72,0.177,0.5,0.46,2025,[-0.18,0.31],5,17.3,22,0.15],"3.5/3":[65,0.432,1.1,0.54,2025,[-0.18,0.67],3,14.1,21,-0.29],"3.5/3.5":[65,0.31,0.7,0.55,2025,[-0.46,0.61],3,19.3,21,-0.57],"4/2.5":[69,0.252,0.6,0.43,2025,[0.02,0.35],5,14.2,21,-0.1],"4/3":[62,0.43,1.0,0.5,2025,[0.04,0.59],4,20.5,20,-0.63],"4/3.5":[62,0.18,0.4,0.5,2025,[-0.24,0.35],4,27.0,20,-0.95],"2/3":[76,0.562,2.2,0.72,2025,[0.81,0.46],2,19.6,22,0.12],"2.5/2.2":[79,0.411,1.5,0.57,2025,[0.51,0.37],5,14.7,23,-0.02],"2.5/2.3":[79,0.491,1.8,0.59,2025,[0.69,0.41],3,11.4,23,0.14],"2.5/2.4":[80,0.414,1.5,0.59,2025,[0.66,0.32],3,13.0,23,0.09],"2.5/2.7":[77,0.547,1.9,0.64,2025,[1.03,0.36],4,20.5,23,-0.06]}},"OKB-USDT-SWAP|2H|30":{"from":"2025-09","c":{"1/1":[57,-0.052,-0.4,0.51,2025,[-0.01,-0.07],5,8.1,26,0.09],"1/1.5":[57,-0.028,-0.2,0.61,2025,[-0.09,-0.0],3,8.3,26,0.07],"1/1.8":[57,0.007,0.0,0.67,2025,[0.12,-0.04],3,7.6,26,-0.03],"1/2":[57,-0.006,-0.0,0.68,2025,[0.06,-0.03],3,6.8,26,-0.1],"1/2.5":[57,0.023,0.1,0.74,2025,[-0.09,0.07],2,7.8,26,-0.14],"1.5/1":[57,-0.067,-0.4,0.4,2025,[-0.05,-0.08],6,9.9,26,0.08],"1.5/1.5":[57,-0.097,-0.5,0.49,2025,[-0.16,-0.07],3,13.4,26,0.05],"1.5/1.8":[57,-0.014,-0.1,0.56,2025,[0.27,-0.14],3,13.6,26,-0.09],"1.5/2":[57,0.024,0.1,0.6,2025,[0.41,-0.14],3,12.2,26,-0.18],"1.5/2.5":[56,0.082,0.3,0.66,2025,[0.27,0.0],2,8.6,25,-0.16],"2/1":[55,-0.043,-0.2,0.35,2025,[-0.02,-0.05],6,7.9,24,0.05],"2/1.5":[55,-0.047,-0.2,0.44,2025,[0.08,-0.1],5,10.1,24,-0.12],"2/1.8":[55,0.065,0.2,0.51,2025,[0.6,-0.17],5,13.1,24,-0.29],"2/2":[55,0.115,0.4,0.55,2025,[0.77,-0.18],5,15.1,24,-0.41],"2/2.5":[54,0.102,0.3,0.59,2025,[0.62,-0.14],5,17.5,23,-0.62],"2.5/1":[55,0.065,0.3,0.33,2025,[0.16,0.02],6,7.4,24,0.09],"2.5/1.5":[55,0.098,0.4,0.42,2025,[0.31,0.0],5,8.7,24,-0.08],"2.5/1.8":[55,0.24,0.8,0.49,2025,[0.92,-0.06],5,11.6,24,-0.27],"2.5/2":[55,0.304,1.0,0.53,2025,[1.12,-0.06],5,13.6,24,-0.39],"2.5/2.5":[53,0.169,0.5,0.55,2025,[0.97,-0.21],5,16.2,23,-0.62],"3/1":[54,0.103,0.4,0.3,2025,[0.17,0.08],10,11.0,24,0.25],"3/1.5":[53,0.035,0.1,0.36,2025,[-0.08,0.08],7,11.4,24,0.11],"3/1.8":[53,0.209,0.6,0.43,2025,[0.69,0.02],5,10.3,24,-0.08],"3/2":[53,0.287,0.8,0.47,2025,[0.94,0.03],5,12.1,24,-0.2],"3/2.5":[51,0.125,0.3,0.49,2025,[0.74,-0.13],5,15.2,23,-0.42],"2.5/3":[53,0.362,1.0,0.62,2025,[1.15,-0.01],2,11.4,23,-0.44],"2.5/3.5":[51,0.678,1.7,0.71,2025,[1.03,0.5],2,11.8,21,-0.14],"3/3":[50,0.415,1.0,0.58,2025,[0.94,0.19],3,9.9,23,-0.2],"3/3.5":[48,0.637,1.4,0.65,2025,[0.77,0.57],3,10.8,21,-0.16],"3.5/2.5":[51,-0.105,-0.2,0.41,2025,[0.63,-0.41],8,25.2,23,-0.76],"3.5/3":[50,0.18,0.4,0.5,2025,[0.84,-0.1],3,21.6,23,-0.53],"3.5/3.5":[47,0.456,0.9,0.57,2025,[0.64,0.37],4,21.9,21,-0.57],"4/2.5":[51,-0.285,-0.6,0.35,2025,[0.46,-0.6],8,33.3,23,-0.89],"4/3":[49,-0.074,-0.1,0.43,2025,[0.67,-0.4],5,26.4,23,-0.64],"4/3.5":[46,0.344,0.6,0.52,2025,[0.43,0.3],4,20.9,21,-0.36],"2/3":[54,0.367,1.1,0.69,2025,[1.07,0.05],2,12.9,23,-0.46],"2.5/2.2":[54,0.168,0.5,0.52,2025,[1.06,-0.24],5,16.3,24,-0.52],"2.5/2.3":[54,0.12,0.4,0.52,2025,[1.03,-0.3],5,18.4,24,-0.58],"2.5/2.4":[53,0.214,0.6,0.55,2025,[1.0,-0.16],5,15.2,23,-0.56],"2.5/2.7":[53,0.277,0.8,0.58,2025,[1.22,-0.17],5,18.2,23,-0.74]}},"LTC-USDT-SWAP|2H|15":{"from":"2023-01","c":{"1/1":[315,0.058,1.0,0.56,2023,[0.17,-0.04,0.01,0.08],5,12.7,39,0.01],"1/1.5":[307,0.159,2.4,0.69,2023,[0.34,0.01,0.12,0.16],5,9.9,38,0.15],"1/1.8":[306,0.175,2.4,0.73,2023,[0.41,0.02,0.05,0.22],4,10.4,38,0.13],"1/2":[304,0.205,2.7,0.75,2023,[0.4,0.12,0.06,0.25],4,10.1,38,0.07],"1/2.5":[300,0.189,2.2,0.78,2023,[0.41,0.08,0.07,0.2],4,15.3,37,0.09],"1.5/1":[310,0.097,1.3,0.47,2023,[0.28,-0.0,0.15,-0.06],7,14.4,39,-0.12],"1.5/1.5":[300,0.165,1.9,0.58,2023,[0.47,-0.12,0.28,-0.03],6,16.0,37,0.05],"1.5/1.8":[297,0.204,2.2,0.63,2023,[0.54,-0.09,0.25,0.07],5,18.1,36,0.06],"1.5/2":[294,0.213,2.1,0.65,2023,[0.52,0.06,0.22,0.02],5,15.3,36,-0.02],"1.5/2.5":[287,0.215,1.9,0.69,2023,[0.59,0.02,0.17,0.02],5,28.0,34,0.03],"2/1":[305,0.154,1.8,0.41,2023,[0.41,0.04,0.26,-0.13],12,17.9,39,-0.24],"2/1.5":[294,0.192,1.8,0.5,2023,[0.63,-0.12,0.31,-0.12],9,21.3,37,-0.06],"2/1.8":[289,0.25,2.2,0.56,2023,[0.78,-0.12,0.27,0.0],9,26.1,35,-0.03],"2/2":[286,0.242,2.0,0.58,2023,[0.7,0.06,0.23,-0.07],8,21.6,35,-0.13],"2/2.5":[277,0.264,2.0,0.63,2023,[0.82,0.09,0.16,-0.07],6,24.4,32,-0.04],"2.5/1":[303,0.134,1.4,0.35,2023,[0.31,0.09,0.19,-0.07],12,24.6,39,-0.1],"2.5/1.5":[292,0.166,1.4,0.43,2023,[0.48,-0.14,0.28,-0.02],9,33.5,37,0.05],"2.5/1.8":[284,0.249,1.9,0.49,2023,[0.67,-0.07,0.25,0.09],9,36.1,35,0.09],"2.5/2":[280,0.278,2.0,0.52,2023,[0.7,0.14,0.26,-0.02],8,28.9,35,-0.02],"2.5/2.5":[270,0.342,2.2,0.58,2023,[0.87,0.27,0.18,0.05],6,24.1,32,0.09],"3/1":[301,0.114,1.1,0.3,2023,[0.27,0.07,0.27,-0.18],21,35.4,39,-0.16],"3/1.5":[288,0.142,1.1,0.38,2023,[0.4,-0.18,0.39,-0.12],20,44.2,37,0.0],"3/1.8":[279,0.243,1.7,0.44,2023,[0.6,-0.07,0.38,-0.01],19,47.0,35,0.04],"3/2":[274,0.282,1.8,0.47,2023,[0.61,0.22,0.4,-0.14],8,37.5,35,-0.08],"3/2.5":[263,0.36,2.1,0.53,2023,[0.82,0.28,0.32,0.0],8,36.0,32,0.18],"2.5/3":[262,0.402,2.4,0.63,2023,[0.83,0.33,0.41,-0.0],6,24.3,30,0.24],"2.5/3.5":[252,0.44,2.4,0.67,2023,[0.8,0.33,0.39,0.23],4,27.5,28,0.3],"3/3":[254,0.431,2.3,0.58,2023,[0.81,0.35,0.59,-0.07],6,25.5,30,0.33],"3/3.5":[240,0.391,1.9,0.61,2023,[0.7,0.34,0.53,-0.08],5,30.1,28,0.38],"3.5/2.5":[257,0.395,2.1,0.49,2023,[0.92,0.06,0.31,0.28],16,43.3,32,0.43],"3.5/3":[247,0.485,2.3,0.55,2023,[0.9,0.18,0.58,0.24],6,29.6,30,0.62],"3.5/3.5":[232,0.417,1.8,0.57,2023,[0.76,-0.0,0.58,0.26],6,34.6,27,0.58],"4/2.5":[249,0.324,1.6,0.45,2023,[0.51,0.26,0.25,0.29],18,52.8,31,0.36],"4/3":[237,0.445,1.9,0.5,2023,[0.56,0.43,0.53,0.24],7,40.7,29,0.55],"4/3.5":[223,0.333,1.3,0.52,2023,[0.26,0.25,0.55,0.18],6,50.0,26,0.18],"2/3":[271,0.317,2.2,0.68,2023,[0.84,0.14,0.32,-0.11],6,31.4,30,0.1],"2.5/2.2":[274,0.323,2.3,0.55,2023,[0.85,0.16,0.26,0.01],7,29.3,33,0.01],"2.5/2.3":[272,0.352,2.4,0.57,2023,[0.82,0.27,0.27,0.03],7,26.2,32,0.03],"2.5/2.4":[270,0.347,2.3,0.57,2023,[0.91,0.23,0.23,0.02],7,27.7,32,-0.02],"2.5/2.7":[267,0.352,2.2,0.6,2023,[0.89,0.18,0.3,-0.0],6,26.9,31,0.08]}},"LTC-USDT-SWAP|2H|30":{"from":"2023-01","c":{"1/1":[208,0.029,0.4,0.55,2023,[-0.13,0.05,0.1,0.1],7,16.4,22,0.12],"1/1.5":[208,0.012,0.1,0.63,2023,[-0.2,0.12,0.03,0.11],4,17.0,22,0.15],"1/1.8":[207,0.034,0.4,0.68,2023,[-0.23,0.19,0.13,0.05],4,18.9,22,0.05],"1/2":[207,-0.001,-0.0,0.69,2023,[-0.25,0.14,0.07,0.05],4,19.9,22,0.13],"1/2.5":[206,-0.042,-0.4,0.72,2023,[-0.45,0.21,0.05,0.03],4,29.9,22,-0.01],"1.5/1":[204,0.067,0.7,0.46,2023,[-0.02,-0.02,0.25,0.04],7,14.7,21,-0.0],"1.5/1.5":[203,0.028,0.3,0.53,2023,[-0.19,0.05,0.12,0.13],5,19.0,21,0.15],"1.5/1.8":[201,0.056,0.5,0.58,2023,[-0.22,0.23,0.15,0.07],5,21.1,21,0.18],"1.5/2":[201,-0.01,-0.1,0.59,2023,[-0.32,0.15,0.08,0.07],5,24.9,21,0.27],"1.5/2.5":[200,-0.022,-0.2,0.64,2023,[-0.57,0.3,0.18,0.02],4,38.1,21,0.11],"2/1":[204,0.07,0.7,0.38,2023,[-0.1,0.06,0.18,0.14],8,13.3,21,0.07],"2/1.5":[202,0.074,0.6,0.47,2023,[-0.23,0.18,0.02,0.38],8,23.2,21,0.43],"2/1.8":[198,0.127,0.9,0.53,2023,[-0.31,0.51,0.03,0.33],5,20.5,21,0.49],"2/2":[196,0.054,0.4,0.53,2023,[-0.43,0.49,-0.07,0.3],5,26.5,20,0.54],"2/2.5":[195,0.019,0.1,0.57,2023,[-0.63,0.6,0.02,0.16],4,34.9,20,0.36],"2.5/1":[203,0.093,0.8,0.33,2023,[-0.12,0.04,0.26,0.19],10,16.8,21,0.26],"2.5/1.5":[201,0.137,1.0,0.43,2023,[-0.17,0.27,0.02,0.48],8,21.8,21,0.72],"2.5/1.8":[196,0.147,0.9,0.47,2023,[-0.24,0.42,0.04,0.43],7,23.8,21,0.8],"2.5/2":[194,0.039,0.2,0.47,2023,[-0.37,0.38,-0.07,0.28],7,28.9,20,0.64],"2.5/2.5":[193,0.022,0.1,0.52,2023,[-0.47,0.48,0.02,0.11],6,32.8,20,0.44],"3/1":[201,0.112,0.9,0.3,2023,[-0.07,-0.04,0.23,0.34],12,15.7,20,0.32],"3/1.5":[198,0.196,1.2,0.39,2023,[-0.05,0.22,0.06,0.63],12,22.2,20,0.91],"3/1.8":[193,0.215,1.2,0.44,2023,[-0.11,0.37,0.08,0.59],10,20.0,20,1.02],"3/2":[189,0.122,0.7,0.44,2023,[-0.2,0.37,-0.04,0.43],9,23.2,19,0.83],"3/2.5":[188,0.15,0.7,0.49,2023,[-0.28,0.49,0.08,0.38],7,27.0,19,0.91],"2.5/3":[190,-0.027,-0.1,0.55,2023,[-0.55,0.73,-0.11,-0.13],6,37.2,20,0.24],"2.5/3.5":[188,-0.086,-0.4,0.58,2023,[-0.51,0.71,-0.23,-0.28],4,44.0,20,0.04],"3/3":[185,0.11,0.5,0.53,2023,[-0.33,0.62,-0.07,0.3],5,31.8,19,0.73],"3/3.5":[182,0.04,0.2,0.55,2023,[-0.25,0.52,-0.2,0.17],5,38.2,19,0.54],"3.5/2.5":[187,0.219,1.0,0.47,2023,[-0.2,0.5,0.14,0.5],7,26.0,19,0.91],"3.5/3":[184,0.109,0.4,0.49,2023,[-0.25,0.48,-0.13,0.42],5,35.0,19,0.7],"3.5/3.5":[180,0.048,0.2,0.52,2023,[-0.15,0.43,-0.27,0.28],5,44.3,19,0.49],"4/2.5":[185,0.13,0.5,0.42,2023,[-0.14,0.53,-0.08,0.28],9,33.1,19,0.51],"4/3":[181,0.02,0.1,0.44,2023,[-0.18,0.6,-0.38,0.17],8,43.2,19,0.24],"4/3.5":[176,-0.121,-0.4,0.46,2023,[-0.34,0.56,-0.55,-0.01],6,51.1,19,-0.02],"2/3":[193,-0.033,-0.2,0.61,2023,[-0.67,0.86,-0.2,-0.04],4,36.7,20,0.19],"2.5/2.2":[194,0.055,0.3,0.49,2023,[-0.4,0.39,0.08,0.19],7,31.3,20,0.56],"2.5/2.3":[194,0.055,0.3,0.51,2023,[-0.36,0.45,0.03,0.14],6,28.4,20,0.52],"2.5/2.4":[193,0.044,0.2,0.51,2023,[-0.42,0.52,-0.02,0.15],6,30.3,20,0.48],"2.5/2.7":[191,0.009,0.0,0.53,2023,[-0.55,0.59,0.02,0.01],6,35.4,20,0.36]}},"SPCX-USDT-SWAP|2H|15":{"from":"2026-05","c":{"1/1":[41,0.005,0.0,0.54,2026,[0.01],4,6.7,34,-0.01],"1/1.5":[40,0.064,0.3,0.65,2026,[0.06],3,5.4,33,0.03],"1/1.8":[39,-0.067,-0.3,0.64,2026,[-0.07],3,8.4,33,-0.08],"1/2":[38,-0.087,-0.4,0.66,2026,[-0.09],2,8.3,32,-0.09],"1/2.5":[37,-0.195,-0.7,0.68,2026,[-0.19],2,10.2,31,-0.19],"1.5/1":[41,0.274,1.4,0.54,2026,[0.27],4,6.2,34,0.26],"1.5/1.5":[40,0.389,1.7,0.65,2026,[0.39],3,4.8,33,0.35],"1.5/1.8":[39,0.254,1.0,0.64,2026,[0.25],3,5.7,33,0.24],"1.5/2":[38,0.242,0.9,0.66,2026,[0.24],2,5.3,32,0.24],"1.5/2.5":[37,0.143,0.5,0.68,2026,[0.14],2,5.7,31,0.15],"2/1":[41,0.169,0.7,0.41,2026,[0.17],4,5.7,34,0.16],"2/1.5":[40,0.358,1.3,0.55,2026,[0.36],3,6.9,33,0.34],"2/1.8":[39,0.376,1.2,0.59,2026,[0.38],3,5.7,33,0.44],"2/2":[37,0.314,0.9,0.59,2026,[0.31],2,6.4,31,0.39],"2/2.5":[34,0.216,0.6,0.62,2026,[0.22],2,6.5,28,0.33],"2.5/1":[41,0.029,0.1,0.32,2026,[0.03],4,7.8,34,0.05],"2.5/1.5":[40,0.024,0.1,0.4,2026,[0.02],4,11.8,33,0.12],"2.5/1.8":[36,0.159,0.4,0.47,2026,[0.16],4,7.6,30,0.43],"2.5/2":[35,0.115,0.3,0.49,2026,[0.11],2,8.7,29,0.26],"2.5/2.5":[32,0.088,0.2,0.53,2026,[0.09],2,6.2,26,0.32],"3/1":[41,0.088,0.3,0.29,2026,[0.09],5,6.2,34,0.09],"3/1.5":[40,-0.004,-0.0,0.35,2026,[-0.0],4,10.3,33,0.06],"3/1.8":[35,-0.095,-0.2,0.37,2026,[-0.09],4,9.3,29,0.11],"3/2":[33,-0.107,-0.2,0.39,2026,[-0.11],3,8.8,28,0.07],"3/2.5":[29,-0.299,-0.6,0.41,2026,[-0.3],3,12.3,24,-0.05],"2.5/3":[32,0.201,0.4,0.59,2026,[0.2],2,8.1,26,0.54],"2.5/3.5":[32,-0.002,-0.0,0.59,2026,[-0.0],2,10.6,26,0.36],"3/3":[29,-0.174,-0.3,0.48,2026,[-0.17],3,16.6,24,0.18],"3/3.5":[29,-0.433,-0.7,0.48,2026,[-0.43],3,23.1,24,-0.05],"3.5/2.5":[29,-0.301,-0.5,0.38,2026,[-0.3],4,12.2,24,-0.08],"3.5/3":[29,-0.159,-0.3,0.45,2026,[-0.16],4,19.2,24,0.18],"3.5/3.5":[29,-0.192,-0.3,0.48,2026,[-0.19],3,19.1,24,0.22],"4/2.5":[27,0.073,0.1,0.41,2026,[0.07],3,10.3,22,0.38],"4/3":[27,0.299,0.4,0.48,2026,[0.3],3,13.8,22,0.75],"4/3.5":[26,0.471,0.6,0.54,2026,[0.47],3,17.3,21,1.08],"2/3":[34,0.323,0.8,0.68,2026,[0.32],2,7.7,28,0.51],"2.5/2.2":[33,0.152,0.4,0.52,2026,[0.15],2,6.7,27,0.34],"2.5/2.3":[33,0.104,0.2,0.52,2026,[0.1],2,7.1,27,0.3],"2.5/2.4":[32,0.135,0.3,0.53,2026,[0.13],2,5.3,26,0.36],"2.5/2.7":[32,0.323,0.7,0.59,2026,[0.32],2,6.6,26,0.64]}},"SPCX-USDT-SWAP|2H|30":{"from":"2026-05","c":{"1/1":[36,0.159,0.9,0.61,2026,[0.16],3,3.3,32,0.19],"1/1.5":[36,-0.036,-0.2,0.61,2026,[-0.04],3,6.4,32,-0.0],"1/1.8":[35,-0.102,-0.4,0.63,2026,[-0.1],3,7.5,31,-0.05],"1/2":[35,-0.177,-0.7,0.63,2026,[-0.18],3,10.0,31,-0.13],"1/2.5":[35,-0.261,-0.9,0.66,2026,[-0.26],3,15.8,31,-0.19],"1.5/1":[36,0.109,0.5,0.47,2026,[0.11],3,5.9,32,0.1],"1.5/1.5":[36,-0.155,-0.6,0.47,2026,[-0.16],3,12.7,32,-0.17],"1.5/1.8":[35,-0.076,-0.3,0.54,2026,[-0.08],3,9.5,31,-0.06],"1.5/2":[35,-0.066,-0.2,0.57,2026,[-0.07],3,10.6,31,-0.03],"1.5/2.5":[34,-0.092,-0.3,0.62,2026,[-0.09],3,14.0,30,-0.03],"2/1":[36,-0.08,-0.3,0.33,2026,[-0.08],5,11.6,32,-0.14],"2/1.5":[36,-0.216,-0.7,0.39,2026,[-0.22],5,17.9,32,-0.27],"2/1.8":[35,-0.135,-0.4,0.46,2026,[-0.14],4,14.8,31,-0.16],"2/2":[35,-0.128,-0.4,0.49,2026,[-0.13],4,17.8,31,-0.14],"2/2.5":[34,-0.186,-0.5,0.53,2026,[-0.19],4,22.7,30,-0.17],"2.5/1":[36,-0.012,-0.0,0.31,2026,[-0.01],7,12.4,32,-0.1],"2.5/1.5":[36,-0.021,-0.1,0.39,2026,[-0.02],5,14.0,32,-0.08],"2.5/1.8":[35,-0.031,-0.1,0.43,2026,[-0.03],4,14.0,31,-0.07],"2.5/2":[35,-0.015,-0.0,0.46,2026,[-0.02],4,16.4,31,-0.04],"2.5/2.5":[34,-0.07,-0.2,0.5,2026,[-0.07],4,21.8,30,-0.07],"3/1":[35,-0.172,-0.6,0.23,2026,[-0.17],9,15.0,31,-0.18],"3/1.5":[35,-0.167,-0.5,0.31,2026,[-0.17],9,15.6,31,-0.13],"3/1.8":[34,-0.185,-0.5,0.35,2026,[-0.18],4,14.5,30,-0.12],"3/2":[34,-0.314,-0.7,0.35,2026,[-0.31],4,18.3,30,-0.24],"3/2.5":[33,-0.41,-0.9,0.39,2026,[-0.41],4,25.7,29,-0.3],"2.5/3":[34,-0.32,-0.7,0.5,2026,[-0.32],4,29.3,30,-0.32],"2.5/3.5":[32,-0.381,-0.7,0.53,2026,[-0.38],4,27.1,28,-0.35],"3/3":[33,-0.713,-1.4,0.39,2026,[-0.71],4,35.4,29,-0.59],"3/3.5":[31,-0.637,-1.1,0.45,2026,[-0.64],4,28.6,27,-0.44],"3.5/2.5":[32,-0.138,-0.3,0.41,2026,[-0.14],4,19.1,28,-0.0],"3.5/3":[32,-0.435,-0.8,0.41,2026,[-0.44],4,28.1,28,-0.29],"3.5/3.5":[29,-0.435,-0.7,0.45,2026,[-0.44],4,23.0,25,-0.21],"4/2.5":[31,-0.272,-0.5,0.35,2026,[-0.27],4,19.1,27,-0.17],"4/3":[31,-0.595,-1.0,0.35,2026,[-0.59],4,28.1,27,-0.49],"4/3.5":[28,-0.63,-0.9,0.39,2026,[-0.63],4,22.3,24,-0.45],"2/3":[34,-0.421,-1.0,0.53,2026,[-0.42],4,29.7,30,-0.4],"2.5/2.2":[35,-0.124,-0.3,0.46,2026,[-0.12],4,19.6,31,-0.15],"2.5/2.3":[35,-0.178,-0.4,0.46,2026,[-0.18],4,21.2,31,-0.21],"2.5/2.4":[34,-0.166,-0.4,0.47,2026,[-0.17],4,20.3,30,-0.19],"2.5/2.7":[34,-0.17,-0.4,0.5,2026,[-0.17],4,24.8,30,-0.17]}}} };
// ==SCORE-END==

// ---- 安裝成 App（PWA）：從桌面打開是獨立視窗，再點一次回到同一個畫面，不會越開越多分頁 ----
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
const INSTALL = (() => {
  let prompt = null;
  const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const btn = () => document.getElementById("installBtn");
  const sync = () => { const b = btn(); if (b) b.hidden = standalone(); };
  addEventListener("beforeinstallprompt", e => { e.preventDefault(); prompt = e; sync(); });
  addEventListener("appinstalled", () => { prompt = null; sync(); });
  document.addEventListener("click", async e => {
    if (!e.target.closest("#installBtn")) return;
    if (prompt) { prompt.prompt(); await prompt.userChoice.catch(() => {}); prompt = null; sync(); return; }
    uiTell("📲 安裝到主畫面", ios ? "iPhone／iPad 安裝方式：\n1. 用 Safari 開這個網頁（Chrome、LINE 內建瀏覽器不行）\n2. 按下方的「分享」\n3. 選「加入主畫面」→「新增」\n\n⚠ 桌面 App 的資料和 Safari 分頁是分開的：請先在這裡用「💾 備份／同步」匯出，再到桌面 App 裡匯入（用 App 內的「📷 掃描 QR 碼」，不要用相機）。"
      : "請用 Chrome 右上角「⋮」選單 →「安裝應用程式」（或「加到主畫面」→「安裝」）。");
  });
  addEventListener("DOMContentLoaded", sync); sync();
  return { standalone };
})();
