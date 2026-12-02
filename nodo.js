// LumiAlerta – vista 3D del nodo: marcadores, piezas separadas, costos y realidad aumentada.
// El modelo (assets/nodo.glb y nodo.usdz) se genera con tools/modelo_nodo.mjs.
(function () {
  const $ = id => document.getElementById(id);
  const LIMITE = 120; // S/ tope por nodo
  const BOM = [
    { id: "esp32", nombre: "ESP32 DevKit V1", precio: 25, rol: "Cerebro del nodo", spec: "240 MHz · Wi-Fi 2.4 GHz · 3.3 V",
      desc: "Microcontrolador con Wi-Fi. Lee los sensores cada 5 minutos y envía el estado del poste a la plataforma por MQTT." },
    { id: "corriente", nombre: "Sensor de corriente SCT-013", precio: 22, rol: "¿La lámpara consume?", spec: "0–30 A · pinza no invasiva",
      desc: "Pinza que se cierra alrededor del cable de la lámpara, sin cortarlo. Mide cuánta corriente consume: si es cero de noche, hay falla." },
    { id: "voltaje", nombre: "Sensor de voltaje ZMPT101B", precio: 12, rol: "¿Hay energía en la red?", spec: "0–250 V AC · aislado",
      desc: "Mide el voltaje de la red. Con él la IA distingue una lámpara quemada (sí hay voltaje) de un corte del circuito o una caída de tensión." },
    { id: "ldr", nombre: "Fotorresistor LDR + resistencias", precio: 2, rol: "¿Es de día o de noche?", spec: "GL5528 · divisor resistivo",
      desc: "Mide la luz ambiente desde el techo de la caja para saber si la lámpara debería estar prendida." },
    { id: "fuente", nombre: "Fuente HLK-PM01 220 V → 5 V", precio: 14, rol: "Energía del nodo", spec: "5 V · 600 mA · 3 W",
      desc: "Toma energía del mismo poste y la convierte a 5 V para el ESP32. No necesita baterías." },
    { id: "caja", nombre: "Caja hermética IP65", precio: 20, rol: "Protección contra lluvia y polvo", spec: "115 × 90 × 55 mm · ABS + policarbonato",
      desc: "Caja con empaque y tapa transparente: resiste lluvia, polvo y sol. Se sujeta al poste con dos abrazaderas de acero." },
    { id: "accesorios", nombre: "Prensaestopas, bornera y cables", precio: 12, rol: "Conexión segura", spec: "Prensaestopas PG7 · bornera de 3 vías",
      desc: "Los prensaestopas dejan entrar los cables sin que pase el agua; la bornera conecta la red al nodo." },
  ];
  const total = BOM.reduce((s, b) => s + b.precio, 0);
  const soles = n => "S/ " + n.toLocaleString("es-PE");

  // ---- tabla de costos ----
  $("bom").innerHTML = BOM.map((b, i) => `<tr data-id="${b.id}"><td class="n"><span>${i + 1}</span></td><td>${b.nombre}</td><td class="p">${soles(b.precio)}</td></tr>`).join("") +
    `<tr class="tot"><td></td><td>Total por nodo</td><td class="p">${soles(total)}</td></tr>`;
  $("budgetFill").style.width = (total / LIMITE * 100) + "%";
  $("budgetTxt").textContent = `${soles(total)} de un tope de ${soles(LIMITE)} · margen de ${soles(LIMITE - total)} para imprevistos`;
  $("optTxt").innerHTML = "<b>Opcional, no incluido:</b> módulo LoRa SX1276 con antena (≈ S/ 35) para postes sin Wi-Fi; un solo gateway cubre el campus.";
  $("pNodes").textContent = soles(total * 30);
  $("pTotal").textContent = soles(total * 30 + 700);

  // ---- ficha del componente ----
  function select(id) {
    const i = BOM.findIndex(b => b.id === id), b = BOM[i];
    $("partIdx").textContent = `Componente · ${i + 1} de ${BOM.length}`;
    $("partName").textContent = b.nombre;
    $("partRole").textContent = b.rol;
    $("partDesc").textContent = b.desc;
    $("partSpec").textContent = b.spec;
    $("partPrice").textContent = soles(b.precio);
    document.querySelectorAll(".bom tr[data-id]").forEach(tr => tr.classList.toggle("sel", tr.dataset.id === id));
    document.querySelectorAll(".hot").forEach(h => h.classList.toggle("sel", h.dataset.id === id));
  }
  $("bom").onclick = e => { const tr = e.target.closest("tr[data-id]"); if (tr) select(tr.dataset.id); };
  select("esp32");

  // ---- modelo 3D: marcadores y vista explosionada (dos modelos: armado y con piezas separadas) ----
  const mv = $("mv");
  let HOT = [], exploded = false;
  const pos = (h, t) => (t ? h.explosionado : h.ensamblado).map(v => v.toFixed(4) + "m").join(" ");
  fetch("assets/nodo_hotspots.json").then(r => r.json()).then(list => {
    HOT = list;
    list.forEach((h, i) => {
      const b = document.createElement("button");
      b.className = "hot"; b.slot = "hotspot-" + h.id; b.dataset.id = h.id;
      b.dataset.position = pos(h, exploded); b.dataset.normal = "0m 0m 1m";
      b.textContent = i + 1; b.title = BOM.find(x => x.id === h.id).nombre;
      b.onclick = () => select(h.id);
      mv.appendChild(b);
    });
    select("esp32");
  });
  function setView(ex) {
    if (ex === exploded) return;
    exploded = ex;
    const orbit = mv.getCameraOrbit();
    mv.src = ex ? "assets/nodo_explosionado.glb" : "assets/nodo.glb";
    mv.addEventListener("load", () => { mv.cameraOrbit = `${orbit.theta}rad ${orbit.phi}rad ${orbit.radius}m`; mv.jumpCameraToGoal(); }, { once: true });
    HOT.forEach(h => mv.updateHotspot({ name: "hotspot-" + h.id, position: pos(h, ex) }));
    $("bAssembled").classList.toggle("on", !ex);
    $("bExploded").classList.toggle("on", ex);
    $("viewTxt").textContent = ex ? "Vista: piezas separadas" : "Vista: ensamblado";
  }
  $("bAssembled").onclick = () => setView(false);
  $("bExploded").onclick = () => setView(true);

  // ---- realidad aumentada ----
  $("bAR").onclick = () => {
    if (location.hash !== "#nodo") location.hash = "#nodo";
    if (mv.canActivateAR) mv.activateAR();
    else document.querySelector(".ar-card").scrollIntoView({ behavior: "smooth", block: "center" });
  };
})();
