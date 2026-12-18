Build Tenkai (`tenkai`): a real-time anime VFX virtual camera web app for Windows 11, OBS Virtual Camera, and Google Meet.

Stack: Vite, React, TypeScript, Three.js, @mediapipe/tasks-vision, Tailwind CSS, lucide-react.

Hard rules:
1. Set the package name and document title to Tenkai (`tenkai`).
2. Write clean, production-grade TypeScript, TSX, CSS, and GLSL with zero comments in any source file.
3. Keep the 60fps webcam, MediaPipe, and Three.js loop completely outside React state inside src/engine/. Push throttled telemetry snapshots to React at roughly 10 Hz only.
4. Run MediaPipe inference on a downscaled 480x270 offscreen canvas with an adaptive scheduler so vision stays responsive without stalling the 1280x720 render loop.
5. Provide two routes: `/` for the obsidian charcoal control studio with a 1.2s animated iris startup intro, and `/?mode=stage` for a completely chromeless 1280x720 output canvas meant for OBS capture.
6. No generic dashboard cards or filler text. Use dark charcoal (#0B0D11), hairline borders (rgba(255,255,255,0.08)), monospace telemetry, and state-colored accents (cyan for Blue, crimson for Red, violet for Hollow Purple, ember gold for Shrine).
7. Support keyboard overrides at all times: 1 Domain Void, 2 Domain Shrine, 3 Lapse Blue, 4 Reversal Red, 5 Hollow Purple burst, 6 Itachi crow disappear/respawn toggle, B capture clean background plate (3s countdown), R reset state, H toggle control drawer.
8. Maintain mirrored display consistency in webcam space so the user's visible left hand maps to the left screen slot and right hand to the right screen slot.
