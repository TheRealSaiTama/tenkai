<div align="center">

# TENKAI (`tenkai`)

**Real-time anime VFX virtual camera built in TypeScript, WebGL / GLSL, MediaPipe, and Web Audio — engineered for Windows 11, OBS Virtual Camera, and Google Meet.**

[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2_HDR-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-Vision-0097A7?style=for-the-badge&logo=google&logoColor=white)](https://developers.google.com/mediapipe)
[![React](https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)

<br/>

[Features](#-features) • [Architecture](#-architecture) • [Hollow Purple Mechanics](#-hollow-purple-merge-carry--flick) • [Gesture Training](#-gesture-trainer--combo-fsm) • [Hotkeys](#-hotkeys) • [OBS & Google Meet Setup](#-windows-11-obs--google-meet-setup)

</div>

---

## ⚡ Features

| Effect / System | Description |
| --- | --- |
| **Domain Expansion: Infinite Void (`1`)** | Expanding origin curtain with radial anime speedlines, B/W impact frames, black-hole gravitational lensing & tiled accretion disk GLSL shader, warp streaks, and cyan-indigo silhouette rim lighting. |
| **Domain Expansion: Malevolent Shrine (`2`)** | Eclipsed blood moon storm sky, dark pagoda & torii silhouettes over rippled water reflections, ember ash particles, slash flashes, and ember-gold/crimson rim lighting. |
| **Lapse Blue & Reversal Red (`3` / `4`)** | Independent per-hand HDR energy orbs locked cleanly to One-Euro-filtered `palmCenter` or `indexTip`, casting dynamic cyan/crimson rim light onto nearby cheek and shoulder edges. |
| **Hollow Purple (`5` / Merge + Flick)** | Bringing **Blue** and **Red** together merges them into a stabilized singularity held in **either hand**, ready to coil, aim, and throw with a **finger-flick / wrist-whip** shot & ionized plasma trail. |
| **Itachi Crow Illusion (`6` / Seal Combo)** | Pre-allocated GPU `InstancedMesh` crow flock (up to 220 animated birds + 72 drifting feather quads), hero crimson-glint flybys masking the transition, and an FBM ink-and-feather silhouette dissolve onto a clean room plate (`B`) or active Domain. |
| **Layered Sound Engine (`M`)** | Web Audio synthesizer with convolution reverb and waveshaper saturation paired with real crow, raven, gong, shatter, and explosion audio samples, plus clean gain-ramped orbital hums. |
| **Chromeless OBS Stage (`/?mode=stage`)** | Full-bleed zero-chrome `1280x720` render surface with idle cursor auto-hide and URL flags (`?audio=0`, `?mirror=0`) for live calls without double audio echo. |

---

## 🧠 Architecture

Tenkai keeps the `60fps` webcam, MediaPipe inference, gesture classification, Web Audio triggers, and Three.js HDR compositor completely outside React state inside `src/engine/`, pushing throttled ~10 Hz snapshots to React HUD components.

```mermaid
flowchart LR
  Cam["Webcam 1280x720\n(Optional Exposure/WB Lock)"] --> Downscale["Offscreen Canvas\n320x180 / 480x270 / 640x360"]
  Downscale --> MP["MediaPipe Tracker\nHandLandmarker + ImageSegmenter"]
  MP --> Filter["One Euro Filter\n& Mask Lerp Buffer"]
  Filter --> Features["72D Per-Hand /\n148D Two-Hand Features"]
  Features --> KNN["Dual Weighted k-NN\n(k = 7)"]
  KNN --> FSM["Debouncer & Seal Combo FSM\n(IDLE -> A -> B -> C -> TRIGGERED)"]
  FSM --> Audio["Web Audio SFX Engine"]
  FSM --> Comp["Three.js HDR EffectComposer\nDomains · Orbs · Flick Trail · Crows"]
  Cam --> Comp
  Comp --> Output["Studio (/) & Chromeless Stage (/?mode=stage)"]
  FSM -. "~10 Hz Snapshot" .-> ReactHUD["TelemetryStrip & GestureRecorder"]
```

### Project Layout

```text
tenkai/
├── public/
│   ├── mediapipe/
│   │   ├── models/                # Local hand_landmarker.task & selfie_segmenter_landscape.tflite
│   │   └── wasm/                  # Locally served MediaPipe WASM runtime
│   └── sfx/                       # Bundled OGG layers + optional custom MP3 overrides
└── src/
    ├── audio/sfxEngine.ts         # Procedural synth + sample layered Web Audio engine
    ├── components/
    │   ├── GestureRecorder.tsx    # Collapsible [H] trainer, confidence meters & threshold tuners
    │   ├── IntroShutter.tsx       # 1.2s animated iris studio reveal on /
    │   ├── StageView.tsx          # Chromeless OBS capture route (/?mode=stage)
    │   └── TelemetryStrip.tsx     # Live FPS, inference ms, hand slots, SFX & state badges
    ├── engine/
    │   ├── pipeline.ts            # Main 60fps requestAnimationFrame loop & hotkeys
    │   └── types.ts               # Shared TypeScript contracts
    ├── gestures/
    │   ├── knnClassifier.ts       # Dual-bank weighted k-NN (two-hand + per-hand)
    │   ├── stateMachine.ts        # Domain debouncer, Blue/Red hold & Itachi combo FSM
    │   └── store.ts               # IndexedDB persistence (tenkai-gestures) + JSON import/export
    ├── math/
    │   ├── handFeatures.ts        # Scale/translation-invariant 72D & 148D pose vectors
    │   └── oneEuroFilter.ts       # Jitter-free adaptive landmark smoothing
    ├── vfx/
    │   ├── compositor.ts          # HDR HalfFloat EffectComposer, UnrealBloom & Impact pass
    │   ├── effects/
    │   │   ├── crowFlock.ts       # InstancedMesh vertex-animated crows & feather quads
    │   │   └── hollowPurple.ts    # Converge -> Carry -> Finger-Flick -> Plasma Wake blast
    │   └── shaders/               # Custom GLSL domain, orb, composite & impact shaders
    └── vision/
        ├── maskBuffer.ts          # Temporal selfie mask smoothing & live silhouette bbox
        ├── tracker.ts             # Adaptive-budget MediaPipe runner
        └── webcam.ts              # Mirrored 16:9 webcam capture & optional hardware locks
```

---

## 🟣 Hollow Purple: Merge, Carry & Flick

1. **Merge (`CONVERGING` → `SNAP`):** Activate **Lapse Blue** on one hand and **Reversal Red** on the opposite hand and bring your palms within `mergeRadius` (or press `5`). The two orbs spiral together and snap into **Hollow Purple**.
2. **Carry in Either Hand (`CARRYING`):** Instead of detonating immediately, the stabilized singularity locks onto whichever hand holds it and transfers seamlessly if you switch hands.
3. **Coil & Flick to Shoot (`BLAST`):**
   - **Pinch / Coil:** Pinch your thumb toward your index/middle finger to pull and compress the singularity right between your fingertips while lightning arcs intensify.
   - **Snap / Whip / Thrust:** Flick your fingers open, whip your fingertip quickly, or thrust toward the lens to fire Hollow Purple along your aim vector with a blinding directional plasma wake and trailing lightning bolts.
   - **Manual Launch:** Press `5` a second time while carrying to shoot along your `wrist → indexTip` aim line.

---

## ✋ Gesture Trainer & Combo FSM

Open the collapsible **`[H]`** drawer to train custom poses straight from your own desk distance and camera framing:

- **Two-Hand Bank:** `neutral`, `domain_void`, `domain_shrine`, `seal_a`, `seal_b`, `seal_c`
- **Per-Hand Bank:** `neutral_hand`, `lapse_blue`, `reversal_red` *(evaluated independently per hand slot so Blue & Red activate simultaneously)*
- **Training Tip:** Capture **200+ samples of `neutral` and `neutral_hand` first** while talking, typing, and resting naturally before recording `150–180` samples per ability. Export your bank and save it at `public/gestures.json` to auto-load on every startup.
- **Itachi Seal Combo FSM:** Transitions sequentially through `IDLE → SEAL_A → SEAL_B → SEAL_C → TRIGGERED` (or toggle **`2-SEAL`** mode in the drawer) within `sealStepWindowMs` (`3200ms` default, refreshed while holding an active seal).

---

## ⌨️ Hotkeys

| Key | Action |
| --- | --- |
| `1` | Toggle **Domain Void** |
| `2` | Toggle **Domain Shrine** |
| `3` | Toggle **Lapse Blue** |
| `4` | Toggle **Reversal Red** |
| `5` | Merge / Carry / Launch **Hollow Purple** |
| `6` | Toggle **Itachi Crow Vanish / Respawn** |
| `B` | Capture clean empty-room background plate (`3s` countdown) |
| `R` | Reset all active domains, orbs, crows & audio loops |
| `H` | Toggle studio control drawer (`/` only) |
| `M` | Mute / unmute SFX |
| `?` | Toggle hotkey legend overlay (`/` only) |

---

## 🚀 Quick Start

```powershell
git clone https://github.com/TheRealSaiTama/tenkai.git
cd tenkai
npm install
npm run dev
```

- **Control Studio:** `http://localhost:5173/`
- **OBS Chromeless Stage:** `http://localhost:5173/?mode=stage&audio=0&mirror=0`

### URL Query Flags & Performance Presets

| Flag | Effect |
| --- | --- |
| `?mode=stage` | Chromeless `1280x720` canvas with 2s idle cursor auto-hide |
| `?audio=0` / `?audio=1` | Force mute (`0`) or unmute (`1`) on load |
| `?mirror=0` / `?mirror=1` | Force unmirrored (`0`) or mirrored (`1`) final display orientation |

Switch presets live inside the **`SYSTEM`** drawer tab:
- **`SAFE` (`laptop_safe`):** `320x180` inference, relaxed segmentation cadence, DPR `1.0`, `80` crows
- **`BAL` (`balanced`):** `480x270` inference, adaptive segmentation, DPR `1.5`, `120` crows *(default)*
- **`HQ` (`high_quality`):** `640x360` inference, tight segmentation cadence, DPR `1.5`, `180` crows

---

## 🎥 Windows 11 OBS & Google Meet Setup

1. Open `http://localhost:5173/?mode=stage&audio=0&mirror=0` in a **separate Chromium/Edge window** (do not minimize it, so `requestAnimationFrame` keeps running at full speed behind Google Meet or on a second monitor).
2. In **OBS Studio**, add a **Window Capture** source targeting that stage window and set **Capture Method** to **Windows 10 (1903 and up)**.
3. Hold `Alt` and drag the top edge to crop the browser bar, fit to `1280x720`, and click **Start Virtual Camera**.
4. Select **OBS Virtual Camera** inside Google Meet Video settings (`?mirror=0` sends true left/right orientation to callers while Meet mirrors only your self-preview tile).

---

## 🎨 Drop-In Custom Assets (Optional)

| Path | Purpose |
| --- | --- |
| `public/gestures.json` | Auto-loaded trained k-NN gesture bank & tuner config |
| `public/domains/void.mp4` | Looping muted video override for Domain Void |
| `public/domains/shrine.mp4` | Looping muted video override for Domain Shrine |
| `public/sfx/domain_void.mp3` | Custom SFX override for Domain Void |
| `public/sfx/domain_shrine.mp3` | Custom SFX override for Domain Shrine |
| `public/sfx/purple.mp3` | Custom SFX override for Hollow Purple |
| `public/sfx/crows.mp3` | Custom SFX override for crow vanish |
| `public/sfx/crows_in.mp3` | Custom SFX override for crow respawn |

---

## 🛠️ Verification Commands

```powershell
npm run lint
npm run build
```
