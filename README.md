# Finger Motion

Hold up one hand to make a 3D wireframe hover above your palm. Raise different fingers to change its shape, then use your other hand to resize, spin, or roll it.

Finger Motion uses Three.js for rendering and MediaPipe for gesture recognition. The Windows launcher runs four recognition workers locally. A browser-only mode works without Python.

## Start on Windows

Install **Node.js 24** with npm and **64-bit Python 3.12** with the Windows Python launcher. Use a recent version of Edge or Chrome with WebGL enabled.

1. Download and extract the repository, or clone it with Git.
2. Double-click [start-finger-motion.cmd](start-finger-motion.cmd). The first launch installs dependencies, downloads the 8.37 MB gesture model, and builds the app. Keep the terminal open.
3. Open [Finger Motion](http://127.0.0.1:4174/) if the browser does not open automatically. Allow camera access.
4. Show one hand first to choose the lead hand. Bring your other hand into view once the shape appears.

To stop the server, press **Ctrl+C** in its terminal. To try the animation without a camera, open the [camera-free demo](http://127.0.0.1:4174/?demo) while the server is running.

## Controls

The first hand controls position and shape. The figure follows the palm with a slight delay.

| Raised fingers | Shape |
| --- | --- |
| 0 | Cylinder |
| 1 | Line |
| 2 | Flat frame |
| 3 | Triangular prism |
| 4 | Cube |
| 5 | Pentagonal prism |

Use the second hand to manipulate the figure.

| Motion | Effect |
| --- | --- |
| Pinch thumb and index finger, or close the hand | Shrink |
| Open the hand | Enlarge |
| Flick the index finger | Spin with inertia |
| Twist the wrist | Roll in the plane of the screen |

The display also labels seven poses for either hand — closed fist, open palm, pointing up, thumbs down, thumbs up, peace sign, and I love you. The controls use finger count and movement, so a gesture label can change without triggering a separate action.

## Browser-only development

With Node.js and npm installed, run these commands from the project folder.

```sh
npm ci
npm run dev
```

Open the address printed by Vite. Append `?demo` to skip camera access. Run `npm run build` to generate the production files in `dist/`.

## Native development

For a manual setup on Windows, run these commands in PowerShell from the project folder.

```powershell
npm ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements.txt
npm run build
.\.venv\Scripts\python.exe scripts\serve.py
```

The Python server serves the compiled app from `dist/`. Rebuild after editing the frontend and refresh the page. Restart the server after editing Python.

## Tracking and privacy

The browser requests video only. In native mode it sends resized JPEG frames to a WebSocket on the same PC at `127.0.0.1:4174`. The server processes frames in memory and returns hand landmarks and gesture labels. The app does not record video or send camera frames to a cloud service.

Only one tab can use the native workers at a time. If the tracking connection fails, the page attempts browser processing. To force it, open [browser mode](http://127.0.0.1:4174/?browser). If the whole server has stopped, restart the launcher.

## Reading the FPS counters

- **Render** measures the animation loop.
- **Tracking** counts updates with a hand in view, including motion estimated between model results.
- **Model** counts fresh recognition results used by the tracker.

On an Intel Core i7-8665U laptop, the four-worker Python benchmark processed 888 of 900 scheduled frames in 30 seconds. The full app received about 16–22 usable two-hand model results per second in separate tests with the browser and 3D scene running. These measurements used a simulated camera with a moving two-hand photo. Live performance depends on hardware, lighting, and movement.

## Troubleshooting

- **Camera blocked** — Allow the camera in the browser’s site settings and refresh.
- **Browser mode appears unexpectedly** — Close other Finger Motion tabs and reopen the launcher URL. Check that the terminal is still running.
- **Missing model or WebAssembly files** — Run `node scripts/fetch-assets.mjs` with an internet connection, then rebuild.
- **Figure changes hands** — Move both hands out of view for a second, then introduce the lead hand first.

## Credits

Based on [Ramazanm1nd3R/hands-detect-figer-motion](https://github.com/Ramazanm1nd3R/hands-detect-figer-motion). This version adds an English interface, gesture labels, motion tracking between model updates, a local four-worker Python backend, and a Windows launcher.
