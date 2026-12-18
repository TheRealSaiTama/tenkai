# Tenkai (`tenkai`)

Real-time anime VFX virtual camera web app for Windows 11, OBS Virtual Camera, and Google Meet.

## Quick Start

```powershell
npm install
npm run dev
```

- **Control Studio:** `http://localhost:5173/`
- **Chromeless OBS Stage:** `http://localhost:5173/?mode=stage`

### URL Query Flags

| Flag | Effect |
| --- | --- |
| `?mode=stage` | Chromeless 1280x720 output canvas with auto-hiding idle cursor |
| `?audio=0` / `?audio=1` | Force mute (`0`) or unmute (`1`) on load (overrides `localStorage`) |
| `?mirror=0` / `?mirror=1` | Force raw orientation (`0`) or mirrored self-view (`1`) on final display |

Example dual-window stage URL to prevent double audio echo:
`http://localhost:5173/?mode=stage&audio=0`

## Hotkeys

| Key | Action |
| --- | --- |
| `1` | Toggle Domain Void |
| `2` | Toggle Domain Shrine |
| `3` | Toggle Lapse Blue |
| `4` | Toggle Reversal Red |
| `5` | Trigger Hollow Purple burst |
| `6` | Toggle Itachi crow vanish / respawn |
| `B` | Capture clean background plate (3s countdown) |
| `R` | Reset all active states and loops |
| `H` | Toggle studio control drawer |
| `M` | Mute / unmute SFX |
| `?` | Toggle hotkey legend (`/` studio only) |

## Drop-In Custom Assets

All custom assets are optional; Tenkai falls back cleanly to IndexedDB banks, procedural GLSL shaders, and procedural Web Audio synthesis when absent.

| Path | Purpose |
| --- | --- |
| `public/gestures.json` | Auto-loaded trained k-NN gesture bank + tuner thresholds |
| `public/domains/void.mp4` | Optional muted looping video backdrop for Domain Void |
| `public/domains/shrine.mp4` | Optional muted looping video backdrop for Domain Shrine |
| `public/sfx/domain_void.mp3` | Optional audio override for Domain Void |
| `public/sfx/domain_shrine.mp3` | Optional audio override for Domain Shrine |
| `public/sfx/purple.mp3` | Optional audio override for Hollow Purple |
| `public/sfx/crows.mp3` | Optional audio override for Itachi crow vanish |
| `public/sfx/crows_in.mp3` | Optional audio override for Itachi crow respawn |

## Windows 11 OBS Virtual Camera & Google Meet Setup

1. Open `http://localhost:5173/?mode=stage&audio=0` in its own Chrome/Edge window (not minimized; keep it behind Google Meet or on a second display so Chromium does not throttle `requestAnimationFrame`).
2. In OBS Studio, add a **Window Capture** source targeting that stage window using **Windows 10 (1903 and up)** capture method.
3. Hold `Alt` and drag the top border of the OBS source to crop out the browser tab/address bar, then fit the 1280x720 canvas to the OBS output.
4. Click **Start Virtual Camera** in OBS Studio.
5. In Google Meet, select **OBS Virtual Camera** as your video input. Google Meet mirrors only your local self-preview tile while sending the unmirrored feed to participants; verify orientation with `?mirror=0` or the **Output Mirror** toggle in the `SYSTEM` drawer tab.

## Scripts

```powershell
npm run lint
npm run build
```
