// Genera el modelo 3D del nodo LumiAlerta (escala real, metros) -> nodo.glb y nodo_explosionado.glb (web/Android AR) + nodo.usdz (iPhone AR)
// y las posiciones de los marcadores (ensamblado / explosionado) -> nodo_hotspots.json
// Uso: node modelo_nodo.mjs <carpeta_salida>      (requiere: npm i three)
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import fs from "fs";
import path from "path";

// Node no trae FileReader: lo que necesita el exportador
globalThis.FileReader = class {
  readAsArrayBuffer(b) { b.arrayBuffer().then(r => { this.result = r; this.onload?.({ target: this }); this.onloadend?.(); }); }
  readAsDataURL(b) { b.arrayBuffer().then(r => { this.result = "data:application/octet-stream;base64," + Buffer.from(r).toString("base64"); this.onload?.({ target: this }); this.onloadend?.(); }); }
};

const OUT = process.argv[2] || ".";
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0, ...o });
const M = {
  abs: mat(0xc9ced3, { roughness: 0.6 }),
  placa: mat(0xece5d7, { roughness: 0.8 }),
  tapa: mat(0xdfe8ee, { transparent: true, opacity: 0.26, roughness: 0.08 }),
  acero: mat(0xc0c6cc, { metalness: 0.85, roughness: 0.3 }),
  poste: mat(0x8f969c, { roughness: 0.85 }),
  amarillo: mat(0xe8ad27, { roughness: 0.7 }),
  pcbAzul: mat(0x1d3f7a, { roughness: 0.5 }),
  pcbNegro: mat(0x1a1d21, { roughness: 0.5 }),
  shield: mat(0xb9bec4, { metalness: 0.9, roughness: 0.25 }),
  oro: mat(0xc9a24a, { metalness: 0.8, roughness: 0.3 }),
  negro: mat(0x202224, { roughness: 0.6 }),
  verde: mat(0x2f9e5b, { roughness: 0.6 }),
  naranja: mat(0xf06b30, { roughness: 0.5 }),
  azulPot: mat(0x2f7fd8, { roughness: 0.4 }),
  cobre: mat(0xc77b3a, { metalness: 0.6, roughness: 0.4 }),
  gris: mat(0x7d8590, { roughness: 0.6 }),
  rojo: mat(0xe5484d, { roughness: 0.5, emissive: 0x7a1010 }),
  domo: mat(0xf4f1ea, { transparent: true, opacity: 0.4, roughness: 0.05 }),
};
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o; };
const cyl = (r, h, m, x = 0, y = 0, z = 0, axis = "y", seg = 32) => {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), m); o.position.set(x, y, z);
  if (axis === "x") o.rotation.z = Math.PI / 2; if (axis === "z") o.rotation.x = Math.PI / 2; return o;
};
const between = (a, b, r, m) => { // cilindro entre dos puntos (cables)
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 12), m);
  o.position.copy(A.clone().add(B).multiplyScalar(0.5));
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return o;
};
const group = (name, ...kids) => { const g = new THREE.Group(); g.name = name; kids.forEach(k => g.add(k)); return g; };

// ---- dimensiones de la caja IP65 (115 x 90 x 55 mm) ----
const W = 0.115, H = 0.09, D = 0.055, t = 0.0025, Db = 0.04; // Db: profundidad de la base, el resto es la tapa
const zBack = -D / 2, zLid = zBack + Db;                       // la tapa va de zLid a D/2
const zPlaca = zBack + t + 0.002;                               // cara frontal de la placa de montaje

const scene = new THREE.Scene();

// Poste (tramo) + abrazaderas + cable de la lámpara
const zPoste = zBack - 0.045 - 0.006;
scene.add(group("Poste",
  cyl(0.045, 0.36, M.poste, 0, 0, zPoste, "y", 48),
  cyl(0.0455, 0.06, M.amarillo, 0, -0.15, zPoste, "y", 48),
  ...[-0.028, 0.028].map(y => { const a = new THREE.Mesh(new THREE.TorusGeometry(0.0475, 0.0022, 10, 48), M.acero); a.rotation.x = Math.PI / 2; a.position.set(0, y, zPoste); return a; }),
  box(0.04, 0.075, 0.006, M.acero, 0, 0, zBack - 0.003),
  cyl(0.0035, 0.32, M.negro, 0.082, -0.01, -0.02, "y", 16),
));

// Caja (base gris)
scene.add(group("Caja",
  box(W, H, t, M.abs, 0, 0, zBack + t / 2),
  box(t, H, Db, M.abs, -W / 2 + t / 2, 0, zBack + Db / 2),
  box(t, H, Db, M.abs, W / 2 - t / 2, 0, zBack + Db / 2),
  box(W, t, Db, M.abs, 0, H / 2 - t / 2, zBack + Db / 2),
  box(W, t, Db, M.abs, 0, -H / 2 + t / 2, zBack + Db / 2),
  box(W - 0.012, H - 0.012, 0.002, M.placa, 0, 0, zBack + t + 0.001),
));

// Tapa transparente (policarbonato) con tornillos
const lidD = D - Db;
scene.add(group("Tapa",
  box(W, H, t, M.tapa, 0, 0, D / 2 - t / 2),
  box(t, H, lidD, M.tapa, -W / 2 + t / 2, 0, zLid + lidD / 2),
  box(t, H, lidD, M.tapa, W / 2 - t / 2, 0, zLid + lidD / 2),
  box(W, t, lidD, M.tapa, 0, H / 2 - t / 2, zLid + lidD / 2),
  box(W, t, lidD, M.tapa, 0, -H / 2 + t / 2, zLid + lidD / 2),
  ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sy]) => cyl(0.003, 0.003, M.acero, sx * (W / 2 - 0.006), sy * (H / 2 - 0.006), D / 2 + 0.0005, "z")),
));

// 1. ESP32 DevKit (Wi-Fi)
const zE = zPlaca + 0.009;
scene.add(group("ESP32",
  box(0.052, 0.028, 0.0016, M.pcbNegro, 0, 0.017, zE),
  box(0.046, 0.0025, 0.0085, M.negro, 0, 0.017 + 0.0125, zE - 0.005),
  box(0.046, 0.0025, 0.0085, M.negro, 0, 0.017 - 0.0125, zE - 0.005),
  box(0.018, 0.0255, 0.0032, M.shield, 0.008, 0.017, zE + 0.0024),
  box(0.007, 0.018, 0.0004, M.oro, 0.022, 0.017, zE + 0.001),
  box(0.007, 0.0075, 0.003, M.shield, -0.0255, 0.017, zE + 0.0018),
  cyl(0.0012, 0.0015, M.negro, -0.016, 0.009, zE + 0.0015, "z"),
  cyl(0.0012, 0.0015, M.negro, -0.016, 0.025, zE + 0.0015, "z"),
  box(0.0016, 0.0012, 0.0008, M.rojo, -0.009, 0.026, zE + 0.0012),
));

// 2. Fuente HLK-PM01 (220 V -> 5 V)
scene.add(group("Fuente",
  box(0.034, 0.020, 0.015, M.negro, -0.03, -0.018, zPlaca + 0.0075),
  box(0.030, 0.0045, 0.0004, M.amarillo, -0.03, -0.0125, zPlaca + 0.0152),
  box(0.030, 0.0025, 0.0004, M.amarillo, -0.03, -0.023, zPlaca + 0.0152),
));

// 3. Sensor de voltaje ZMPT101B
const zV = zPlaca + 0.005;
scene.add(group("SensorVoltaje",
  box(0.049, 0.019, 0.0016, M.pcbAzul, 0.028, -0.02, zV),
  box(0.016, 0.016, 0.014, M.negro, 0.018, -0.02, zV + 0.0078),
  box(0.012, 0.0025, 0.0004, M.cobre, 0.018, -0.02, zV + 0.015),
  cyl(0.0035, 0.005, M.azulPot, 0.041, -0.02, zV + 0.0033, "z"),
  box(0.0018, 0.0012, 0.0018, M.shield, 0.0445, -0.013, zV + 0.0018),
));

// 4. Bornera (3 vías)
scene.add(group("Bornera",
  ...[-0.009, 0, 0.009].flatMap(x => [box(0.0078, 0.009, 0.009, M.verde, x, -0.037, zPlaca + 0.0045), cyl(0.0018, 0.0012, M.acero, x, -0.037, zPlaca + 0.0095, "z", 16)]),
));

// 5. Fotorresistor LDR (sobre la caja, mirando al cielo)
scene.add(group("LDR",
  cyl(0.0055, 0.006, M.negro, -0.035, H / 2 + 0.003, -0.004, "y"),
  cyl(0.0028, 0.0008, M.naranja, -0.035, H / 2 + 0.0064, -0.004, "y", 24),
  (() => { const d = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.domo); d.position.set(-0.035, H / 2 + 0.006, -0.004); return d; })(),
));

// 6. Prensaestopas + cables de entrada
scene.add(group("Prensaestopas",
  ...[-0.02, 0.02].flatMap(x => [cyl(0.0055, 0.012, M.gris, x, -H / 2 - 0.006, -0.008, "y"), cyl(0.0068, 0.003, M.gris, x, -H / 2 - 0.0015, -0.008, "y", 6), cyl(0.0028, 0.06, M.negro, x, -H / 2 - 0.042, -0.008, "y", 12)]),
  cyl(0.004, 0.009, M.gris, W / 2 + 0.0045, -0.026, -0.008, "x"),
));

// 7. Sensor de corriente SCT-013 (pinza no invasiva sobre el cable de la lámpara)
scene.add(group("SensorCorriente",
  (() => { const tor = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0052, 16, 40), M.negro); tor.rotation.x = Math.PI / 2; tor.position.set(0.082, -0.058, -0.02); return tor; })(),
  box(0.012, 0.007, 0.004, M.azulPot, 0.082, -0.058, -0.0045),
  between([0.0745, -0.026, -0.008], [0.0715, -0.052, -0.017], 0.0015, M.gris),
));

// ---- vista explosionada: desplazamiento de cada pieza ----
const EXPL = {
  Tapa: [0, 0, 0.085], ESP32: [0, 0.012, 0.055], Fuente: [-0.012, -0.006, 0.04], SensorVoltaje: [0.014, -0.006, 0.04],
  Bornera: [0, -0.016, 0.03], LDR: [0, 0.04, 0], Prensaestopas: [0, -0.03, 0], SensorCorriente: [0.05, 0, 0.01],
};

// ---- marcadores (pieza del BOM -> punto en el modelo) ----
const HOT = [
  ["esp32", "ESP32", [0.008, 0.017, zE + 0.004]],
  ["corriente", "SensorCorriente", [0.093, -0.058, -0.02]],
  ["voltaje", "SensorVoltaje", [0.018, -0.02, zV + 0.0148]],
  ["ldr", "LDR", [-0.035, H / 2 + 0.012, -0.004]],
  ["fuente", "Fuente", [-0.03, -0.018, zPlaca + 0.0155]],
  ["caja", "Tapa", [-0.046, -0.033, D / 2 + 0.001]],
  ["accesorios", "Bornera", [0, -0.037, zPlaca + 0.01]],
];
const hotspots = HOT.map(([id, g, p]) => {
  const e = EXPL[g] || [0, 0, 0];
  return { id, ensamblado: p.map(v => +v.toFixed(4)), explosionado: p.map((v, i) => +(v + e[i]).toFixed(4)) };
});

const exp = new GLTFExporter();
const toGlb = () => new Promise((res, rej) => exp.parse(scene, res, rej, { binary: true }));
fs.writeFileSync(path.join(OUT, "nodo.glb"), Buffer.from(await toGlb()));
// mismo modelo con las piezas separadas (vista explosionada)
Object.entries(EXPL).forEach(([n, d]) => scene.getObjectByName(n).position.add(new THREE.Vector3(...d)));
fs.writeFileSync(path.join(OUT, "nodo_explosionado.glb"), Buffer.from(await toGlb()));
Object.entries(EXPL).forEach(([n, d]) => scene.getObjectByName(n).position.sub(new THREE.Vector3(...d)));
fs.writeFileSync(path.join(OUT, "nodo_hotspots.json"), JSON.stringify(hotspots, null, 1));
try {
  const usdz = await new USDZExporter().parseAsync(scene);
  fs.writeFileSync(path.join(OUT, "nodo.usdz"), Buffer.from(usdz));
} catch (e) { console.log("USDZ no generado:", e.message); }
console.log("ok", fs.readdirSync(OUT).filter(f => f.startsWith("nodo")).map(f => f + " " + fs.statSync(path.join(OUT, f)).size).join(", "));
