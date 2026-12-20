// Hive Purge — ICP on-chain leaderboard panel (bundled with esbuild into dist/icp-leaderboard.js)
import { Actor, HttpAgent } from "@dfinity/agent";
import { Ed25519KeyIdentity } from "@dfinity/identity";
import { IDL } from "@dfinity/candid";

const STAGES = ["Ash Gates", "Blood Chapel", "Choir Gullet", "Vent Heart"];
const ID_KEY = "hive-purge-icp-identity";
const NAME_KEY = "hive-purge-icp-callsign";
const PENDING_KEY = "hive-purge-icp-pending";
const TOP_N = 10;

const idlFactory = ({ IDL }) => {
  const Entry = IDL.Record({
    rank: IDL.Nat, callsign: IDL.Text, score: IDL.Nat, stage: IDL.Nat, stageName: IDL.Text,
    wave: IDL.Nat, kills: IDL.Nat, timestampNs: IDL.Int, submitter: IDL.Principal,
  });
  const SubmitResult = IDL.Variant({
    ok: IDL.Record({ entry: Entry, improved: IDL.Bool, totalRuns: IDL.Nat }),
    err: IDL.Text,
  });
  return IDL.Service({
    submitScore: IDL.Func([IDL.Text, IDL.Nat, IDL.Nat, IDL.Nat], [SubmitResult], []),
    getTopScores: IDL.Func([IDL.Nat], [IDL.Vec(Entry)], ["query"]),
    getTotalRuns: IDL.Func([], [IDL.Nat], ["query"]),
    getBestFor: IDL.Func([IDL.Principal], [IDL.Opt(Entry)], ["query"]),
    getStats: IDL.Func([], [IDL.Record({ players: IDL.Nat, totalRuns: IDL.Nat, scoring: IDL.Text })], ["query"]),
  });
};

// ---------- config / identity ----------
let cfg = null;
async function loadConfig() {
  if (cfg) return cfg;
  const r = await fetch("./icp-config.json", { cache: "no-store" });
  if (!r.ok) throw new Error("config " + r.status);
  cfg = await r.json();
  if (!cfg.leaderboardCanisterId) throw new Error("no canister id");
  return cfg;
}

function isLocalHost() {
  const h = location.hostname;
  return h === "localhost" || h.endsWith(".localhost") || h === "127.0.0.1" || h === "[::1]";
}

function loadIdentity() {
  try {
    const raw = localStorage.getItem(ID_KEY);
    if (raw) return Ed25519KeyIdentity.fromJSON(raw);
  } catch {}
  const id = Ed25519KeyIdentity.generate();
  try { localStorage.setItem(ID_KEY, JSON.stringify(id.toJSON())); } catch {}
  return id;
}

let actorPromise = null;
async function getActor() {
  if (!actorPromise) {
    actorPromise = (async () => {
      const c = await loadConfig();
      const identity = loadIdentity();
      const agent = await HttpAgent.create({ identity, host: location.origin });
      if (isLocalHost()) await agent.fetchRootKey();
      return { actor: Actor.createActor(idlFactory, { agent, canisterId: c.leaderboardCanisterId }), identity };
    })().catch((e) => { actorPromise = null; throw e; });
  }
  return actorPromise;
}

function withTimeout(p, ms = 8000) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
}

// ---------- run tracking (reads the game's own DOM; game code untouched) ----------
const $ = (id) => document.getElementById(id);
const num = (el) => Math.max(0, parseInt((el && el.textContent) || "0", 10) || 0);

function stageFromName(name) {
  const i = STAGES.indexOf((name || "").trim());
  return i < 0 ? null : i + 1;
}
function stageFromWave(w) { return w >= 10 ? 4 : w >= 7 ? 3 : w >= 4 ? 2 : 1; }

let run = { maxStage: 1, maxWave: 1, maxKills: 0, startedAt: 0, submitted: false, over: null };

function resetRun() {
  run = { maxStage: stageFromName($("stage-name").textContent) || 1, maxWave: Math.max(1, num($("wave-num"))), maxKills: num($("kill-num")), startedAt: Date.now(), submitted: false, over: null };
}

function sampleHud() {
  const w = num($("wave-num"));
  const k = num($("kill-num"));
  const s = stageFromName($("stage-name").textContent);
  if (w > run.maxWave) run.maxWave = w;
  if (k > run.maxKills) run.maxKills = k;
  if (s && s > run.maxStage) run.maxStage = s;
}

function currentRun() {
  const wave = Math.max(1, run.maxWave);
  const stage = Math.max(run.maxStage, stageFromWave(wave));
  return { stage: Math.min(4, stage), wave, kills: run.maxKills };
}

// ---------- UI ----------
const css = `
#icp-lb-toggle{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:calc(10px + env(safe-area-inset-right,0px));z-index:40;width:auto;min-height:36px;padding:0 12px;background:rgba(20,10,8,.82);color:var(--amber,#e7a24a);border:1px solid rgba(231,162,74,.55);font:inherit;font-size:12px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;cursor:pointer}
#icp-lb-toggle[hidden]{display:none}
#icp-lb{position:fixed;inset:0;z-index:45;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(8,4,3,.72);backdrop-filter:blur(2px)}
#icp-lb[hidden]{display:none}
#icp-lb .icp-panel{width:min(560px,100%);max-height:calc(100dvh - 28px);overflow:auto;background:linear-gradient(180deg,rgba(34,18,13,.97),rgba(16,8,6,.98));border:1px solid rgba(231,162,74,.45);box-shadow:0 0 0 1px rgba(0,0,0,.6),0 18px 60px rgba(0,0,0,.7),inset 0 0 40px rgba(157,42,34,.12);padding:18px 18px 16px;color:var(--bone,#e7d8c4)}
#icp-lb .icp-kicker{margin:0 0 4px;letter-spacing:.22em;text-transform:uppercase;color:var(--amber,#e7a24a);font-size:11px}
#icp-lb h2{font-family:Palatino,Palatino Linotype,Georgia,serif;font-weight:500;letter-spacing:.12em;margin:0 0 8px;font-size:clamp(24px,6vw,34px);color:var(--bone,#e7d8c4);text-transform:none}
#icp-lb .icp-status{margin:0 0 10px;font-size:13px;color:var(--bone-dim,rgba(231,216,196,.72));min-height:18px}
#icp-lb .icp-status.bad{color:#d9645a}
#icp-lb .icp-status.good{color:var(--amber,#e7a24a)}
#icp-lb table{width:100%;border-collapse:collapse;font-size:14px;margin:0 0 12px}
#icp-lb th{font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:rgba(231,162,74,.75);text-align:left;padding:4px 6px;border-bottom:1px solid rgba(231,216,196,.25);font-weight:600}
#icp-lb td{padding:6px;border-bottom:1px solid rgba(231,216,196,.12)}
#icp-lb td.n,#icp-lb th.n{text-align:right;font-variant-numeric:tabular-nums}
#icp-lb tr.me td{color:var(--amber,#e7a24a)}
#icp-lb .icp-empty{padding:12px 6px;color:var(--bone-dim,rgba(231,216,196,.72));font-style:italic}
#icp-lb .icp-run{border:1px solid rgba(231,216,196,.25);padding:10px;margin:0 0 10px}
#icp-lb .icp-run p{margin:0 0 8px;font-size:14px}
#icp-lb .icp-row{display:flex;gap:8px}
#icp-lb input{flex:1;min-width:0;min-height:46px;background:rgba(0,0,0,.35);border:1px solid rgba(231,216,196,.35);color:var(--bone,#e7d8c4);font:inherit;padding:0 10px;letter-spacing:.08em}
#icp-lb input:focus{outline:1px solid var(--amber,#e7a24a)}
#icp-lb button{width:auto;min-height:46px;padding:0 14px;font-size:13px}
#icp-lb button.ghost{background:transparent;color:var(--bone,#e7d8c4);border:1px solid rgba(231,216,196,.45)}
#icp-lb .icp-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:6px}
#icp-lb .icp-foot small{color:var(--bone-dim,rgba(231,216,196,.6));font-size:11px;letter-spacing:.06em}
.icp-inline-box span{font-size:13px;color:var(--bone-dim,rgba(231,216,196,.72));letter-spacing:.04em}
.icp-inline-box button{width:auto;min-height:40px;padding:0 12px;font-size:12px;background:transparent;color:var(--amber,#e7a24a);border:1px solid rgba(231,162,74,.6)}
.icp-inline-box[hidden]{display:none!important}
`;

const BOX_STYLE = "margin:8px 0 12px;padding:8px 10px;border:1px dashed rgba(231,162,74,.5);display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between";

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v; else if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v);
  }
  for (const kid of kids) el.append(kid);
  return el;
}

let panel, toggle, statusEl, tbody, runBox, runText, nameInput, submitBtn, footInfo, inlineEls = [];
let online = null;

function buildUi() {
  const style = h("style"); style.textContent = css; document.head.append(style);

  toggle = h("button", { id: "icp-lb-toggle", type: "button", onclick: () => openPanel(false) }, "ICP Ledger");
  document.body.append(toggle);

  statusEl = h("p", { class: "icp-status" }, "Consulting the ledger…");
  tbody = h("tbody");
  const table = h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Warden"), h("th", {}, "Depth"), h("th", { class: "n" }, "Wave"), h("th", { class: "n" }, "Felled"), h("th", { class: "n" }, "Score"))),
    tbody);

  runText = h("p");
  nameInput = h("input", { type: "text", maxlength: "16", placeholder: "Callsign (2–16 chars)", autocomplete: "off", spellcheck: "false", "aria-label": "Callsign" });
  try { nameInput.value = localStorage.getItem(NAME_KEY) || ""; } catch {}
  submitBtn = h("button", { type: "button", onclick: submitRun }, "Inscribe");
  nameInput.addEventListener("keydown", (e) => { e.stopPropagation(); if (e.key === "Enter") submitRun(); });
  nameInput.addEventListener("keyup", (e) => e.stopPropagation());
  runBox = h("div", { class: "icp-run", hidden: "" }, runText, h("div", { class: "icp-row" }, nameInput, submitBtn));

  footInfo = h("small", {}, "");
  panel = h("div", { id: "icp-lb", hidden: "", role: "dialog", "aria-label": "ICP on-chain leaderboard" },
    h("div", { class: "icp-panel" },
      h("p", { class: "icp-kicker" }, "Internet Computer · On-chain ledger"),
      h("h2", {}, "LEDGER OF THE FALLEN"),
      statusEl, table, runBox,
      h("div", { class: "icp-foot" }, footInfo, h("button", { type: "button", class: "ghost", onclick: closePanel }, "Close"))));
  panel.addEventListener("click", (e) => { if (e.target === panel) closePanel(); });
  panel.addEventListener("keydown", (e) => e.stopPropagation());
  panel.addEventListener("keyup", (e) => e.stopPropagation());
  document.body.append(panel);

  // Inline call-to-action on the game-over and victory panels.
  for (const [screen, anchor] of [["gameover", "go-best"], ["victory", "win-best"]]) {
    const a = $(anchor);
    if (!a) continue;
    const txt = h("span", {}, "Inscribe this descent on the ICP ledger.");
    const btn = h("button", { type: "button", onclick: () => openPanel(true) }, "ICP Ledger");
    const box = h("div", { class: "icp-inline-box", hidden: "" }, txt, btn);
    box.id = "icp-inline-" + screen;
    box.setAttribute("style", BOX_STYLE);
    a.after(box);
    inlineEls.push({ screen, box, txt });
  }
  // Title screen entry point under the local best line.
  const best = $("best-line");
  if (best) {
    const txt = h("span", {}, "On-chain ledger: …");
    const btn = h("button", { type: "button", onclick: () => openPanel(false) }, "View ledger");
    const box = h("div", { class: "icp-inline-box" }, txt, btn);
    box.id = "icp-inline-menu";
    box.setAttribute("style", BOX_STYLE);
    best.after(box);
    inlineEls.push({ screen: "menu", box, txt });
  }
}

function setStatus(text, kind = "") { statusEl.textContent = text; statusEl.className = "icp-status" + (kind ? " " + kind : ""); }

function fmtScore(n) { return Number(n).toLocaleString("en-US"); }

function renderRows(entries, mePrincipal) {
  tbody.replaceChildren();
  if (!entries.length) {
    tbody.append(h("tr", {}, h("td", { colspan: "6", class: "icp-empty" }, "No descent has been inscribed yet.")));
    return;
  }
  for (const e of entries) {
    const mine = mePrincipal && e.submitter.toText() === mePrincipal;
    tbody.append(h("tr", mine ? { class: "me" } : {},
      h("td", {}, String(e.rank)),
      h("td", {}, e.callsign),
      h("td", {}, e.stageName),
      h("td", { class: "n" }, String(e.wave)),
      h("td", { class: "n" }, String(e.kills)),
      h("td", { class: "n" }, fmtScore(e.score))));
  }
}

async function refresh() {
  setStatus("Consulting the ledger…");
  try {
    const { actor, identity } = await withTimeout(getActor());
    const [top, total] = await withTimeout(Promise.all([actor.getTopScores(BigInt(TOP_N)), actor.getTotalRuns()]));
    online = true;
    renderRows(top, identity.getPrincipal().toText());
    setStatus(`Live from canister ${cfg.leaderboardCanisterId} · ${Number(total)} run${Number(total) === 1 ? "" : "s"} inscribed`, "good");
    footInfo.textContent = (cfg.network === "local" ? "Local ICP replica" : "Internet Computer") + " · best run per warden";
    updateInline(top, total);
    window.__hivePurgeIcp = { online: true, canisterId: cfg.leaderboardCanisterId, totalRuns: Number(total), top: top.map((e) => ({ rank: Number(e.rank), callsign: e.callsign, stage: Number(e.stage), stageName: e.stageName, wave: Number(e.wave), kills: Number(e.kills), score: Number(e.score) })) };
    return true;
  } catch (e) {
    online = false;
    renderOffline();
    console.info("[Hive Purge ICP] ledger unreachable, using local fallback:", e && e.message);
    window.__hivePurgeIcp = { online: false, error: String(e && e.message) };
    return false;
  }
}

function localBest() {
  try { return JSON.parse(localStorage.getItem("hive-purge-best") || "null"); } catch { return null; }
}

function renderOffline() {
  tbody.replaceChildren();
  const b = localBest();
  const msg = b && b.wave ? `Your local best: ${b.stageName || "Ash Gates"} · wave ${b.wave} · ${b.kills || 0} felled` : "No local descent recorded yet.";
  tbody.append(h("tr", {}, h("td", { colspan: "6", class: "icp-empty" }, "The vox to the chain is silent. " + msg)));
  setStatus("ICP ledger offline — showing your local record only.", "bad");
  footInfo.textContent = "Offline fallback";
  updateInline(null, null);
}

function updateInline(top, total) {
  for (const el of inlineEls) {
    if (online === false) { el.txt.textContent = "ICP ledger offline — local record kept."; continue; }
    if (el.screen === "menu") {
      el.txt.textContent = top && top.length ? `On-chain ledger: ${Number(total)} runs · top ${top[0].callsign} (${top[0].stageName}, wave ${top[0].wave})` : `On-chain ledger: ${Number(total || 0)} runs inscribed`;
    } else {
      el.txt.textContent = "Inscribe this descent on the ICP ledger.";
    }
  }
}

function syncInlineVisibility() {
  for (const el of inlineEls) {
    if (el.screen === "menu") continue;
    const scr = $(el.screen);
    el.box.hidden = !scr || scr.hidden;
  }
  const playing = document.body.classList.contains("playing") && $("hud") && !$("hud").hidden && $("pause").hidden;
  toggle.hidden = !!playing;
}

function openPanel(fromEnd) {
  const showRun = !!run.over;
  runBox.hidden = !showRun;
  if (showRun) {
    const r = currentRun();
    runText.textContent = `This descent: ${STAGES[r.stage - 1]} · wave ${r.wave} · ${r.kills} felled` + (run.submitted ? " · already inscribed" : "");
    submitBtn.disabled = run.submitted;
    submitBtn.textContent = run.submitted ? "Inscribed" : "Inscribe";
  }
  panel.hidden = false;
  refresh().then(() => { if (showRun && !run.submitted && fromEnd) nameInput.focus({ preventScroll: true }); });
}
function closePanel() { panel.hidden = true; }

function cleanName(s) {
  return s.replace(/[^A-Za-z0-9 _.\-]/g, "").replace(/\s+/g, " ").trim().slice(0, 16);
}

async function submitRun() {
  if (!run.over || run.submitted) return;
  const name = cleanName(nameInput.value);
  if (name.length < 2) { setStatus("Callsign needs 2–16 letters, digits, spaces, - _ or .", "bad"); return; }
  nameInput.value = name;
  try { localStorage.setItem(NAME_KEY, name); } catch {}
  const r = currentRun();
  submitBtn.disabled = true;
  setStatus("Inscribing your descent…");
  try {
    const { actor } = await withTimeout(getActor());
    const res = await withTimeout(actor.submitScore(name, BigInt(r.stage), BigInt(r.wave), BigInt(r.kills)), 15000);
    if ("err" in res) { setStatus(res.err, "bad"); submitBtn.disabled = false; return; }
    run.submitted = true;
    try { localStorage.removeItem(PENDING_KEY); } catch {}
    submitBtn.textContent = "Inscribed";
    await refresh();
    const e = res.ok.entry;
    setStatus(res.ok.improved ? `Inscribed. Your best stands at rank #${e.rank} (score ${fmtScore(e.score)}).` : `Run recorded. Your best remains rank #${e.rank}.`, "good");
  } catch (e) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify({ name, ...r })); } catch {}
    submitBtn.disabled = false;
    setStatus("Could not reach the ICP ledger. Your run is saved on this device and can be inscribed later.", "bad");
  }
}

async function flushPending() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); } catch {}
  if (!p) return;
  try {
    const { actor } = await withTimeout(getActor());
    const res = await withTimeout(actor.submitScore(p.name, BigInt(p.stage), BigInt(p.wave), BigInt(p.kills)), 15000);
    if ("ok" in res || ("err" in res && !/Too fast/.test(res.err))) localStorage.removeItem(PENDING_KEY);
  } catch {}
}

// ---------- observers ----------
function watchScreens() {
  let wasPlaying = false;
  const check = () => {
    sampleHud();
    const menuVisible = !$("menu").hidden;
    const over = !$("gameover").hidden;
    const victory = !$("victory").hidden;
    const inRun = !menuVisible;
    if (inRun && !wasPlaying && !over && !victory) resetRun();
    if (inRun) wasPlaying = true;
    if (menuVisible) wasPlaying = false;
    if ((over || victory) && !run.over) {
      sampleHud();
      const wEl = over ? $("go-wave") : $("win-wave");
      const kEl = over ? $("go-kills") : $("win-kills");
      run.maxWave = Math.max(run.maxWave, num(wEl));
      run.maxKills = Math.max(run.maxKills, num(kEl));
      if (victory) run.maxStage = Math.max(run.maxStage, 4);
      run.over = over ? "over" : "victory";
    }
    if (!over && !victory && run.over && !menuVisible) {
      // "Keep descending" from victory continues the same descent.
      if (run.over === "victory") run.over = null; else resetRun();
    }
    if (menuVisible && run.over) run.over = null;
    syncInlineVisibility();
  };
  const mo = new MutationObserver(check);
  for (const id of ["menu", "gameover", "victory", "hud", "pause", "wave-num", "kill-num", "stage-name"]) {
    const el = $(id);
    if (el) mo.observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
  }
  setInterval(sampleHud, 1000);
  check();
}

function init() {
  buildUi();
  watchScreens();
  refresh();
  flushPending();
  window.addEventListener("online", () => { flushPending(); refresh(); });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();

