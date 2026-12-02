// LumiAlerta – IA que distingue fallas reales de anomalías externas.
// Modelo: regresión logística multinomial (softmax), entrenada en el navegador al cargar la página.
// Datos: lecturas sintéticas calibradas con valores reales de la red (225 V, 150 W, clima de Lima).
// En el piloto se reentrena con las lecturas reales de los nodos.
(function () {
  const FEATURES = [
    { id: "ratio", label: "Potencia / nominal", unit: "×", min: 0, max: 1.5, step: 0.01 },
    { id: "volt", label: "Voltaje de red", unit: "V", min: 0, max: 260, step: 1 },
    { id: "vstd", label: "Variación de voltaje (1 h)", unit: "V", min: 0, max: 40, step: 0.5 },
    { id: "frac", label: "Postes del circuito afectados", unit: "%", min: 0, max: 100, step: 1 },
    { id: "dur", label: "Duración de la anomalía", unit: "min", min: 0, max: 120, step: 1 },
    { id: "hum", label: "Humedad relativa", unit: "%", min: 30, max: 100, step: 1 },
    { id: "rain", label: "Lluvia / llovizna", unit: "mm/h", min: 0, max: 10, step: 0.1 },
    { id: "prev", label: "Fallas del poste (30 días)", unit: "", min: 0, max: 6, step: 1 },
  ];
  const CLASSES = [
    { id: "falla", name: "Falla real de la lámpara", short: "Falla real", abbr: "Falla", action: "Enviar técnico con la ubicación del poste." },
    { id: "corte", name: "Corte del circuito", short: "Corte del circuito", abbr: "Corte", action: "Un solo aviso a la distribuidora; no se envían técnicos poste por poste." },
    { id: "tension", name: "Caída de tensión", short: "Caída de tensión", abbr: "Tensión", action: "Avisar a la distribuidora y vigilar la calle: las lámparas no están malogradas." },
    { id: "clima", name: "Interferencia climática", short: "Clima (humedad / llovizna)", abbr: "Clima", action: "Esperar nuevas lecturas: la humedad afecta a la fotocelda o al sensor." },
    { id: "lectura", name: "Lectura errónea del sensor", short: "Lectura errónea", abbr: "Lectura", action: "Ignorar y confirmar con la siguiente lectura." },
  ];
  const K = CLASSES.length, F = FEATURES.length;

  // ---------- datos sintéticos ----------
  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const clip = x => x.map((v, j) => Math.min(FEATURES[j].max, Math.max(FEATURES[j].min, v)));
  function sample(c, r) {
    const U = (a, b) => a + r() * (b - a), N = (m, s) => m + s * Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
    const I = (a, b) => Math.floor(U(a, b + 1));
    switch (c) {
      case 0: return [r() < 0.8 ? Math.abs(N(0.02, 0.03)) : U(0.1, 0.5), N(224, 5), U(0.5, 4), r() < 0.75 ? U(0, 20) : U(20, 40), r() < 0.4 ? U(4, 15) : U(15, 120), U(55, 95), r() < 0.85 ? U(0, 0.3) : U(0.3, 2), I(0, 5)];
      case 1: return [Math.abs(N(0.01, 0.02)), r() < 0.85 ? Math.abs(N(2, 3)) : U(5, 40), U(10, 40), U(50, 100), U(5, 120), U(55, 95), U(0, 1.5), I(0, 2)];
      case 2: return [U(0.4, 0.85), U(160, 202), U(6, 25), U(25, 100), U(5, 60), U(55, 95), U(0, 1), I(0, 2)];
      case 3: return [r() < 0.5 ? U(0, 0.25) : U(0.4, 0.95), N(221, 7), U(3, 14), U(5, 45), U(5, 45), U(92, 100), U(1.2, 8), I(0, 2)];
      default: return [U(0, 0.3), r() < 0.8 ? N(224, 5) : U(0, 30), U(0.5, 6), U(0, 20), U(0, 2), U(55, 95), U(0, 0.6), I(0, 1)];
    }
  }
  function dataset(seed, perClass = 600) {
    const r = rng(seed), rows = [];
    for (let c = 0; c < K; c++) for (let i = 0; i < perClass; i++) rows.push({ x: clip(sample(c, r)), y: c });
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
    const cut = Math.floor(rows.length * 0.8);
    return { train: rows.slice(0, cut), test: rows.slice(cut) };
  }

  // ---------- modelo ----------
  const M = { W: [], b: [], mu: [], sd: [], loss: [], seed: 2026 };
  const softmax = z => { const m = Math.max(...z), e = z.map(v => Math.exp(v - m)), s = e.reduce((a, b) => a + b, 0); return e.map(v => v / s); };
  const LOG = new Set(["dur", "rain", "vstd"]);
  const tx = x => x.map((v, j) => LOG.has(FEATURES[j].id) ? Math.log1p(v) : v);
  const norm = x => tx(x).map((v, j) => (v - M.mu[j]) / M.sd[j]);
  const probs = xn => softmax(M.W.map((w, k) => w.reduce((s, wj, j) => s + wj * xn[j], M.b[k])));

  function train(seed = M.seed, epochs = 600, lr = 0.6, l2 = 5e-4) {
    M.seed = seed;
    const { train: tr, test: te } = dataset(seed);
    const T = tr.map(r => tx(r.x));
    M.mu = Array.from({ length: F }, (_, j) => T.reduce((s, x) => s + x[j], 0) / T.length);
    M.sd = Array.from({ length: F }, (_, j) => Math.sqrt(T.reduce((s, x) => s + (x[j] - M.mu[j]) ** 2, 0) / T.length) || 1);
    const X = tr.map(r => norm(r.x)), Y = tr.map(r => r.y), n = X.length;
    M.W = Array.from({ length: K }, () => new Array(F).fill(0)); M.b = new Array(K).fill(0); M.loss = [];
    for (let ep = 0; ep < epochs; ep++) {
      const gW = Array.from({ length: K }, () => new Array(F).fill(0)), gb = new Array(K).fill(0);
      let loss = 0;
      for (let i = 0; i < n; i++) {
        const p = probs(X[i]); loss -= Math.log(p[Y[i]] + 1e-12);
        for (let k = 0; k < K; k++) { const d = p[k] - (k === Y[i] ? 1 : 0); gb[k] += d; for (let j = 0; j < F; j++) gW[k][j] += d * X[i][j]; }
      }
      for (let k = 0; k < K; k++) { M.b[k] -= lr * gb[k] / n; for (let j = 0; j < F; j++) M.W[k][j] -= lr * (gW[k][j] / n + l2 * M.W[k][j]); }
      if (ep % 5 === 0 || ep === epochs - 1) M.loss.push(loss / n);
    }
    // evaluación con datos que el modelo no vio
    const cm = Array.from({ length: K }, () => new Array(K).fill(0));
    te.forEach(r => cm[r.y][predict(r.x).cls]++);
    const total = te.length, ok = cm.reduce((s, row, i) => s + row[i], 0);
    const realFail = cm[0].reduce((a, b) => a + b, 0);
    const extTotal = total - realFail, extFiltered = cm.slice(1).reduce((s, row) => s + row.slice(1).reduce((a, b) => a + b, 0), 0);
    M.metrics = { acc: ok / total, recallFail: cm[0][0] / realFail, filtered: extFiltered / extTotal, n: tr.length, nTest: total };
    M.cm = cm;
    M.importance = FEATURES.map((f, j) => ({ f, w: M.W.reduce((s, w) => s + Math.abs(w[j]), 0) / K }));
    return M;
  }

  function predict(x) { // x: arreglo en el orden de FEATURES u objeto {ratio, volt, ...}
    const arr = Array.isArray(x) ? x : FEATURES.map(f => x[f.id]);
    const p = probs(norm(clip(arr)));
    const cls = p.indexOf(Math.max(...p));
    return { cls, p: p[cls], probs: p, clase: CLASSES[cls] };
  }

  train();

  // ---------- clima real (Open-Meteo, sin clave) ----------
  window.WX = { temp: 20, hum: 80, rain: 0, real: false };
  const wxChip = () => {
    const c = document.getElementById("wxChip"); if (!c) return;
    c.textContent = WX.real ? `Lima · ${Math.round(WX.temp)} °C · ${Math.round(WX.hum)} % HR · ${WX.rain.toFixed(1)} mm` : "Clima: valores típicos de Lima";
  };
  const wxReady = fetch("https://api.open-meteo.com/v1/forecast?latitude=-12.056&longitude=-77.084&current=temperature_2m,relative_humidity_2m,precipitation&timezone=America%2FLima")
    .then(r => r.json())
    .then(j => { const c = j.current; Object.assign(WX, { temp: c.temperature_2m, hum: c.relative_humidity_2m, rain: c.precipitation, real: true }); })
    .catch(() => {})
    .finally(wxChip);

  window.LumiML = { FEATURES, CLASSES, predict, train, model: M, wxReady };

  // ---------- laboratorio de IA (vista #ia) ----------
  const $ = id => document.getElementById(id);
  if (!$("sliders")) return;
  const PRESETS = {
    "Lámpara quemada": [0.01, 225, 1.5, 10, 15, 80, 0, 3],
    "Corte del circuito": [0, 2, 30, 100, 20, 80, 0, 0],
    "Caída de tensión": [0.62, 182, 15, 90, 15, 80, 0, 0],
    "Llovizna y humedad": [0.15, 222, 8, 25, 15, 98, 4, 1],
    "Lectura errónea": [0.05, 224, 2, 10, 1, 80, 0, 0],
  };
  const fmt = (f, v) => f.id === "ratio" ? (+v).toFixed(2) + " ×" : f.id === "rain" ? (+v).toFixed(1) + " mm/h" : `${v}${f.unit ? " " + f.unit : ""}`;
  $("sliders").innerHTML = FEATURES.map(f => `<div class="sl"><label for="f_${f.id}">${f.label}</label><input id="f_${f.id}" type="range" min="${f.min}" max="${f.max}" step="${f.step}"><output id="o_${f.id}"></output></div>`).join("");
  $("presets").innerHTML = Object.keys(PRESETS).map(k => `<button class="btn" data-p="${k}">${k}</button>`).join("");
  const setVals = v => { FEATURES.forEach((f, j) => { $("f_" + f.id).value = v[j]; }); update(); };
  $("presets").onclick = e => { const k = e.target.dataset.p; if (k) setVals(PRESETS[k]); };
  FEATURES.forEach(f => { $("f_" + f.id).oninput = update; });

  function update() {
    const x = FEATURES.map(f => +$("f_" + f.id).value);
    FEATURES.forEach((f, j) => { $("o_" + f.id).textContent = fmt(f, x[j]); });
    const r = predict(x);
    $("vName").textContent = `${r.clase.short} · ${Math.round(r.p * 100)} %`;
    $("vAction").textContent = r.clase.action;
    $("vBars").innerHTML = CLASSES.map((c, k) => `<div class="pbar${k === r.cls ? " top" : ""}"><span>${c.short}</span><span class="tr"><i style="width:${(r.probs[k] * 100).toFixed(1)}%"></i></span><b>${Math.round(r.probs[k] * 100)} %</b></div>`).join("");
  }

  function drawLoss(upto = M.loss.length) {
    const cv = $("lossChart"), g = cv.getContext("2d"), w = cv.width, h = cv.height, L = M.loss.slice(0, upto);
    g.clearRect(0, 0, w, h);
    const max = M.loss[0], min = 0, X = i => 34 + (i / (M.loss.length - 1)) * (w - 44), Y = v => 10 + (1 - (v - min) / (max - min)) * (h - 30);
    g.strokeStyle = "rgba(236,229,215,.15)"; g.lineWidth = 1;
    [0, .5, 1].forEach(t => { const y = Y(min + t * (max - min)); g.beginPath(); g.moveTo(34, y); g.lineTo(w - 10, y); g.stroke(); });
    g.fillStyle = "#a69d8b"; g.font = "11px IBM Plex Mono, monospace";
    g.fillText(max.toFixed(2), 2, Y(max) + 4); g.fillText("0", 20, Y(0) + 4); g.fillText("épocas →", w - 70, h - 4);
    g.strokeStyle = "#ece5d7"; g.lineWidth = 2; g.beginPath();
    L.forEach((v, i) => i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))); g.stroke();
    if (L.length) { g.fillStyle = "#f06b30"; g.fillRect(X(L.length - 1) - 3, Y(L.at(-1)) - 3, 6, 6); }
  }

  function render(animated) {
    const m = M.metrics;
    $("trainInfo").textContent = `${m.n.toLocaleString("es-PE")} lecturas de entrenamiento · ${m.nTest} de prueba · pérdida final ${M.loss.at(-1).toFixed(3)}`;
    $("metrics").innerHTML = `<div><small>Exactitud</small><b>${(m.acc * 100).toFixed(1)} %</b></div><div><small>Fallas reales detectadas</small><b>${(m.recallFail * 100).toFixed(1)} %</b></div><div><small>Falsas alarmas filtradas</small><b>${(m.filtered * 100).toFixed(1)} %</b></div>`;
    $("cm").innerHTML = `<tr><th class="rowh">Real ↓ / IA →</th>${CLASSES.map(c => `<th>${c.abbr}</th>`).join("")}</tr>` +
      M.cm.map((row, i) => { const tot = row.reduce((a, b) => a + b, 0); return `<tr><th class="rowh">${CLASSES[i].abbr}</th>${row.map((v, j) => `<td style="background:rgba(240,107,48,${(v / tot * 0.85).toFixed(2)});${i === j ? "font-weight:700" : ""}">${v}</td>`).join("")}</tr>`; }).join("");
    const imp = [...M.importance].sort((a, b) => b.w - a.w), top = imp[0].w;
    $("imp").innerHTML = imp.map(o => `<div><span>${o.f.label}</span><i style="width:${(o.w / top * 100).toFixed(0)}%"></i></div>`).join("");
    if (!animated) return drawLoss();
    let i = 1; const step = () => { drawLoss(i); i += 3; if (i <= M.loss.length + 2) requestAnimationFrame(step); }; step();
  }

  $("bRetrain").onclick = () => { train(Math.floor(Math.random() * 1e6)); render(true); update(); };
  $("bWx").onclick = async () => {
    await wxReady;
    $("f_hum").value = Math.round(WX.hum); $("f_rain").value = WX.rain; update();
    $("bWx").textContent = WX.real ? `Clima real: ${Math.round(WX.hum)} % HR · ${WX.rain.toFixed(1)} mm` : "Sin conexión: valores típicos";
  };
  setVals(PRESETS["Lámpara quemada"]);
  render(false);
  window.addEventListener("hashchange", () => { if (location.hash === "#ia") render(true); });
})();
