// LumiAlerta – monitoreo en vivo: postes simulados + reglas + IA + mapa de calor.
// Los 30 postes están SIMULADOS (lecturas con el formato del nodo ESP32).
// El poste P-00 es REAL: la cámara de la laptop hace de sensor de luz.

const CFG = {
  nominalW: 150,      // potencia de la lámpara (W), referencial: vapor de sodio
  nominalV: 225,      // voltaje típico de la red (V)
  tariff: 0.75,       // S/ por kWh, referencial
  tickMs: 2000,       // en la demo cada nodo reporta cada 2 s (en campo: cada 5 min)
  fieldMinPerRead: 5, // minutos reales que representa cada lectura (para la IA)
  simMinPerTick: 2,   // reloj simulado
  repairMs: 8000,     // lo que tarda el "técnico" en la demo
  autoEveryMs: 12000, // fallas automáticas
  extMs: 15000,       // duración de un corte o caída de tensión simulados
};

// Calles reales de la Ciudad Universitaria (lat, lng). Cada calle = un circuito.
const STREETS = [
  { name: "Av. Carlos Germán Amézaga", n: 8, path: [[-12.05286, -77.0849], [-12.05375, -77.08438], [-12.05449, -77.0835], [-12.05504, -77.08236], [-12.05557, -77.0811]] },
  { name: "Av. Universitaria", n: 6, path: [[-12.05598, -77.08074], [-12.05716, -77.08016], [-12.05828, -77.07968], [-12.05924, -77.07928]] },
  { name: "Av. República de Venezuela", n: 6, path: [[-12.0609, -77.08297], [-12.06074, -77.08138], [-12.0604, -77.07956], [-12.06001, -77.07789]] },
  { name: "Vía interna del campus", n: 10, path: [[-12.05449, -77.08505], [-12.05523, -77.08532], [-12.05635, -77.08535], [-12.05753, -77.08525], [-12.0585, -77.08499], [-12.05954, -77.08525], [-12.06043, -77.08559]] },
];
const LIVE_LL = [-12.05555, -77.08711]; // poste en vivo (cámara), frente a la FIEE
const HOT_ZONES = [[-12.0602, -77.0797, 11], [-12.0596, -77.0853, 8], [-12.0545, -77.0836, 5]]; // historial simulado

const LABEL = { ok: "Operativo", falla: "Falla real", diurno: "Prendido de día (desperdicio)", anomalo: "Consumo anómalo", externa: "Anomalía externa" };
const FAULT = { apagado: "Lámpara quemada", diurno: "Fotocelda averiada", anomalo: "Consumo anómalo" };

const $ = id => document.getElementById(id);
const state = { night: true, modeAt: Date.now(), clockMin: 20 * 60, auto: false, detections: [], wastedKWh: 0, orders: 0, avoided: 0, ext: {} };
const posts = [];
const live = { on: true, stream: null, post: null };
const ML = window.LumiML;

// ---------------- mapa ----------------
const map = L.map("map", { zoomSnap: 0.25 });
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap", maxZoom: 19 }).addTo(map);

function pointsAlong(path, n) {
  const segs = path.slice(1).map((b, i) => Math.hypot(b[0] - path[i][0], b[1] - path[i][1]));
  const total = segs.reduce((a, b) => a + b, 0);
  return Array.from({ length: n }, (_, k) => {
    let d = total * (n === 1 ? 0.5 : k / (n - 1)), i = 0;
    while (i < segs.length - 1 && d > segs[i]) d -= segs[i++];
    const t = Math.min(d / segs[i], 1), a = path[i], b = path[i + 1];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
}
function histFor(ll, k) { // fallas en 12 meses (simulado): más cerca de las zonas críticas
  const near = HOT_ZONES.reduce((s, [la, lo, w]) => s + w * Math.exp(-((ll[0] - la) ** 2 + (ll[1] - lo) ** 2) / 2.2e-6), 0);
  return Math.round(1 + near + ((k * 37) % 5) / 2);
}

function addPost(ll, street, isLive = false) {
  const k = posts.filter(p => !p.live).length + 1;
  const id = isLive ? "P-00" : "P-" + String(k).padStart(2, "0");
  const p = { id, street, ll, live: isLive, fault: null, faultAt: 0, status: "ok", w: 0, v: CFG.nominalV, vh: [], bad: 0, ml: null, hist: isLive ? 0 : histFor(ll, k), detectedAt: 0, dispatchedAt: 0, vis: "" };
  p.marker = L.marker(ll, { icon: icon(p), title: `${id} · ${street}`, zIndexOffset: isLive ? 1000 : 0 }).addTo(map).bindPopup(() => popup(p));
  p.zone = L.circle(ll, { radius: 40, color: "#e5484d", weight: 1, fillOpacity: 0.22, interactive: false });
  posts.push(p);
  return p;
}
STREETS.forEach(s => pointsAlong(s.path, s.n).forEach(ll => addPost(ll, s.name)));
const fit = () => map.fitBounds(L.latLngBounds(STREETS.flatMap(s => s.path).concat([LIVE_LL])), { padding: [24, 24] });
fit();
new ResizeObserver(() => { map.invalidateSize(); fit(); }).observe($("map")); // reencuadra cuando el mapa cambia de tamaño

function vis(p) {
  if (p.dispatchedAt && p.status !== "ok") return "tech";
  return { falla: "fail", ok: "ok", externa: "ext" }[p.status] || "waste";
}
function icon(p) {
  const sz = p.live ? 23 : 15;
  return L.divIcon({ className: "", html: `<div class="post ${vis(p)}${p.live ? " live" : ""}"></div>`, iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] });
}
function refresh(p) {
  const key = vis(p);
  if (key === p.vis) return;
  p.vis = key;
  p.marker.setIcon(icon(p));
  if (p.marker.isPopupOpen()) p.marker.getPopup().update();
}

// ---------------- mapa de calor (historial de fallas) ----------------
let heat = null;
function heatPoints() {
  const pts = [];
  STREETS.forEach(s => {
    const ps = posts.filter(p => p.street === s.name);
    ps.forEach((p, i) => {
      pts.push([p.ll[0], p.ll[1], p.hist]);
      const q = ps[i + 1];
      if (q) pts.push([(p.ll[0] + q.ll[0]) / 2, (p.ll[1] + q.ll[1]) / 2, (p.hist + q.hist) / 2]);
    });
  });
  const max = Math.max(...pts.map(x => x[2]));
  return pts.map(([a, b, w]) => [a, b, (w / max) ** 1.3]); // resalta las zonas críticas
}
$("bHeat").onclick = () => {
  if (heat) { map.removeLayer(heat); heat = null; }
  else heat = L.heatLayer(heatPoints(), { radius: 34, blur: 26, max: 0.9, maxZoom: 18, minOpacity: 0.3, gradient: { 0.2: "#3a2a7a", 0.45: "#f2a33a", 0.7: "#f06b30", 1: "#e5484d" } }).addTo(map);
  $("bHeat").classList.toggle("on", !!heat);
  $("heatLegend").hidden = !heat;
};

// ---------------- simulación del nodo ----------------
function lampOn(p) {
  if (p.live) return live.on;
  if (state.ext[p.street]?.type === "corte") return false;
  if (p.fault === "apagado") return false;
  if (p.fault === "diurno") return true;
  return state.night;
}
function readV(p) {
  const e = state.ext[p.street]?.type;
  if (e === "corte") return Math.random() * 2;
  if (e === "tension") return 182 + (Math.random() - 0.5) * 10;
  return CFG.nominalV + (Math.random() - 0.5) * 6;
}
function readW(p) {
  if (!lampOn(p)) return Math.random() * 0.8;
  const k = p.fault === "anomalo" ? 1.4 : 1;
  return CFG.nominalW * k * (p.v / CFG.nominalV) ** 2 * (0.97 + Math.random() * 0.06);
}

// ---------------- reglas + IA ----------------
function rules(p) {
  if (p.v < 100) return "falla";                      // sin voltaje: candidata (la IA decide)
  if (state.night && p.w < 10) return "falla";
  if (!state.night && p.w > 10) return "diurno";
  if (state.night && Math.abs(p.w - CFG.nominalW) / CFG.nominalW > 0.2) return "anomalo";
  return "ok";
}
const isLow = p => (state.night && p.w < 0.85 * CFG.nominalW) || p.v < 100;
const std = a => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
function features(p, frac) {
  return { ratio: p.w / CFG.nominalW, volt: p.v, vstd: std(p.vh), frac: frac * 100, dur: p.bad * CFG.fieldMinPerRead, hum: WX.hum, rain: WX.rain, prev: Math.round(p.hist / 12) };
}

function tick() {
  state.clockMin = (state.clockMin + CFG.simMinPerTick) % 1440;
  const now = Date.now();
  for (const [st, e] of Object.entries(state.ext)) if (now > e.until) { delete state.ext[st]; log(`🔌 Energía normalizada en ${st}`); }
  // 1) lecturas
  posts.forEach(p => { p.v = readV(p); p.w = readW(p); p.vh.push(p.v); if (p.vh.length > 6) p.vh.shift(); });
  // 2) cuántos postes del mismo circuito están afectados
  const frac = {};
  STREETS.forEach(s => { const ps = posts.filter(p => p.street === s.name); frac[s.name] = ps.filter(isLow).length / ps.length; });
  // 3) reglas -> IA -> estado
  let sumW = 0;
  const extNew = {};
  for (const p of posts) {
    sumW += p.w;
    let s = rules(p);
    p.bad = s === "ok" ? 0 : p.bad + 1;
    p.ml = null;
    if (s === "falla" || (s === "anomalo" && p.w < CFG.nominalW)) {
      p.ml = ML.predict(features(p, frac[p.street] || 0));
      if (p.ml.cls !== 0) s = "externa";
      else if (s === "anomalo") s = "falla";
    }
    const keepOpen = s === "ok" && p.fault && p.detectedAt;
    if (s !== p.status && !keepOpen) change(p, s, extNew);
    if (p.status === "diurno") state.wastedKWh += p.w / 1000 * CFG.simMinPerTick / 60;
    if (p.status === "anomalo") state.wastedKWh += Math.max(p.w - CFG.nominalW, 0) / 1000 * CFG.simMinPerTick / 60;
    refresh(p);
  }
  Object.entries(extNew).forEach(([st, ps]) => alertExternal(st, ps));
  if (!busy) {
    $("ps0").textContent = `${posts.length} nodos · ${(sumW / 1000).toFixed(2)} kW · ${Math.round(posts.reduce((s, p) => s + p.v, 0) / posts.length)} V prom.`;
    idleSteps();
    const s0 = document.querySelector('.step[data-i="0"]');
    s0.classList.add("on");
    setTimeout(() => !busy && s0.classList.remove("on"), 400);
  }
  kpis();
  $("clock").textContent = hhmm();
}

function change(p, s, extNew) {
  const now = Date.now(), prev = p.status;
  p.status = s;
  if (s === "ok") {
    p.zone.remove();
    if (p.detectedAt && prev !== "externa") log(`✅ ${p.id} volvió a la normalidad${p.dispatchedAt ? " (reparado por el técnico)" : ""}`);
    p.detectedAt = p.dispatchedAt = 0;
    return;
  }
  const start = s === "externa" ? (state.ext[p.street]?.start || now) : Math.max(p.faultAt || now, state.modeAt);
  const lat = Math.max(0, now - start) / 1000;
  p.detectedAt = now;
  if (s === "externa") {
    if (p.ml.cls === 1) p.zone.addTo(map);
    (extNew[p.street] = extNew[p.street] || []).push(p);
    return;
  }
  state.detections.push(lat);
  const order = "#" + String(++state.orders).padStart(3, "0");
  if (s === "falla") { p.zone.addTo(map); p.hist += 1; if (heat) heat.setLatLngs(heatPoints()); }
  const txt = { falla: "lámpara apagada de noche", diurno: "lámpara prendida de día", anomalo: `consume ${Math.round(p.w)} W (esperado ${CFG.nominalW} W)` }[s];
  const ia = p.ml ? ` · IA: ${p.ml.clase.short} ${Math.round(p.ml.p * 100)} %` : "";
  log(`${s === "falla" ? "🔴" : "🟠"} ${p.id} · ${txt}${ia} — detectado en ${lat.toFixed(1)} s · Orden ${order}`);
  alertTech(p, s, txt, lat, order);
  animate(p, s, txt);
}

function alertExternal(street, ps) {
  const c = ps[0].ml.clase, avgP = ps.reduce((a, p) => a + p.ml.p, 0) / ps.length;
  const lat = Math.max(0, Date.now() - (state.ext[street]?.start || Date.now())) / 1000;
  state.avoided += ps.length;
  log(`🟣 IA: ${c.short} en ${street} (${ps.length} postes, ${Math.round(avgP * 100)} %) — ${ps.length} órdenes de técnico evitadas`);
  chatMsg("ext", `<b>LumiAlerta · Distribuidora</b>${c.short} en <strong>${street}</strong><br>${ps.length} postes afectados · detectado en ${lat.toFixed(1)} s<br><span class="ia">IA ${Math.round(avgP * 100)} %: ${c.action}</span>`);
  sendTelegram(`⚡ LumiAlerta – ${c.short}\n${street} (${ps.length} postes)\nIA ${Math.round(avgP * 100)} %: ${c.action}`);
  animate(ps[0], "externa", `${c.short} en ${ps.length} postes`);
}

// ---------------- pipeline (lo que hace el sistema) ----------------
let busy = 0;
function idleSteps() {
  $("ps1").textContent = state.night ? `Esperado: encendido · ${CFG.nominalW} W · ${CFG.nominalV} V` : "Esperado: apagado (día)";
  $("ps2").textContent = "Falla real o anomalía externa";
  $("ps3").textContent = "Alerta · Mapa · Orden de trabajo";
}
function animate(p, s, txt) {
  clearTimeout(busy);
  const steps = document.querySelectorAll(".step");
  const ext = s === "externa";
  const texts = [
    `${p.id} · ${p.w.toFixed(1)} W · ${Math.round(p.v)} V`,
    state.night ? `Esperado: encendido (${CFG.nominalW} W, ${CFG.nominalV} V)` : "Esperado: apagado (día)",
    p.ml ? `IA: ${p.ml.clase.short} · ${Math.round(p.ml.p * 100)} %` : `${{ falla: "FALLA", diurno: "DESPERDICIO", anomalo: "ANOMALÍA" }[s]}: ${txt}`,
    ext ? `Un aviso a la distribuidora · sin técnico` : s === "falla" ? "Alerta al técnico + zona oscura en el mapa" : "Alerta al técnico + orden de trabajo",
  ];
  steps.forEach(el => el.classList.remove("on", "bad", "ia"));
  texts.forEach((t, i) => setTimeout(() => {
    $("ps" + i).textContent = t;
    steps[i].classList.add("on");
    if (i >= 2) steps[i].classList.add(ext ? "ia" : "bad");
  }, i * 450));
  busy = setTimeout(() => { steps.forEach(el => el.classList.remove("on", "bad", "ia")); busy = 0; }, 6000);
}

// ---------------- KPIs ----------------
function kpis() {
  const total = posts.length;
  const fail = posts.filter(p => p.status === "falla").length;
  const waste = posts.filter(p => p.status === "diurno" || p.status === "anomalo").length;
  const ext = posts.filter(p => p.status === "externa").length;
  const ok = total - fail - waste - ext;
  $("kOk").textContent = `${ok}/${total}`;
  $("kOkSub").textContent = `${Math.round(ok / total * 100)} % de la red`;
  $("kFail").textContent = fail;
  $("kWaste").textContent = waste;
  $("kAvoid").textContent = state.avoided;
  const d = state.detections;
  $("kDet").textContent = d.length ? `${(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1)} s` : "–";
  const monthKWh = posts.reduce((sum, p) => sum + (p.status === "diurno" ? CFG.nominalW : p.status === "anomalo" ? CFG.nominalW * 0.4 : 0) * 12 * 30 / 1000, 0);
  $("kMoney").textContent = `S/ ${(monthKWh * CFG.tariff).toFixed(2)}`;
  $("kMoneySub").textContent = `${monthKWh.toFixed(0)} kWh/mes · demo: ${state.wastedKWh.toFixed(2)} kWh`;
  $("liveChip").textContent = `${posts.filter(p => !p.live).length} nodos en línea`;
}

// ---------------- registro y alertas ----------------
function hhmm() { return `${String(Math.floor(state.clockMin / 60)).padStart(2, "0")}:${String(state.clockMin % 60).padStart(2, "0")}`; }
function log(text) {
  const feed = $("feed");
  feed.insertAdjacentHTML("afterbegin", `<li><time>${hhmm()}</time><span>${text}</span></li>`);
  while (feed.children.length > 60) feed.lastChild.remove();
}
function chatMsg(kind, html) {
  const chat = $("chat");
  chat.querySelector(".empty")?.remove();
  chat.insertAdjacentHTML("afterbegin", `<div class="msg ${kind}">${html}<time>${hhmm()}</time></div>`);
}
function sendTelegram(text) {
  const tok = localStorage.tgToken, id = localStorage.tgChat;
  if (tok && id) fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: "POST", mode: "no-cors", body: new URLSearchParams({ chat_id: id, text }) }).catch(() => {});
}
function alertTech(p, s, txt, lat, order) {
  const ia = p.ml ? `<br><span class="ia">IA: ${p.ml.clase.short} · ${Math.round(p.ml.p * 100)} %</span>` : "";
  chatMsg(s === "falla" ? "" : "waste", `<b>LumiAlerta · Técnico</b><strong>${p.id}</strong> · ${txt}<br>📍 ${p.street}<br>Orden ${order} · detectado en ${lat.toFixed(1)} s${ia}`);
  sendTelegram(`⚠️ LumiAlerta – Orden ${order}\n${p.id}: ${txt}\n📍 ${p.street}\nhttps://maps.google.com/?q=${p.ll[0]},${p.ll[1]}`);
}

// ---------------- acciones ----------------
function popup(p) {
  const color = { ok: "#3cc97a", falla: "#e5484d", diurno: "#f2a33a", anomalo: "#f2a33a", externa: "#a487e8" }[p.status];
  const st = p.dispatchedAt && p.status !== "ok" ? "Técnico en camino" : p.status === "externa" ? `Anomalía externa: ${p.ml?.clase.short || ""}` : LABEL[p.status];
  let h = `<div class="pop"><h4>${p.id} · ${p.street}</h4>
    <div>Estado: <span class="st" style="color:${color}">${st}</span></div>
    <div>Consumo: <b>${p.w.toFixed(1)} W</b> · Voltaje: <b>${Math.round(p.v)} V</b></div>
    <div>Lámpara: <b>${lampOn(p) ? "encendida" : "apagada"}</b> · esperado: ${state.night ? "encendida" : "apagada"}</div>
    ${p.live ? "" : `<div>Fallas en 12 meses: <b>${p.hist}</b></div>`}
    ${p.ml ? `<div class="iaRow">IA: ${p.ml.clase.short} · ${Math.round(p.ml.p * 100)} %<br><small>${p.ml.clase.action}</small></div>` : ""}
    <div class="pb">`;
  if (p.status !== "ok" && p.status !== "externa" && !p.live && !p.dispatchedAt) h += `<button class="btn orange" onclick="act('${p.id}','fix')">Enviar técnico</button>`;
  if (!p.live && !p.fault) h += Object.entries(FAULT).map(([k, v]) => `<button class="btn" onclick="act('${p.id}','${k}')">${v}</button>`).join("");
  return h + `<button class="btn" onclick="act('${p.id}','report')">Reportar como vecino</button></div></div>`;
}
window.act = (id, what) => {
  const p = posts.find(x => x.id === id);
  p.marker.closePopup();
  if (what === "fix") dispatch(p);
  else if (what === "report") openReport(id);
  else { p.fault = what; p.faultAt = Date.now(); }
};
function dispatch(p) {
  if (p.live || p.dispatchedAt || p.status === "ok" || p.status === "externa") return;
  p.dispatchedAt = Date.now();
  refresh(p);
  log(`🔧 Técnico enviado a ${p.id} (${p.street})`);
  setTimeout(() => { p.fault = null; }, CFG.repairMs);
}
function randomFault() {
  const ok = posts.filter(p => !p.live && p.status === "ok" && !p.fault && !state.ext[p.street]);
  if (!ok.length) return;
  const p = ok[Math.floor(Math.random() * ok.length)];
  p.fault = state.night ? (Math.random() < 0.75 ? "apagado" : "anomalo") : "diurno";
  p.faultAt = Date.now();
}
function externalEvent(type) {
  const free = STREETS.filter(s => !state.ext[s.name]);
  if (!free.length) return;
  if (type === "tension" && !state.night) { log("ℹ️ La caída de tensión se ve en las lámparas encendidas: pasa a noche"); return; }
  const s = free[Math.floor(Math.random() * free.length)];
  state.ext[s.name] = { type, start: Date.now(), until: Date.now() + CFG.extMs };
}
function setMode(night) {
  state.night = night;
  state.modeAt = Date.now();
  state.clockMin = night ? 20 * 60 : 12 * 60;
  document.body.classList.toggle("night", night);
  $("modeIcon").textContent = night ? "🌙" : "☀️";
  $("modeTxt").textContent = night ? "Noche" : "Día";
  log(night ? "🌙 Anocheció: los postes deben encenderse" : "☀️ Amaneció: los postes deben apagarse");
  tick();
}

$("modeBtn").onclick = () => setMode(!state.night);
$("bFail").onclick = randomFault;
$("bCut").onclick = () => externalEvent("corte");
$("bSag").onclick = () => externalEvent("tension");
$("bFix").onclick = () => posts.forEach(dispatch);
$("bAuto").onclick = () => {
  state.auto = !state.auto;
  $("bAuto").textContent = `Fallas automáticas: ${state.auto ? "ON" : "OFF"}`;
  $("bAuto").classList.toggle("on", state.auto);
};
setInterval(() => state.auto && randomFault(), CFG.autoEveryMs);

// ---------------- vista del vecino (QR) ----------------
function openReport(id) {
  $("rPost").innerHTML = posts.map(p => `<option ${p.id === id ? "selected" : ""}>${p.id}</option>`).join("");
  $("rMsg").value = "";
  $("rOut").textContent = "";
  $("mReport").classList.add("show");
}
$("bReport").onclick = () => openReport();
$("rSend").onclick = () => {
  const p = posts.find(x => x.id === $("rPost").value);
  const msg = $("rMsg").value.trim();
  const known = p.status !== "ok" && p.detectedAt;
  const ext = p.status === "externa";
  log(`📱 Reporte vecinal en ${p.id}: "${$("rType").value}${msg ? " – " + msg.replace(/</g, "&lt;") : ""}"` +
    (known ? ` · el sistema ya lo había detectado hace ${Math.round((Date.now() - p.detectedAt) / 1000)} s` : " · enviado a verificación"));
  $("rOut").textContent = ext ? "¡Gracias! Ya detectamos un problema de energía en tu calle y la distribuidora fue avisada."
    : known ? "¡Gracias! LumiAlerta ya lo había detectado y el técnico fue notificado." : "¡Gracias! Tu reporte fue registrado para verificación.";
  setTimeout(() => $("mReport").classList.remove("show"), 1800);
};

// ---------------- Telegram real (opcional) ----------------
function tgLabel() { $("tgState").textContent = localStorage.tgToken ? "Telegram real activo" : "Telegram simulado"; }
$("bTg").onclick = () => { $("tgToken").value = localStorage.tgToken || ""; $("tgChat").value = localStorage.tgChat || ""; $("mTg").classList.add("show"); };
$("tgSave").onclick = () => {
  localStorage.tgToken = $("tgToken").value.trim();
  localStorage.tgChat = $("tgChat").value.trim();
  tgLabel();
  $("mTg").classList.remove("show");
};
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest(".modal").classList.remove("show"));

// ---------------- poste en vivo con la cámara ----------------
const cv = document.createElement("canvas");
cv.width = 32; cv.height = 24;
const cx = cv.getContext("2d", { willReadFrequently: true });
function measure() {
  if (!live.stream) return;
  cx.drawImage($("video"), 0, 0, 32, 24);
  const d = cx.getImageData(0, 0, 32, 24).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const lum = sum / (d.length / 4);
  const on = lum > +$("th").value;
  if (on !== live.on && live.post) live.post.faultAt = Date.now();
  live.on = on;
  $("meterFill").style.height = (lum / 255 * 100) + "%";
  $("camState").textContent = `Luz ${Math.round(lum)} → lámpara ${on ? "ENCENDIDA" : "APAGADA"}`;
  setTimeout(measure, 250);
}
$("bCam").onclick = async () => {
  if (live.stream) {
    live.stream.getTracks().forEach(t => t.stop());
    live.stream = null;
    live.post.marker.remove(); live.post.zone.remove();
    posts.splice(posts.indexOf(live.post), 1);
    live.post = null;
    $("bCam").textContent = "Activar cámara";
    $("camState").textContent = "Apagada";
    return;
  }
  try {
    live.stream = await navigator.mediaDevices.getUserMedia({ video: true });
  } catch (e) {
    $("camState").textContent = "No se pudo abrir la cámara (permiso o HTTPS).";
    return;
  }
  $("video").srcObject = live.stream;
  await $("video").play();
  live.on = true;
  live.post = addPost(LIVE_LL, "Poste en vivo (cámara)", true);
  log("📷 Poste P-00 conectado: la cámara mide la luz en tiempo real");
  $("bCam").textContent = "Detener cámara";
  measure();
};
$("th").oninput = () => {
  $("thVal").textContent = $("th").value;
  $("meterTh").style.bottom = ($("th").value / 255 * 100) + "%";
};
$("th").oninput();

// ---------------- navegación por pestañas (#monitoreo, #nodo, #ia, #como) ----------------
function route() {
  const v = (location.hash || "#monitoreo").slice(1);
  const view = $("v-" + v) ? v : "monitoreo";
  document.querySelectorAll(".view").forEach(e => e.classList.toggle("active", e.id === "v-" + view));
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.view === view));
  if (view === "monitoreo") setTimeout(() => { map.invalidateSize(); fit(); }, 50);
}
window.addEventListener("hashchange", route);
route();

tgLabel();
log(`Sistema iniciado: ${posts.length} nodos conectados · modelo de IA entrenado (${(ML.model.metrics.acc * 100).toFixed(1)} % de exactitud)`);
tick();
setInterval(tick, CFG.tickMs);
