"use strict";
/* SemesterLedger frontend — vanilla SPA, cookie session, integer minor units. */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const state = { user: null, screen: "dashboard", wallets: [], categories: [], groups: [], selectedGroup: null, cache: {} };
const SCREENS = {
  dashboard: ["Dashboard", "Your semester money at a glance"],
  transactions: ["Transactions", "Search, filter and record every taka"],
  budgets: ["Budgets", "Envelope budgets with pace tracking"],
  goals: ["Goals", "Save towards what matters this semester"],
  subscriptions: ["Subscriptions", "Recurring costs, no surprises"],
  groups: ["Groups & Splits", "Shared expenses and settle-up"],
  analytics: ["Analytics", "Cashflow, categories and forecast"],
  import: ["Import / Export", "Bring data in, take backups out"],
  settings: ["Settings / Admin", "Profile, theme and administration"],
};
const PALETTE = ["#0f766e", "#d97706", "#2563eb", "#db2777", "#7c3aed", "#15803d", "#dc2626", "#0891b2"];
const DEFAULT_CATEGORIES = ["Food", "Transport", "Books", "Tuition", "Housing", "Utilities", "Entertainment", "Health", "Shopping", "Allowance", "Scholarship", "Part-time", "Other"];

/* ---------- helpers ---------- */
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function asArray(data, key) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[key])) return data[key];
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}
function pick(obj, keys, fallback) {
  for (const k of keys) if (obj && obj[k] != null) return obj[k];
  return fallback;
}
function minorOf(obj, keys) {
  const v = pick(obj, keys || ["amountMinor", "amount", "balanceMinor", "balance"], 0);
  return Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0;
}
function money(minor, opts) {
  const n = (Number(minor) || 0) / 100;
  const sign = opts && opts.signed && n > 0 ? "+" : "";
  try {
    return sign + new Intl.NumberFormat("en-BD", { style: "currency", currency: "BDT", maximumFractionDigits: n % 1 === 0 ? 0 : 2 }).format(n);
  } catch (e) { return sign + "Tk " + n.toLocaleString("en-US"); }
}
function toMinor(value) {
  const n = parseFloat(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}
function today() { return new Date().toISOString().slice(0, 10); }
function fmtDate(d) {
  if (!d) return "";
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? String(d).slice(0, 10)
    : dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
function monthKey(d) { return String(d || "").slice(0, 7); }
function toast(msg, kind) {
  const el = document.createElement("div");
  el.className = "toast " + (kind || "");
  el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
function loading(el, n) {
  el.innerHTML = '<div class="grid grid-' + (n || 3) + '" aria-busy="true" aria-label="Loading">' +
    '<div class="skeleton"></div>'.repeat(n || 3) + "</div>";
}
function empty(title, hint) {
  return '<div class="empty"><strong>' + esc(title) + "</strong>" + esc(hint || "") + "</div>";
}
let confirmResolve = null;
function confirmAction(text, label) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    $("#confirm-text").textContent = text;
    $("#confirm-yes").textContent = label || "Delete";
    const dlg = $("#confirm-dialog");
    if (typeof dlg.showModal === "function") dlg.showModal();
    else resolve(window.confirm(text));
  });
}
$("#confirm-dialog").addEventListener("close", (e) => {
  if (confirmResolve) confirmResolve(e.target.returnValue === "confirm");
  confirmResolve = null;
});

/* ---------- API ---------- */
async function api(path, opts) {
  const res = await fetch(path, Object.assign({
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
  }, opts || {}));
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch (e) { data = { message: text }; } }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || ("Request failed (" + res.status + ")");
    const err = new Error(typeof msg === "string" ? msg : "Request failed (" + res.status + ")");
    err.status = res.status;
    throw err;
  }
  return data || {};
}
const get = (p) => api(p);
const post = (p, body) => api(p, { method: "POST", body: JSON.stringify(body || {}) });
const put = (p, body) => api(p, { method: "PUT", body: JSON.stringify(body || {}) });
const del = (p) => api(p, { method: "DELETE" });
async function safe(promise, fallback) { try { return await promise; } catch (e) { return fallback; } }
/* The transactions endpoint paginates (default 50, max 200 per page).
   Screens that compute totals must walk every page, not just the first. */
async function getAllTransactions() {
  const all = [];
  for (let page = 1; ; page++) {
    const data = await get("/api/transactions?limit=200&page=" + page);
    const rows = asArray(data, "transactions");
    all.push(...rows);
    const total = Number(data && data.total);
    if (!rows.length || (Number.isFinite(total) && all.length >= total)) break;
  }
  return all;
}

async function loadWallets() {
  const data = await safe(get("/api/wallets"), {});
  state.wallets = asArray(data, "wallets");
  return state.wallets;
}
async function loadCategories() {
  const data = await safe(get("/api/categories"), {});
  const raw = asArray(data, "categories");
  state.categories = raw.map((c) => (typeof c === "string" ? c : pick(c, ["name", "label", "title"], ""))).filter(Boolean);
  if (!state.categories.length) state.categories = DEFAULT_CATEGORIES.slice();
  return state.categories;
}
function walletName(id) {
  const w = state.wallets.find((x) => String(x.id) === String(id));
  return w ? pick(w, ["name", "label"], "Wallet") : "Wallet";
}
function walletOptions(selected) {
  if (!state.wallets.length) return '<option value="">No wallets yet — add one on Dashboard</option>';
  return state.wallets.map((w) =>
    '<option value="' + esc(w.id) + '"' + (String(w.id) === String(selected) ? " selected" : "") + ">" +
    esc(pick(w, ["name", "label"], "Wallet")) + " (" + esc(money(minorOf(w, ["balanceMinor", "balance", "amountMinor"]))) + ")</option>").join("");
}
function categoryOptions(selected) {
  return state.categories.map((c) =>
    '<option value="' + esc(c) + '"' + (c === selected ? " selected" : "") + ">" + esc(c) + "</option>").join("");
}

/* ---------- auth ---------- */
function showAuth() {
  $("#auth-view").hidden = false;
  $("#app-view").hidden = true;
}
function showApp() {
  $("#auth-view").hidden = true;
  $("#app-view").hidden = false;
  const name = pick(state.user, ["name", "email"], "Student");
  $("#sidebar-user").textContent = name;
  $("#avatar").textContent = String(name).trim().charAt(0).toUpperCase() || "S";
}
function setAuthTab(which) {
  const login = which === "login";
  $("#login-form").hidden = !login;
  $("#register-form").hidden = login;
  $("#tab-login").classList.toggle("is-active", login);
  $("#tab-register").classList.toggle("is-active", !login);
  $("#tab-login").setAttribute("aria-selected", String(login));
  $("#tab-register").setAttribute("aria-selected", String(!login));
  $("#auth-title").textContent = login ? "Welcome back" : "Create your account";
}
async function afterAuth(data) {
  state.user = (data && data.user) || state.user;
  if (!state.user) {
    const me = await safe(get("/api/me"), {});
    state.user = me.user || me;
  }
  showApp();
  await Promise.all([loadWallets(), loadCategories()]);
  const fromHash = location.hash.replace("#", "");
  navigate(SCREENS[fromHash] ? fromHash : "dashboard");
  toast("Welcome, " + pick(state.user, ["name", "email"], "student") + "!", "success");
}
function authError(id, err) {
  const el = $(id);
  el.textContent = err.message || "Something went wrong. Please try again.";
  el.hidden = false;
}
$("#tab-login").addEventListener("click", () => setAuthTab("login"));
$("#tab-register").addEventListener("click", () => setAuthTab("register"));
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-error").hidden = true;
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true; btn.textContent = "Logging in…";
  try {
    const data = await post("/api/auth/login", { email: $("#login-email").value.trim(), password: $("#login-password").value });
    await afterAuth(data);
  } catch (err) { authError("#login-error", err); }
  finally { btn.disabled = false; btn.textContent = "Log in"; }
});
$("#register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#register-error").hidden = true;
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true; btn.textContent = "Creating…";
  try {
    const data = await post("/api/auth/register", {
      name: $("#reg-name").value.trim(), email: $("#reg-email").value.trim(), password: $("#reg-password").value,
    });
    await afterAuth(data);
  } catch (err) { authError("#register-error", err); }
  finally { btn.disabled = false; btn.textContent = "Create account"; }
});
$("#demo-login").addEventListener("click", async (e) => {
  e.target.disabled = true; e.target.textContent = "Logging in to demo…";
  try {
    const data = await post("/api/auth/login", { email: "demo@semesterledger.local", password: "demo1234" });
    await afterAuth(data);
  } catch (err) { authError("#login-error", err); setAuthTab("login"); }
  finally { e.target.disabled = false; e.target.textContent = "One-click demo login"; }
});
$("#logout-btn").addEventListener("click", async () => {
  await safe(post("/api/auth/logout", {}), {});
  state.user = null; state.wallets = []; state.cache = {};
  showAuth();
  toast("Logged out. See you soon!");
});

/* ---------- theme & nav ---------- */
function toggleTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("sl-theme", next); } catch (e) { /* private mode */ }
  toast(next === "dark" ? "Dark theme on" : "Light theme on");
}
$("#theme-toggle").addEventListener("click", toggleTheme);
$("#auth-theme").addEventListener("click", toggleTheme);
$("#menu-btn").addEventListener("click", () => {
  const sb = $(".sidebar");
  const open = sb.classList.toggle("open");
  $("#menu-btn").setAttribute("aria-expanded", String(open));
});
const RENDERERS = {};
function navigate(screen) {
  if (!SCREENS[screen]) screen = "dashboard";
  state.screen = screen;
  $$(".nav-item").forEach((b) => {
    const active = b.dataset.screen === screen;
    b.classList.toggle("is-active", active);
    if (active) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  Object.keys(SCREENS).forEach((id) => {
    const el = $("#screen-" + id);
    const active = id === screen;
    el.hidden = !active;
    el.classList.toggle("is-active", active);
  });
  $("#page-title").textContent = SCREENS[screen][0];
  $("#page-subtitle").textContent = SCREENS[screen][1];
  $(".sidebar").classList.remove("open");
  if (location.hash !== "#" + screen) history.replaceState(null, "", "#" + screen);
  const fn = RENDERERS[screen];
  if (fn) Promise.resolve(fn($("#screen-" + screen))).catch((err) => {
    $("#screen-" + screen).innerHTML = '<div class="card">' + empty("Could not load this screen", err.message) + "</div>";
  });
}
$$(".nav-item").forEach((b) => b.addEventListener("click", () => navigate(b.dataset.screen)));
$("#quick-add").addEventListener("click", () => {
  navigate("transactions");
  setTimeout(() => { const f = $("#tx-description"); if (f) f.focus(); }, 350);
});

/* ---------- shared render bits ---------- */
function txRow(tx, withDelete) {
  const type = String(pick(tx, ["type", "kind"], "expense")).toLowerCase();
  const amt = Math.abs(minorOf(tx));
  const signed = type === "income" ? amt : -amt;
  return '<div class="list-item"><span class="dot" style="background:' +
    (type === "income" ? "var(--green)" : type === "transfer" ? "var(--blue)" : "var(--red)") + '" aria-hidden="true"></span>' +
    '<div class="list-main"><strong>' + esc(pick(tx, ["description", "note", "title"], "Transaction")) + "</strong>" +
    '<span class="muted small">' + esc(fmtDate(pick(tx, ["date", "createdAt"], ""))) + " · " +
    esc(pick(tx, ["category"], "Other")) + " · " + esc(walletName(pick(tx, ["walletId", "wallet_id"], ""))) +
    (Array.isArray(tx.tags) && tx.tags.length ? " · " + tx.tags.map((t) => "#" + esc(t)).join(" ") : "") + "</span></div>" +
    '<span class="chip ' + esc(type) + '">' + esc(type) + "</span>" +
    '<span class="amount ' + (signed >= 0 ? "pos" : "neg") + '">' + esc(money(signed, { signed: true })) + "</span>" +
    (withDelete && tx.id != null
      ? '<button type="button" class="btn btn-ghost btn-sm" data-delete-tx="' + esc(tx.id) + '" aria-label="Delete transaction">✕</button>' : "") +
    "</div>";
}
function bindTxDeletes(root, reload) {
  $$("[data-delete-tx]", root).forEach((btn) => btn.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this transaction? Wallet balances will update."))) return;
    try {
      await del("/api/transactions/" + encodeURIComponent(btn.dataset.deleteTx));
      toast("Transaction deleted", "success");
      await loadWallets();
      reload();
    } catch (err) { toast(err.message, "error"); }
  }));
}
function paceBar(spent, limit) {
  const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
  const cls = pct >= 100 ? "over" : pct >= 75 ? "warn" : "";
  return '<div class="bar ' + cls + '" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100" aria-label="' + pct + '% used"><span style="width:' + pct + '%"></span></div>';
}
function budgetRows(statusData, budgetsData) {
  let rows = asArray(statusData, "budgets");
  if (!rows.length) rows = asArray(statusData, "status");
  if (!rows.length) rows = asArray(budgetsData, "budgets");
  return rows.map((b) => ({
    id: b.id,
    name: pick(b, ["name", "category", "label"], "Budget"),
    category: pick(b, ["category", "name"], ""),
    limit: minorOf(b, ["limitMinor", "amountMinor", "limit", "amount", "budgetMinor"]),
    spent: minorOf(b, ["spentMinor", "spent", "usedMinor", "used"]),
    period: pick(b, ["period"], "monthly"),
  }));
}
function monthlySeries(transactions, months) {
  const map = new Map();
  const now = new Date();
  for (let i = (months || 6) - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = d.toISOString().slice(0, 7);
    map.set(key, { key, label: d.toLocaleDateString("en-GB", { month: "short" }), income: 0, expense: 0 });
  }
  (transactions || []).forEach((tx) => {
    const row = map.get(monthKey(pick(tx, ["date", "createdAt"], "")));
    if (!row) return;
    const amt = Math.abs(minorOf(tx));
    if (String(tx.type).toLowerCase() === "income") row.income += amt;
    else if (String(tx.type).toLowerCase() === "expense") row.expense += amt;
  });
  return Array.from(map.values());
}
function cashflowChart(series, title) {
  if (!series.length) return empty("No cashflow data yet", "Add transactions to see your chart.");
  const W = 720, H = 260, pad = 44, base = H - 34;
  const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
  const step = (W - pad * 2) / series.length;
  const bw = Math.min(26, step / 3);
  let bars = "";
  series.forEach((s, i) => {
    const cx = pad + step * i + step / 2;
    const ih = Math.round(((base - 18) * s.income) / max);
    const eh = Math.round(((base - 18) * s.expense) / max);
    bars += '<rect x="' + (cx - bw - 2) + '" y="' + (base - ih) + '" width="' + bw + '" height="' + ih + '" rx="4" fill="#15803d"><title>' +
      esc(s.label) + " income " + esc(money(s.income)) + "</title></rect>" +
      '<rect x="' + (cx + 2) + '" y="' + (base - eh) + '" width="' + bw + '" height="' + eh + '" rx="4" fill="#dc2626"><title>' +
      esc(s.label) + " expenses " + esc(money(s.expense)) + "</title></rect>" +
      '<text x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle">' + esc(s.label) + "</text>";
  });
  return '<svg class="chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(title || "Monthly cashflow chart") + '">' +
    '<line class="axis" x1="' + pad + '" y1="' + base + '" x2="' + (W - pad) + '" y2="' + base + '"/>' + bars +
    '<text x="' + pad + '" y="14">Max ' + esc(money(max)) + "</text></svg>" +
    '<p class="small muted"><span class="dot" style="background:#15803d;display:inline-block"></span> Income &nbsp; <span class="dot" style="background:#dc2626;display:inline-block"></span> Expenses</p>';
}
function categoryBreakdown(transactions) {
  const map = new Map();
  (transactions || []).forEach((tx) => {
    if (String(tx.type).toLowerCase() !== "expense") return;
    const cat = pick(tx, ["category"], "Other");
    map.set(cat, (map.get(cat) || 0) + Math.abs(minorOf(tx)));
  });
  return Array.from(map.entries()).map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
}
function breakdownHtml(rows) {
  if (!rows.length) return empty("No spending yet", "Expenses will break down by category here.");
  const max = Math.max(1, ...rows.map((r) => r.total));
  const sum = rows.reduce((a, r) => a + r.total, 0) || 1;
  return rows.slice(0, 8).map((r, i) =>
    '<div class="bar-row"><span>' + esc(r.name) + '</span><div class="bar"><span style="width:' +
    Math.round((r.total / max) * 100) + "%;background:" + PALETTE[i % PALETTE.length] + '"></span></div>' +
    '<span class="amount">' + esc(money(r.total)) + ' <span class="muted small">' + Math.round((r.total / sum) * 100) + "%</span></span></div>").join("");
}

/* ---------- Dashboard ---------- */
RENDERERS.dashboard = async (el) => {
  loading(el, 4);
  const [wallets, txData, statusData, budgetsData, notifData, overview] = await Promise.all([
    loadWallets(), safe(get("/api/transactions"), {}), safe(get("/api/budgets/status"), {}),
    safe(get("/api/budgets"), {}), safe(get("/api/notifications"), {}), safe(get("/api/analytics/overview"), {}),
  ]);
  await loadCategories();
  const transactions = asArray(txData, "transactions");
  const notifications = asArray(notifData, "notifications");
  const ov = (overview && (overview.overview || overview)) || {};
  const netWorth = pick(ov, ["netWorthMinor", "netWorth", "totalBalanceMinor"], null) != null
    ? minorOf(ov, ["netWorthMinor", "netWorth", "totalBalanceMinor"])
    : wallets.reduce((a, w) => a + minorOf(w, ["balanceMinor", "balance", "amountMinor"]), 0);
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(1, daysInMonth - now.getDate() + 1);
  const thisMonth = transactions.filter((t) => monthKey(pick(t, ["date", "createdAt"], "")) === today().slice(0, 7));
  const monthIncome = thisMonth.filter((t) => String(t.type).toLowerCase() === "income").reduce((a, t) => a + Math.abs(minorOf(t)), 0);
  const monthExpense = thisMonth.filter((t) => String(t.type).toLowerCase() === "expense").reduce((a, t) => a + Math.abs(minorOf(t)), 0);
  const budgets = budgetRows(statusData, budgetsData);
  const budgetLeft = budgets.reduce((a, b) => a + Math.max(0, b.limit - b.spent), 0);
  const safePerDay = pick(ov, ["safeToSpendPerDayMinor", "safeToSpendMinor"], null) != null
    ? minorOf(ov, ["safeToSpendPerDayMinor", "safeToSpendMinor"])
    : Math.round((budgets.length ? budgetLeft : Math.max(0, netWorth)) / daysLeft);
  const series = Array.isArray(ov.monthly) && ov.monthly.length
    ? ov.monthly.map((m) => ({ label: pick(m, ["label", "month"], ""), income: minorOf(m, ["incomeMinor", "income"]), expense: minorOf(m, ["expenseMinor", "expense", "expensesMinor"]) }))
    : monthlySeries(transactions, 6);

  el.innerHTML =
    '<div class="grid grid-4">' +
      '<div class="card hero"><div class="stat-label">Net worth</div><div class="stat-value">' + esc(money(netWorth)) + '</div><div class="muted small">Across ' + wallets.length + ' wallet(s)</div></div>' +
      '<div class="card"><div class="stat-label">Safe to spend / day</div><div class="stat-value">' + esc(money(safePerDay)) + '</div><div class="muted small">' + daysLeft + ' day(s) left this month</div></div>' +
      '<div class="card"><div class="stat-label">Income this month</div><div class="stat-value pos">' + esc(money(monthIncome)) + '</div><div class="muted small">Keep it flowing</div></div>' +
      '<div class="card"><div class="stat-label">Spent this month</div><div class="stat-value neg">' + esc(money(monthExpense)) + '</div><div class="muted small">Net ' + esc(money(monthIncome - monthExpense, { signed: true })) + '</div></div>' +
    "</div>" +

    '<section class="card" aria-label="Wallets"><div class="row between"><h2>Wallets</h2>' +
    '<button type="button" class="btn btn-ghost btn-sm" id="dash-add-wallet-toggle">+ Add wallet</button></div>' +
    (wallets.length
      ? '<div class="grid grid-3">' + wallets.map((w, i) =>
          '<div class="card" style="box-shadow:none"><div class="row between"><strong>' + esc(pick(w, ["name", "label"], "Wallet")) + "</strong>" +
          '<span class="chip">' + esc(pick(w, ["type", "kind"], "cash")) + "</span></div>" +
          '<div class="stat-value" style="color:' + PALETTE[i % PALETTE.length] + '">' + esc(money(minorOf(w, ["balanceMinor", "balance", "amountMinor"]))) + "</div>" +
          '<div class="row"><button type="button" class="btn btn-ghost btn-sm" data-rename-wallet="' + esc(w.id) + '">Rename</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-delete-wallet="' + esc(w.id) + '">Delete</button></div></div>').join("") + "</div>"
      : empty("No wallets yet", "Add cash, bKash, Nagad or a bank wallet to get started.")) +
    '<form id="dash-wallet-form" hidden><div class="form-grid">' +
      '<div><label for="wallet-name">Wallet name</label><input id="wallet-name" required placeholder="e.g. bKash"></div>' +
      '<div><label for="wallet-type">Type</label><select id="wallet-type"><option value="cash">Cash</option><option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="bank">Bank</option><option value="card">Card</option><option value="other">Other</option></select></div>' +
      '<div><label for="wallet-balance">Opening balance (BDT)</label><input id="wallet-balance" type="number" step="0.01" min="0" value="0"></div>' +
    '</div><button class="btn btn-primary" type="submit" style="margin-top:.8rem">Create wallet</button></form></section>' +

    '<div class="grid grid-2">' +
      '<section class="card" aria-label="Cashflow"><h2>Cashflow</h2>' + cashflowChart(series, "Cashflow, last 6 months") + "</section>" +
      '<section class="card" aria-label="Category breakdown"><h2>Where money went</h2>' + breakdownHtml(categoryBreakdown(thisMonth.length ? thisMonth : transactions)) + "</section>" +
    "</div>" +

    '<div class="grid grid-2">' +
      '<section class="card" aria-label="Budget pace"><div class="row between"><h2>Budget pace</h2><button type="button" class="btn btn-ghost btn-sm" data-go="budgets">All budgets</button></div>' +
      (budgets.length ? budgets.slice(0, 5).map((b) =>
        '<div><div class="row between"><strong>' + esc(b.name) + '</strong><span class="small muted">' + esc(money(b.spent)) + " of " + esc(money(b.limit)) + "</span></div>" +
        paceBar(b.spent, b.limit) + '<span class="small muted">' + esc(money(Math.max(0, b.limit - b.spent))) + " left</span></div>").join("")
        : empty("No budgets yet", "Create an envelope budget to track pace.")) + "</section>" +
      '<section class="card" aria-label="Notifications"><h2>Notifications</h2>' +
      (notifications.length ? '<div class="list">' + notifications.slice(0, 6).map((n) =>
        '<div class="list-item"><span aria-hidden="true">🔔</span><div class="list-main"><strong>' +
        esc(pick(n, ["title", "message", "text"], "Notification")) + '</strong><span class="muted small">' +
        esc(pick(n, ["body", "detail"], "")) + " " + esc(fmtDate(pick(n, ["createdAt", "date"], ""))) + "</span></div></div>").join("") + "</div>"
        : empty("All quiet", "Budget alerts and reminders will appear here.")) + "</section>" +
    "</div>" +

    '<section class="card" aria-label="Recent transactions"><div class="row between"><h2>Recent transactions</h2>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-go="transactions">View all</button></div>' +
    (transactions.length ? '<div class="list">' + transactions.slice(0, 8).map((t) => txRow(t, false)).join("") + "</div>"
      : empty("No transactions yet", "Add your first income or expense from Transactions.")) + "</section>";

  $$("[data-go]", el).forEach((b) => b.addEventListener("click", () => navigate(b.dataset.go)));
  $("#dash-add-wallet-toggle", el).addEventListener("click", () => { $("#dash-wallet-form", el).hidden = !$("#dash-wallet-form", el).hidden; });
  $("#dash-wallet-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await post("/api/wallets", { name: $("#wallet-name", el).value.trim(), type: $("#wallet-type", el).value, balanceMinor: toMinor($("#wallet-balance", el).value) || 0, openingBalanceMinor: toMinor($("#wallet-balance", el).value) || 0 });
      toast("Wallet created", "success");
      RENDERERS.dashboard(el);
    } catch (err) { toast(err.message, "error"); }
  });
  $$("[data-delete-wallet]", el).forEach((b) => b.addEventListener("click", async () => {
    if (!(await confirmAction("Delete this wallet? Its transactions may be removed too."))) return;
    try { await del("/api/wallets/" + encodeURIComponent(b.dataset.deleteWallet)); toast("Wallet deleted", "success"); RENDERERS.dashboard(el); }
    catch (err) { toast(err.message, "error"); }
  }));
  $$("[data-rename-wallet]", el).forEach((b) => b.addEventListener("click", async () => {
    const name = window.prompt("New wallet name:");
    if (!name || !name.trim()) return;
    try { await put("/api/wallets/" + encodeURIComponent(b.dataset.renameWallet), { name: name.trim() }); toast("Wallet renamed", "success"); RENDERERS.dashboard(el); }
    catch (err) { toast(err.message, "error"); }
  }));
};

/* ---------- Transactions ---------- */
RENDERERS.transactions = async (el) => {
  loading(el, 2);
  await Promise.all([loadWallets(), loadCategories()]);
  el.innerHTML =
    '<section class="card" aria-label="Add transaction"><h2>Add transaction</h2>' +
    '<form id="tx-form"><div class="form-grid">' +
      '<div><label for="tx-type">Type</label><select id="tx-type"><option value="expense">Expense</option><option value="income">Income</option><option value="transfer">Transfer</option></select></div>' +
      '<div><label for="tx-amount">Amount (BDT)</label><input id="tx-amount" type="number" step="0.01" min="0.01" required placeholder="250"></div>' +
      '<div><label for="tx-description">Description</label><input id="tx-description" required placeholder="e.g. Lunch at canteen"></div>' +
      '<div id="tx-wallet-wrap"><label for="tx-wallet">Wallet</label><select id="tx-wallet">' + walletOptions() + "</select></div>" +
      '<div id="tx-from-wrap" hidden><label for="tx-from">From wallet</label><select id="tx-from">' + walletOptions() + "</select></div>" +
      '<div id="tx-to-wrap" hidden><label for="tx-to">To wallet</label><select id="tx-to">' + walletOptions() + "</select></div>" +
      '<div id="tx-category-wrap"><label for="tx-category">Category</label><select id="tx-category">' + categoryOptions() + "</select></div>" +
      '<div><label for="tx-date">Date</label><input id="tx-date" type="date" value="' + today() + '"></div>' +
      '<div><label for="tx-tags">Tags (comma separated)</label><input id="tx-tags" placeholder="semester, hostel"></div>' +
    '</div><button class="btn btn-primary" type="submit" style="margin-top:.9rem">Save transaction</button></form></section>' +

    '<section class="card" aria-label="Transaction history"><h2>History</h2>' +
    '<form id="tx-filter" class="toolbar">' +
      '<div class="field"><label for="f-q">Search</label><input id="f-q" type="search" placeholder="Search description…"></div>' +
      '<div class="field"><label for="f-category">Category</label><select id="f-category"><option value="">All categories</option>' + categoryOptions() + "</select></div>" +
      '<div class="field"><label for="f-type">Type</label><select id="f-type"><option value="">All types</option><option value="income">Income</option><option value="expense">Expense</option><option value="transfer">Transfer</option></select></div>' +
      '<div class="field"><label for="f-from">From</label><input id="f-from" type="date"></div>' +
      '<div class="field"><label for="f-to">To</label><input id="f-to" type="date"></div>' +
      '<button class="btn btn-primary" type="submit">Filter</button>' +
      '<button class="btn btn-ghost" type="button" id="f-clear">Clear</button>' +
    '</form><div id="tx-results" style="margin-top:1rem"></div></section>';

  const typeSel = $("#tx-type", el);
  typeSel.addEventListener("change", () => {
    const transfer = typeSel.value === "transfer";
    $("#tx-wallet-wrap", el).hidden = transfer;
    $("#tx-category-wrap", el).hidden = transfer;
    $("#tx-from-wrap", el).hidden = !transfer;
    $("#tx-to-wrap", el).hidden = !transfer;
  });
  async function loadList() {
    const results = $("#tx-results", el);
    results.innerHTML = '<div class="skeleton" aria-busy="true" aria-label="Loading transactions"></div>';
    const params = new URLSearchParams();
    [["q", "#f-q"], ["category", "#f-category"], ["type", "#f-type"], ["from", "#f-from"], ["to", "#f-to"]]
      .forEach(([key, sel]) => { const v = $(sel, el).value.trim(); if (v) params.set(key, v); });
    try {
      params.set("limit", "200");
      const data = await get("/api/transactions?" + params.toString());
      const rows = asArray(data, "transactions");
      const income = rows.filter((t) => String(t.type).toLowerCase() === "income").reduce((a, t) => a + Math.abs(minorOf(t)), 0);
      const expense = rows.filter((t) => String(t.type).toLowerCase() === "expense").reduce((a, t) => a + Math.abs(minorOf(t)), 0);
      results.innerHTML =
        '<p class="muted small">Showing ' + rows.length + (Number(data.total) > rows.length ? " of " + Number(data.total) : "") + " transaction(s) · Income (shown) " + esc(money(income)) + " · Expenses (shown) " + esc(money(expense)) + " · Net (shown) " + esc(money(income - expense, { signed: true })) + "</p>" +
        (rows.length ? '<div class="list">' + rows.map((t) => txRow(t, true)).join("") + "</div>"
          : empty("No transactions match", "Try clearing filters, or add a new transaction above."));
      bindTxDeletes(results, loadList);
    } catch (err) {
      results.innerHTML = empty("Could not load transactions", err.message);
    }
  }
  $("#tx-filter", el).addEventListener("submit", (e) => { e.preventDefault(); loadList(); });
  $("#f-clear", el).addEventListener("click", () => { $("#tx-filter", el).reset(); loadList(); });
  $("#tx-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const amountMinor = toMinor($("#tx-amount", el).value);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) return toast("Enter a valid amount", "error");
    const base = { amountMinor, description: $("#tx-description", el).value.trim(), date: $("#tx-date", el).value || today() };
    try {
      if (typeSel.value === "transfer") {
        const fromWalletId = $("#tx-from", el).value, toWalletId = $("#tx-to", el).value;
        if (!fromWalletId || !toWalletId) return toast("Add at least two wallets first", "error");
        if (fromWalletId === toWalletId) return toast("Choose two different wallets", "error");
        await post("/api/transfers", Object.assign({ fromWalletId, toWalletId }, base));
        toast("Transfer saved", "success");
      } else {
        const walletId = $("#tx-wallet", el).value;
        if (!walletId) return toast("Add a wallet on the Dashboard first", "error");
        await post("/api/transactions", Object.assign({
          walletId, type: typeSel.value, category: $("#tx-category", el).value,
          tags: $("#tx-tags", el).value.split(",").map((t) => t.trim()).filter(Boolean),
        }, base));
        toast("Transaction saved", "success");
      }
      e.target.reset();
      $("#tx-date", el).value = today();
      typeSel.dispatchEvent(new Event("change"));
      await loadWallets();
      loadList();
    } catch (err) { toast(err.message, "error"); }
  });
  await loadList();
};

/* ---------- Budgets ---------- */
RENDERERS.budgets = async (el) => {
  loading(el, 3);
  const [statusData, budgetsData, txData] = await Promise.all([
    safe(get("/api/budgets/status"), {}), safe(get("/api/budgets"), {}), safe(getAllTransactions(), []),
  ]);
  await Promise.all([loadWallets(), loadCategories()]);
  const budgets = budgetRows(statusData, budgetsData);
  const transactions = txData;
  const monthIncome = transactions
    .filter((t) => String(t.type).toLowerCase() === "income" && monthKey(pick(t, ["date", "createdAt"], "")) === today().slice(0, 7))
    .reduce((a, t) => a + Math.abs(minorOf(t)), 0);
  const assigned = budgets.reduce((a, b) => a + b.limit, 0);
  const unassigned = pick(statusData, ["unassignedMinor", "unassigned"], null) != null
    ? minorOf(statusData, ["unassignedMinor", "unassigned"]) : monthIncome - assigned;
  const now = new Date();
  const monthPct = Math.round((now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()) * 100);

  el.innerHTML =
    '<div class="grid grid-3">' +
      '<div class="card"><div class="stat-label">Income this month</div><div class="stat-value pos">' + esc(money(monthIncome)) + "</div></div>" +
      '<div class="card"><div class="stat-label">Assigned to envelopes</div><div class="stat-value">' + esc(money(assigned)) + "</div></div>" +
      '<div class="card"><div class="stat-label">Zero-based unassigned</div><div class="stat-value ' + (unassigned < 0 ? "neg" : "pos") + '">' + esc(money(unassigned)) + '</div><div class="muted small">' +
        (unassigned > 0 ? "Give every taka a job — assign the rest." : unassigned < 0 ? "Over-assigned: trim an envelope." : "Perfect: every taka has a job.") + "</div></div>" +
    "</div>" +
    '<p class="muted small">Month progress: ' + monthPct + "% — an envelope spent faster than that is running hot.</p>" +
    (budgets.length
      ? '<div class="grid grid-3">' + budgets.map((b, i) => {
          const pct = b.limit > 0 ? Math.round((b.spent / b.limit) * 100) : 0;
          const pace = pct > monthPct + 10 ? "Running hot" : pct < monthPct - 10 ? "Under pace" : "On pace";
          return '<section class="card" aria-label="Budget ' + esc(b.name) + '"><div class="row between"><strong>' + esc(b.name) + '</strong><span class="chip">' + esc(b.period) + "</span></div>" +
            '<div class="stat-value" style="color:' + PALETTE[i % PALETTE.length] + '">' + esc(money(Math.max(0, b.limit - b.spent))) + ' <span class="small muted">left</span></div>' +
            paceBar(b.spent, b.limit) +
            '<div class="row between small muted"><span>' + esc(money(b.spent)) + " spent</span><span>" + pct + "% · " + pace + "</span><span>of " + esc(money(b.limit)) + "</span></div></section>";
        }).join("") + "</div>"
      : '<div class="card">' + empty("No budgets yet", "Create your first envelope below — food, transport, books…") + "</div>") +
    '<section class="card" aria-label="Add budget"><h2>Add budget envelope</h2>' +
    '<form id="budget-form"><div class="form-grid">' +
      '<div><label for="budget-category">Category</label><select id="budget-category">' + categoryOptions() + "</select></div>" +
      '<div><label for="budget-name">Name (optional)</label><input id="budget-name" placeholder="e.g. Canteen food"></div>' +
      '<div><label for="budget-limit">Limit (BDT)</label><input id="budget-limit" type="number" step="0.01" min="0.01" required placeholder="3000"></div>' +
      '<div><label for="budget-period">Period</label><select id="budget-period"><option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="semester">Semester</option></select></div>' +
    '</div><button class="btn btn-primary" type="submit" style="margin-top:.9rem">Create budget</button></form></section>';

  $("#budget-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const limitMinor = toMinor($("#budget-limit", el).value);
    if (!Number.isFinite(limitMinor) || limitMinor <= 0) return toast("Enter a valid limit", "error");
    try {
      await post("/api/budgets", {
        category: $("#budget-category", el).value,
        name: $("#budget-name", el).value.trim() || $("#budget-category", el).value,
        limitMinor, amountMinor: limitMinor, period: $("#budget-period", el).value,
      });
      toast("Budget created", "success");
      RENDERERS.budgets(el);
    } catch (err) { toast(err.message, "error"); }
  });
};

/* ---------- Goals ---------- */
function ring(pct) {
  const r = 42, c = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(100, pct));
  return '<svg class="ring" viewBox="0 0 104 104" role="img" aria-label="' + filled + '% saved">' +
    '<circle class="track" cx="52" cy="52" r="' + r + '"/>' +
    '<circle class="fill" cx="52" cy="52" r="' + r + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - filled / 100)).toFixed(1) + '"/>' +
    '<text x="52" y="58" text-anchor="middle">' + filled + "%</text></svg>";
}
RENDERERS.goals = async (el) => {
  loading(el, 3);
  const data = await safe(get("/api/goals"), {});
  const goals = asArray(data, "goals").map((g) => ({
    id: g.id, name: pick(g, ["name", "title", "label"], "Goal"),
    target: minorOf(g, ["targetMinor", "target", "amountMinor", "goalMinor"]),
    saved: minorOf(g, ["savedMinor", "saved", "currentMinor", "contributedMinor", "progressMinor"]),
    deadline: pick(g, ["deadline", "targetDate", "date"], ""),
  }));
  const totalSaved = goals.reduce((a, g) => a + g.saved, 0);
  const totalTarget = goals.reduce((a, g) => a + g.target, 0);
  el.innerHTML =
    '<div class="grid grid-3"><div class="card hero"><div class="stat-label">Saved towards goals</div><div class="stat-value">' + esc(money(totalSaved)) + '</div><div class="muted small">of ' + esc(money(totalTarget)) + " total target</div></div></div>" +
    (goals.length
      ? '<div class="grid grid-2">' + goals.map((g) => {
          const pct = g.target > 0 ? Math.round((g.saved / g.target) * 100) : 0;
          const left = Math.max(0, g.target - g.saved);
          let hint = left === 0 ? "Goal reached — celebrate!" : esc(money(left)) + " to go";
          if (g.deadline && left > 0) {
            const days = Math.ceil((new Date(g.deadline) - Date.now()) / 86400000);
            if (days > 0) hint += " · save " + esc(money(Math.ceil(left / Math.max(1, Math.ceil(days / 30))))) + "/month by " + esc(fmtDate(g.deadline));
          }
          return '<section class="card" aria-label="Goal ' + esc(g.name) + '"><div class="row" style="align-items:flex-start">' + ring(pct) +
            '<div class="list-main"><h3>' + esc(g.name) + '</h3><div class="stat-value">' + esc(money(g.saved)) + '</div>' +
            '<p class="muted small">of ' + esc(money(g.target)) + " · " + hint + "</p>" + paceBar(g.saved, g.target) + "</div></div>" +
            '<form class="row" data-contribute="' + esc(g.id) + '"><div class="field" style="flex:1"><label for="contribute-' + esc(g.id) + '">Contribute (BDT)</label>' +
            '<input id="contribute-' + esc(g.id) + '" type="number" step="0.01" min="0.01" required placeholder="500"></div>' +
            '<button class="btn btn-primary" type="submit" style="align-self:end">Add</button></form></section>';
        }).join("") + "</div>"
      : '<div class="card">' + empty("No goals yet", "A laptop, a semester trip, an emergency fund — start one below.") + "</div>") +
    '<section class="card" aria-label="Add goal"><h2>Add goal</h2><form id="goal-form"><div class="form-grid">' +
      '<div><label for="goal-name">Goal name</label><input id="goal-name" required placeholder="e.g. New laptop"></div>' +
      '<div><label for="goal-target">Target (BDT)</label><input id="goal-target" type="number" step="0.01" min="0.01" required placeholder="60000"></div>' +
      '<div><label for="goal-deadline">Deadline (optional)</label><input id="goal-deadline" type="date"></div>' +
    '</div><button class="btn btn-primary" type="submit" style="margin-top:.9rem">Create goal</button></form></section>';

  $$("[data-contribute]", el).forEach((form) => form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amountMinor = toMinor(form.querySelector("input").value);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) return toast("Enter a valid amount", "error");
    try {
      await post("/api/goals/" + encodeURIComponent(form.dataset.contribute) + "/contribute", { amountMinor });
      toast("Contribution saved", "success");
      RENDERERS.goals(el);
    } catch (err) { toast(err.message, "error"); }
  }));
  $("#goal-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const targetMinor = toMinor($("#goal-target", el).value);
    if (!Number.isFinite(targetMinor) || targetMinor <= 0) return toast("Enter a valid target", "error");
    try {
      await post("/api/goals", { name: $("#goal-name", el).value.trim(), targetMinor, deadline: $("#goal-deadline", el).value || undefined });
      toast("Goal created", "success");
      RENDERERS.goals(el);
    } catch (err) { toast(err.message, "error"); }
  });
};

/* ---------- Subscriptions ---------- */
function yearlyMinor(sub) {
  const amt = Math.abs(minorOf(sub, ["amountMinor", "amount", "priceMinor", "costMinor"]));
  const cycle = String(pick(sub, ["cycle", "billingCycle", "period", "frequency"], "monthly")).toLowerCase();
  if (cycle.includes("year") || cycle.includes("annual")) return amt;
  if (cycle.includes("week")) return amt * 52;
  if (cycle.includes("quarter")) return amt * 4;
  if (cycle.includes("day") || cycle.includes("daily")) return amt * 365;
  return amt * 12;
}
RENDERERS.subscriptions = async (el) => {
  loading(el, 3);
  const data = await safe(get("/api/subscriptions"), {});
  const subs = asArray(data, "subscriptions");
  const yearly = subs.reduce((a, s) => a + yearlyMinor(s), 0);
  el.innerHTML =
    '<div class="grid grid-3">' +
      '<div class="card hero"><div class="stat-label">Yearly subscription cost</div><div class="stat-value">' + esc(money(yearly)) + '</div><div class="muted small">Across ' + subs.length + " subscription(s)</div></div>" +
      '<div class="card"><div class="stat-label">Monthly equivalent</div><div class="stat-value">' + esc(money(Math.round(yearly / 12))) + "</div></div>" +
      '<div class="card"><div class="stat-label">Per day</div><div class="stat-value">' + esc(money(Math.round(yearly / 365))) + "</div></div>" +
    "</div>" +
    '<section class="card" aria-label="Subscriptions list"><h2>Your subscriptions</h2>' +
    (subs.length ? '<div class="table-wrap"><table><thead><tr><th>Name</th><th>Amount</th><th>Cycle</th><th>Next billing</th><th>Yearly</th></tr></thead><tbody>' +
      subs.map((s) => "<tr><td><strong>" + esc(pick(s, ["name", "title", "label"], "Subscription")) + "</strong>" +
        (pick(s, ["category"], "") ? '<br><span class="muted small">' + esc(s.category) + "</span>" : "") + "</td>" +
        "<td>" + esc(money(Math.abs(minorOf(s, ["amountMinor", "amount", "priceMinor", "costMinor"])))) + "</td>" +
        "<td>" + esc(pick(s, ["cycle", "billingCycle", "period", "frequency"], "monthly")) + "</td>" +
        "<td>" + esc(fmtDate(pick(s, ["nextBillingDate", "nextDate", "renewalDate", "date"], "")) || "—") + "</td>" +
        "<td>" + esc(money(yearlyMinor(s))) + "</td></tr>").join("") + "</tbody></table></div>"
      : empty("No subscriptions tracked", "Add streaming, cloud storage, course platforms — see the true yearly cost.")) + "</section>" +
    '<section class="card" aria-label="Add subscription"><h2>Add subscription</h2><form id="sub-form"><div class="form-grid">' +
      '<div><label for="sub-name">Name</label><input id="sub-name" required placeholder="e.g. Music streaming"></div>' +
      '<div><label for="sub-amount">Amount (BDT)</label><input id="sub-amount" type="number" step="0.01" min="0.01" required placeholder="199"></div>' +
      '<div><label for="sub-cycle">Billing cycle</label><select id="sub-cycle"><option value="monthly">Monthly</option><option value="yearly">Yearly</option><option value="weekly">Weekly</option><option value="quarterly">Quarterly</option></select></div>' +
      '<div><label for="sub-next">Next billing date</label><input id="sub-next" type="date"></div>' +
      '<div><label for="sub-category">Category</label><input id="sub-category" placeholder="Entertainment"></div>' +
    '</div><button class="btn btn-primary" type="submit" style="margin-top:.9rem">Add subscription</button></form></section>';

  $("#sub-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const amountMinor = toMinor($("#sub-amount", el).value);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) return toast("Enter a valid amount", "error");
    try {
      await post("/api/subscriptions", {
        name: $("#sub-name", el).value.trim(), amountMinor, cycle: $("#sub-cycle", el).value,
        nextBillingDate: $("#sub-next", el).value || undefined, category: $("#sub-category", el).value.trim() || undefined,
      });
      toast("Subscription added", "success");
      RENDERERS.subscriptions(el);
    } catch (err) { toast(err.message, "error"); }
  });
};

/* ---------- Groups & Splits ---------- */
function groupMembers(group) {
  const raw = (group && (group.members || group.people)) || [];
  return (Array.isArray(raw) ? raw : []).map((m) =>
    typeof m === "string" ? { id: m, name: m } : { id: pick(m, ["id", "name"], ""), name: pick(m, ["name", "label"], "Member") });
}
function settleUp(balances) {
  /* balances: [{name, amount}] positive = is owed money. Greedy minimal transfers. */
  const debtors = balances.filter((b) => b.amount < 0).map((b) => ({ name: b.name, left: -b.amount })).sort((a, b) => b.left - a.left);
  const creditors = balances.filter((b) => b.amount > 0).map((b) => ({ name: b.name, left: b.amount })).sort((a, b) => b.left - a.left);
  const out = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Math.min(debtors[i].left, creditors[j].left);
    if (pay > 0) out.push({ from: debtors[i].name, to: creditors[j].name, amount: pay });
    debtors[i].left -= pay; creditors[j].left -= pay;
    if (debtors[i].left === 0) i++;
    if (creditors[j].left === 0) j++;
  }
  return out;
}
RENDERERS.groups = async (el) => {
  loading(el, 2);
  const data = await safe(get("/api/groups"), {});
  state.groups = asArray(data, "groups");
  if (!state.selectedGroup && state.groups.length) state.selectedGroup = state.groups[0].id;
  const group = state.groups.find((g) => String(g.id) === String(state.selectedGroup)) || null;
  const members = groupMembers(group);
  let balances = [], settlements = [];
  if (group) {
    const bData = await safe(get("/api/groups/" + encodeURIComponent(group.id) + "/balances"), {});
    const raw = bData.balances || bData.members || bData;
    if (Array.isArray(raw)) {
      balances = raw.map((b) => ({
        name: pick(b, ["name", "member", "memberName", "label"], "Member"),
        amount: minorOf(b, ["balanceMinor", "balance", "amountMinor", "netMinor", "amount"]),
      }));
    } else if (raw && typeof raw === "object") {
      balances = Object.entries(raw).map(([name, v]) => ({
        name, amount: typeof v === "object" ? minorOf(v, ["balanceMinor", "balance", "amountMinor"]) : Math.round(Number(v) || 0),
      }));
    }
    settlements = asArray(bData, "settlements").length ? asArray(bData, "settlements") : asArray(bData, "settleUp");
    if (!settlements.length) settlements = settleUp(balances);
  }
  const memberOptions = members.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + "</option>").join("");

  el.innerHTML =
    '<section class="card" aria-label="Groups"><div class="row between"><h2>Your groups</h2></div>' +
    (state.groups.length
      ? '<div class="row" role="group" aria-label="Choose group">' + state.groups.map((g) =>
          '<button type="button" class="btn ' + (group && String(g.id) === String(group.id) ? "btn-primary" : "btn-ghost") + '" data-group="' + esc(g.id) + '">' +
          esc(pick(g, ["name", "title", "label"], "Group")) + "</button>").join("") + "</div>"
      : empty("No groups yet", "Create a group for roommates, a study circle or a trip.")) +
    '<form id="group-form" class="row" style="margin-top:1rem"><div class="field" style="flex:1"><label for="group-name">New group name</label>' +
    '<input id="group-name" required placeholder="e.g. Hostel room 4"></div>' +
    '<button class="btn btn-primary" type="submit" style="align-self:end">Create group</button></form></section>' +

    (group
      ? '<div class="grid grid-2">' +
        '<section class="card" aria-label="Members"><h2>Members — ' + esc(pick(group, ["name"], "Group")) + "</h2>" +
        (members.length ? '<div class="list">' + members.map((m, i) =>
          '<div class="list-item"><span class="avatar" style="background:' + PALETTE[i % PALETTE.length] + '">' + esc(String(m.name).charAt(0).toUpperCase()) + '</span><div class="list-main"><strong>' + esc(m.name) + "</strong></div></div>").join("") + "</div>"
          : empty("No members yet", "Add everyone who shares expenses.")) +
        '<form id="member-form" class="row" style="margin-top:1rem"><div class="field" style="flex:1"><label for="member-name">Member name</label>' +
        '<input id="member-name" required placeholder="e.g. Arif"></div>' +
        '<button class="btn btn-primary" type="submit" style="align-self:end">Add member</button></form></section>' +

        '<section class="card" aria-label="Balances and settle up"><h2>Balances</h2>' +
        (balances.length ? '<div class="list">' + balances.map((b) =>
          '<div class="list-item"><div class="list-main"><strong>' + esc(b.name) + '</strong><span class="muted small">' +
          (b.amount > 0 ? "is owed money" : b.amount < 0 ? "owes money" : "settled up") + '</span></div>' +
          '<span class="amount ' + (b.amount >= 0 ? "pos" : "neg") + '">' + esc(money(b.amount, { signed: true })) + "</span></div>").join("") + "</div>"
          : empty("No balances yet", "Add a split expense to see who owes whom.")) +
        "<h3 style=\"margin-top:1rem\">Settle up</h3>" +
        (settlements.length ? '<div class="list">' + settlements.map((s) =>
          '<div class="list-item"><div class="list-main"><strong>' + esc(pick(s, ["from", "fromName", "payer"], "?")) + " → " + esc(pick(s, ["to", "toName", "payee"], "?")) + "</strong></div>" +
          '<span class="amount">' + esc(money(Math.abs(minorOf(s, ["amountMinor", "amount"])))) + "</span></div>").join("") + "</div>"
          : '<p class="muted">Everyone is settled. Nice.</p>') + "</section>" +
        "</div>" +

        '<section class="card" aria-label="Add split expense"><h2>Add split expense</h2>' +
        (members.length >= 2
          ? '<form id="split-form"><div class="form-grid">' +
            '<div><label for="split-description">Description</label><input id="split-description" required placeholder="e.g. Groceries"></div>' +
            '<div><label for="split-amount">Total amount (BDT)</label><input id="split-amount" type="number" step="0.01" min="0.01" required placeholder="1200"></div>' +
            '<div><label for="split-paidby">Paid by</label><select id="split-paidby">' + memberOptions + "</select></div>" +
            '<div><label for="split-type">Split type</label><select id="split-type"><option value="equal">Equal split</option><option value="custom">Custom shares</option></select></div>' +
            "</div>" +
            '<fieldset id="split-shares" hidden style="border:1px solid var(--border);border-radius:12px;margin-top:1rem"><legend>Custom shares (BDT each)</legend><div class="form-grid">' +
            members.map((m) => '<div><label for="share-' + esc(m.id) + '">' + esc(m.name) + '</label><input id="share-' + esc(m.id) + '" data-share="' + esc(m.id) + '" type="number" step="0.01" min="0" value="0"></div>').join("") +
            "</div></fieldset>" +
            '<div id="split-preview" class="muted small" style="margin-top:.8rem" aria-live="polite"></div>' +
            '<button class="btn btn-primary" type="submit" style="margin-top:.8rem">Add split expense</button></form>'
          : empty("Add at least two members", "Splits need two or more people.")) + "</section>"
      : "");

  $$("[data-group]", el).forEach((b) => b.addEventListener("click", () => { state.selectedGroup = b.dataset.group; RENDERERS.groups(el); }));
  $("#group-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const created = await post("/api/groups", { name: $("#group-name", el).value.trim() });
      state.selectedGroup = pick(created.group || created, ["id"], state.selectedGroup);
      toast("Group created", "success");
      RENDERERS.groups(el);
    } catch (err) { toast(err.message, "error"); }
  });
  if (!group) return;
  $("#member-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await post("/api/groups/" + encodeURIComponent(group.id) + "/members", { name: $("#member-name", el).value.trim() });
      toast("Member added", "success");
      RENDERERS.groups(el);
    } catch (err) { toast(err.message, "error"); }
  });
  const splitForm = $("#split-form", el);
  if (splitForm) {
    const updatePreview = () => {
      const total = toMinor($("#split-amount", el).value) || 0;
      const custom = $("#split-type", el).value === "custom";
      $("#split-shares", el).hidden = !custom;
      if (!total) { $("#split-preview", el).textContent = ""; return; }
      if (custom) {
        const sum = $$("[data-share]", el).reduce((a, input) => a + (toMinor(input.value) || 0), 0);
        $("#split-preview", el).textContent = "Shares total " + money(sum) + " of " + money(total) + (sum === total ? " — balanced." : " — difference " + money(total - sum) + ".");
      } else {
        $("#split-preview", el).textContent = "Each of " + members.length + " members owes " + money(Math.round(total / members.length)) + ".";
      }
    };
    splitForm.addEventListener("input", updatePreview);
    splitForm.addEventListener("change", updatePreview);
    splitForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const amountMinor = toMinor($("#split-amount", el).value);
      if (!Number.isFinite(amountMinor) || amountMinor <= 0) return toast("Enter a valid amount", "error");
      const splitType = $("#split-type", el).value;
      let shares;
      if (splitType === "custom") {
        shares = $$("[data-share]", el).map((input) => ({ memberId: input.dataset.share, name: input.dataset.share, amountMinor: toMinor(input.value) || 0 }));
        const sum = shares.reduce((a, s) => a + s.amountMinor, 0);
        if (sum !== amountMinor) return toast("Custom shares must add up to the total (" + money(amountMinor) + ")", "error");
      } else {
        const each = Math.floor(amountMinor / members.length);
        shares = members.map((m, i) => ({ memberId: m.id, name: m.name, amountMinor: each + (i === 0 ? amountMinor - each * members.length : 0) }));
      }
      try {
        await post("/api/groups/" + encodeURIComponent(group.id) + "/expenses", {
          description: $("#split-description", el).value.trim(), amountMinor,
          paidBy: $("#split-paidby", el).value, splitType, shares,
        });
        toast("Split expense added", "success");
        RENDERERS.groups(el);
      } catch (err) { toast(err.message, "error"); }
    });
  }
};

/* ---------- Analytics ---------- */
RENDERERS.analytics = async (el) => {
  loading(el, 3);
  const [overview, transactions] = await Promise.all([safe(get("/api/analytics/overview"), {}), safe(getAllTransactions(), [])]);
  const ov = (overview && (overview.overview || overview)) || {};
  const series = Array.isArray(ov.monthly) && ov.monthly.length
    ? ov.monthly.map((m) => ({ label: pick(m, ["label", "month"], ""), income: minorOf(m, ["incomeMinor", "income"]), expense: minorOf(m, ["expenseMinor", "expense", "expensesMinor"]) }))
    : monthlySeries(transactions, 12);
  const catRows = Array.isArray(ov.categories) && ov.categories.length
    ? ov.categories.map((c) => ({ name: pick(c, ["name", "category"], "Other"), total: Math.abs(minorOf(c, ["totalMinor", "total", "amountMinor", "amount"])) })).sort((a, b) => b.total - a.total)
    : categoryBreakdown(transactions);
  const totalIncome = series.reduce((a, s) => a + s.income, 0);
  const totalExpense = series.reduce((a, s) => a + s.expense, 0);
  const savingsRate = totalIncome > 0 ? Math.round(((totalIncome - totalExpense) / totalIncome) * 100) : 0;

  /* Heatmap: last 35 days of daily spending (or server-provided heatmap). */
  let heat = [];
  if (Array.isArray(ov.heatmap) && ov.heatmap.length) {
    heat = ov.heatmap.slice(-35).map((h) => ({ date: pick(h, ["date"], ""), total: Math.abs(minorOf(h, ["totalMinor", "total", "amountMinor", "amount"])) }));
  } else {
    const byDay = new Map();
    transactions.forEach((t) => {
      if (String(t.type).toLowerCase() !== "expense") return;
      const key = String(pick(t, ["date", "createdAt"], "")).slice(0, 10);
      byDay.set(key, (byDay.get(key) || 0) + Math.abs(minorOf(t)));
    });
    for (let i = 34; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().slice(0, 10);
      heat.push({ date: key, total: byDay.get(key) || 0 });
    }
  }
  const heatMax = Math.max(1, ...heat.map((h) => h.total));

  /* Forecast: server value, else average daily spend projected to month end. */
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthExpense = transactions
    .filter((t) => String(t.type).toLowerCase() === "expense" && monthKey(pick(t, ["date", "createdAt"], "")) === today().slice(0, 7))
    .reduce((a, t) => a + Math.abs(minorOf(t)), 0);
  const forecast = pick(ov, ["forecastMinor", "forecast", "projectedSpendMinor"], null) != null
    ? minorOf(ov, ["forecastMinor", "forecast", "projectedSpendMinor"])
    : Math.round((monthExpense / Math.max(1, now.getDate())) * daysInMonth);
  const topCategory = catRows[0];

  el.innerHTML =
    '<div class="grid grid-4">' +
      '<div class="card"><div class="stat-label">Income (period)</div><div class="stat-value pos">' + esc(money(totalIncome)) + "</div></div>" +
      '<div class="card"><div class="stat-label">Expenses (period)</div><div class="stat-value neg">' + esc(money(totalExpense)) + "</div></div>" +
      '<div class="card"><div class="stat-label">Savings rate</div><div class="stat-value">' + savingsRate + '%</div><div class="muted small">' + (savingsRate >= 20 ? "Healthy — above the 20% rule." : "Aim for 20% if you can.") + "</div></div>" +
      '<div class="card"><div class="stat-label">Top category</div><div class="stat-value">' + esc(topCategory ? topCategory.name : "—") + '</div><div class="muted small">' + (topCategory ? esc(money(topCategory.total)) : "No spending yet") + "</div></div>" +
    "</div>" +
    '<section class="card" aria-label="Monthly cashflow"><h2>Monthly cashflow</h2>' + cashflowChart(series, "Monthly cashflow, last 12 months") + "</section>" +
    '<div class="grid grid-2">' +
      '<section class="card" aria-label="Category breakdown"><h2>Category breakdown</h2>' + breakdownHtml(catRows) + "</section>" +
      '<section class="card" aria-label="Spending heatmap"><h2>Spending heatmap</h2><p class="muted small">Daily spending, last 35 days. Darker = more spent.</p>' +
      '<div class="heatmap" role="img" aria-label="Heatmap of daily spending for the last 35 days">' +
      heat.map((h) => {
        const level = h.total === 0 ? 0 : Math.min(5, Math.ceil((h.total / heatMax) * 5));
        return '<div class="heat-cell heat-' + level + '" title="' + esc(h.date) + ": " + esc(money(h.total)) + '">' + esc(String(h.date).slice(8)) + "</div>";
      }).join("") + "</div></section>" +
    "</div>" +
    '<section class="card" aria-label="Forecast"><h2>Forecast</h2>' +
    '<div class="grid grid-3">' +
      '<div><div class="stat-label">Spent so far this month</div><div class="stat-value">' + esc(money(monthExpense)) + "</div></div>" +
      '<div><div class="stat-label">Projected month-end spend</div><div class="stat-value">' + esc(money(forecast)) + "</div></div>" +
      '<div><div class="stat-label">Average per day</div><div class="stat-value">' + esc(money(Math.round(monthExpense / Math.max(1, now.getDate())))) + "</div></div>" +
    "</div><p class=\"muted small\">Projection assumes spending continues at this month's daily pace. " +
    (forecast > monthExpense * 1.5 && monthExpense > 0 ? "That pace is steep — check your budgets." : "Keep an eye on budget pace to stay on track.") + "</p></section>";
};

/* ---------- Import / Export ---------- */
const CSV_SAMPLES = {
  generic: "date,description,amount,type,category\n2026-12-01,Allowance,5000,income,Allowance\n2026-12-02,Canteen lunch,-180,expense,Food",
  bkash: "Date,Transaction Type,Amount,Description\n01/12/2026,Cash In,5000,Allowance from home\n02/12/2026,Payment,180,Canteen lunch",
  bank: "Date,Narration,Debit,Credit,Balance\n2026-12-01,Scholarship credit,,15000,15000\n2026-12-02,Book shop,850,,14150",
};
RENDERERS.import = async (el) => {
  el.innerHTML =
    '<section class="card" aria-label="Import CSV"><h2>Import transactions (CSV)</h2>' +
    '<p class="muted small">Paste CSV or choose a file, pick the template that matches your source, then import. Amounts are in BDT.</p>' +
    '<form id="import-form">' +
      '<div class="form-grid">' +
        '<div><label for="import-template">Template</label><select id="import-template">' +
          '<option value="generic">Generic (date, description, amount, type, category)</option>' +
          '<option value="bkash">bKash statement</option>' +
          '<option value="bank">Bank statement (debit / credit)</option></select></div>' +
        '<div><label for="import-file">CSV file</label><input id="import-file" type="file" accept=".csv,text/csv,text/plain"></div>' +
      "</div>" +
      '<label for="import-csv">CSV content</label><textarea id="import-csv" placeholder="Paste CSV rows here…"></textarea>' +
      '<div class="row" style="margin-top:.8rem"><button class="btn btn-primary" type="submit">Import</button>' +
      '<button class="btn btn-ghost" type="button" id="import-sample">Load sample</button></div>' +
      '<div id="import-result" style="margin-top:1rem" aria-live="polite"></div>' +
    "</form></section>" +
    '<section class="card" aria-label="Export and backup"><h2>Export &amp; backup</h2>' +
    '<p class="muted small">Download your transactions as CSV, or a full JSON backup you can keep anywhere.</p>' +
    '<div class="row"><a class="btn btn-primary" href="/api/export/transactions.csv" download>Download transactions CSV</a>' +
    '<button class="btn btn-ghost" type="button" id="backup-btn">Download JSON backup</button></div></section>';

  $("#import-sample", el).addEventListener("click", () => {
    $("#import-csv", el).value = CSV_SAMPLES[$("#import-template", el).value] || CSV_SAMPLES.generic;
    toast("Sample loaded — edit it or import as-is");
  });
  $("#import-file", el).addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    $("#import-csv", el).value = await file.text();
    toast("File loaded: " + file.name);
  });
  $("#import-form", el).addEventListener("submit", async (e) => {
    e.preventDefault();
    const csv = $("#import-csv", el).value.trim();
    if (!csv) return toast("Paste CSV content or choose a file first", "error");
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Importing…";
    try {
      const result = await post("/api/import", { csv, template: $("#import-template", el).value });
      const imported = pick(result, ["imported", "count", "created", "rows"], null);
      const skipped = pick(result, ["skipped", "errors", "failed"], null);
      $("#import-result", el).innerHTML = '<div class="card" style="box-shadow:none"><strong>Import complete.</strong> ' +
        (imported != null ? esc(imported) + " row(s) imported. " : "") +
        (skipped != null ? esc(Array.isArray(skipped) ? skipped.length : skipped) + " row(s) skipped." : "") +
        (result.message ? esc(result.message) : "") + "</div>";
      toast("Import complete", "success");
      await loadWallets();
    } catch (err) {
      $("#import-result", el).innerHTML = '<p class="form-error" role="alert">' + esc(err.message) + "</p>";
      toast(err.message, "error");
    } finally { btn.disabled = false; btn.textContent = "Import"; }
  });
  $("#backup-btn", el).addEventListener("click", async (e) => {
    e.target.disabled = true; e.target.textContent = "Preparing backup…";
    try {
      const backup = await get("/api/export/backup.json");
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "semesterledger-backup-" + today() + ".json";
      a.click();
      URL.revokeObjectURL(url);
      toast("Backup downloaded", "success");
    } catch (err) { toast(err.message, "error"); }
    finally { e.target.disabled = false; e.target.textContent = "Download JSON backup"; }
  });
};

/* ---------- Settings / Admin ---------- */
RENDERERS.settings = async (el) => {
  loading(el, 2);
  const user = state.user || {};
  const isAdmin = Boolean(user.isAdmin || user.admin || String(user.role || "").toLowerCase() === "admin");
  let adminHtml = "";
  if (isAdmin) {
    const statsData = await safe(get("/api/admin/stats"), null);
    const stats = (statsData && (statsData.stats || statsData)) || {};
    const entries = Object.entries(stats).filter(([, v]) => typeof v !== "object" || v === null);
    adminHtml = '<section class="card" aria-label="Admin statistics"><h2>Admin statistics</h2>' +
      (statsData && entries.length
        ? '<div class="grid grid-4">' + entries.map(([k, v]) =>
            '<div class="card" style="box-shadow:none"><div class="stat-label">' + esc(k.replace(/([A-Z])/g, " $1")) + '</div><div class="stat-value">' + esc(v) + "</div></div>").join("") + "</div>"
        : empty("No admin stats available", "The server returned no statistics.")) + "</section>";
  }
  const theme = document.documentElement.dataset.theme || "light";
  el.innerHTML =
    '<section class="card" aria-label="Profile"><h2>Profile</h2>' +
    '<div class="list">' +
      '<div class="list-item"><div class="list-main"><strong>' + esc(pick(user, ["name"], "Student")) + '</strong><span class="muted small">Name</span></div></div>' +
      '<div class="list-item"><div class="list-main"><strong>' + esc(pick(user, ["email"], "—")) + '</strong><span class="muted small">Email</span></div></div>' +
      '<div class="list-item"><div class="list-main"><strong>' + esc(pick(user, ["role"], isAdmin ? "admin" : "student")) + '</strong><span class="muted small">Role</span></div>' +
      (isAdmin ? '<span class="chip income">admin</span>' : "") + "</div>" +
    "</div></section>" +
    '<section class="card" aria-label="Preferences"><h2>Preferences</h2>' +
    '<div class="row between"><div><strong>Colour theme</strong><p class="muted small" style="margin:.2rem 0">Currently ' + esc(theme) + ". Your choice is saved on this device.</p></div>" +
    '<button type="button" class="btn btn-primary" id="settings-theme">Toggle theme</button></div>' +
    '<div class="row between" style="margin-top:1rem"><div><strong>Session</strong><p class="muted small" style="margin:.2rem 0">Signed in as ' + esc(pick(user, ["email"], "")) + "</p></div>" +
    '<button type="button" class="btn btn-ghost" id="settings-logout">Log out</button></div></section>' +
    adminHtml +
    '<section class="card" aria-label="About"><h2>About SemesterLedger</h2>' +
    '<p class="muted">A self-hosted student finance platform: wallets, envelope budgets, goals, subscriptions, group splits, analytics and CSV import — your data stays on your own server. Amounts are stored in integer minor units and shown in BDT.</p></section>';

  $("#settings-theme", el).addEventListener("click", () => { toggleTheme(); RENDERERS.settings(el); });
  $("#settings-logout", el).addEventListener("click", () => $("#logout-btn").click());
};

/* ---------- init ---------- */
(async function init() {
  try { const t = localStorage.getItem("sl-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* private mode */ }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* offline shell is optional */ });
  }
  try {
    const me = await get("/api/me");
    state.user = me.user || (me.email || me.name ? me : null);
    if (!state.user) throw new Error("not signed in");
    showApp();
    await Promise.all([loadWallets(), loadCategories()]);
    const fromHash = location.hash.replace("#", "");
    navigate(SCREENS[fromHash] ? fromHash : "dashboard");
  } catch (e) {
    showAuth();
    // Shareable demo link: /?demo=1 signs into the seeded demo account.
    if (new URLSearchParams(location.search).has("demo")) $("#demo-login").click();
  }
})();
