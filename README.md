# LumiAlerta

**Si un poste deja de alumbrar, LumiAlerta lo va a detectar.**

Monitoreo inteligente del alumbrado público · Hackathon Smart City San Marcos 2026 (UNMSM · FIEE · CITE) · Desafío 2: Energía.

- Demo en vivo: https://lumialerta-web.vercel.app
- Presentación (pitch animado): https://lumialerta-web.vercel.app/presentacion/

## Qué hace

Un nodo IoT en cada poste (ESP32 + sensores de corriente, voltaje y luz, ~S/ 107) reporta si la lámpara enciende y cuánto consume. La plataforma web:

- **Monitoreo**: mapa de la Ciudad Universitaria con 30 postes, KPIs, alertas al técnico y mapa de calor de fallas.
- **IA**: regresión logística multinomial entrenada en el navegador que separa una falla real de un corte, caída de tensión, clima o lectura errónea (clima real de Lima con Open-Meteo).
- **Nodo 3D y AR**: modelo del nodo con su caja IP65, piezas, costos y vista en realidad aumentada.
- **Reporte vecinal por QR** y alerta por Telegram (opcional).

| Estado | |
|---|---|
| Funciona | Web, IA, mapa de calor, 3D y AR |
| Simulado | 30 nodos (mismo formato de datos que enviaría el ESP32) y datos de entrenamiento |
| Pendiente | Nodo físico ESP32 y piloto con el Laboratorio Smart Campus del CITE |

## Estructura

| Ruta | Contenido |
|---|---|
| `index.html`, `styles.css`, `app.js` | Plataforma de monitoreo |
| `ml.js` | Modelo de IA y laboratorio |
| `nodo.js`, `assets/nodo*.glb`, `assets/nodo.usdz` | Nodo en 3D y AR |
| `tools/modelo_nodo.mjs` | Genera los modelos 3D con three.js (`npm i three`) |
| `presentacion/` | Pitch en HTML con animaciones |

## Cómo correrlo

Todo es estático, sin servidor propio:

```bash
python -m http.server 8123
```

Abre http://localhost:8123 (la cámara solo funciona en `localhost` o HTTPS). La presentación está en http://localhost:8123/presentacion/: flechas para avanzar, `F` pantalla completa, `D` demo en vivo, `N` nodo 3D, `T` cronómetro.

El token de Telegram se guarda solo en el navegador; no se sube al repositorio.

## Equipo

Fabricio Ricapa (UTEC, representante) · Mario Paucar (UTEC) · Luis Quispe (UTEC) · Wesley Laura (UTEC) · Mathias Vilca (PUCP)

Se usó IA como apoyo en el desarrollo del código.
