# Morphora

[![CI & Tests](https://github.com/atharvawagh-03/Morphora/actions/workflows/ci.yml/badge.svg)](https://github.com/atharvawagh-03/Morphora/actions/workflows/ci.yml)
[![Deploy Showcase](https://github.com/atharvawagh-03/Morphora/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/atharvawagh-03/Morphora/actions/workflows/deploy-pages.yml)
[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.13-blue.svg)](https://python.org)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL-black.svg)](https://threejs.org/)

Gesture-controlled Three.js particle art — webcam hand gestures select a blue butterfly, red dragon, or dark pink lily represented by glowing point clouds sampled from the reference artwork.

**Stack:** Python · MediaPipe · OpenCV · Three.js · WebGL · OSC

---

## 🌐 Showcase Website & Live Demo

Morphora includes a responsive web showcase featuring particle visuals, state diagrams, gesture references, and installation blueprints.

- **Local Preview** (Node.js/npm are required to build the Three.js renderer):
  ```bash
  python tools/serve_website.py
  # Open http://localhost:8080
  ```
- The preview server installs website dependencies on first run and builds the particle renderer.
- **Deployment:** Pre-configured for automatic **GitHub Pages**, **Vercel**, and **Netlify** deployments. See [Deployment Guide](docs/DEPLOYMENT.md).

---

## Architecture

```
Python (gesture truth) ──SSE :8765──▶ Browser (Three.js visual truth)
                   └──OSC UDP :7000──▶ Optional TouchDesigner setup
```

- **Python** captures webcam, detects fist / open palm / pinch, runs a timed state machine, and sends state updates to the local browser.
- **Three.js** renders the three 10,000-point forms, sampled from the included reference artwork, with animated glow shaders.
- OSC output remains available on port **7000** for the existing TouchDesigner network.

---

## Quick start

### 1. Start the Three.js showcase

```bash
python tools/serve_website.py
```

The preview server opens `http://localhost:8080` and installs/builds the website renderer if needed.

### 2. Start the gesture tracker

```powershell
cd python
pip install -r requirements.txt
python main.py
```

The tracker publishes live state changes to the browser on `127.0.0.1:8765`. Click any model card to preview it without a webcam.

### One-click Windows launcher

With Python, Node.js, and the Python project dependencies installed, run:

```bat
tools\launch_threejs_morphora.bat
```

This starts the website and webcam gesture tracker in separate windows.

---

## Gestures

| Gesture | Action |
|---------|--------|
| Left fist → open | Butterfly → Dragon → Lily |
| Right pinch (on Lily) | Toggle cube open |
| Both hands open | Reset to Butterfly |

Press `q` to quit, `r` to force reset.

---

## Legacy TouchDesigner integration

The existing TouchDesigner project and OSC sender remain available:
```bash
# In python/ — OSC monitor
python test_osc_monitor.py

# State machine checks
python test_state_machine.py

# OSC demo sequence (for TouchDesigner testing)
python simulate_gestures.py
python simulate_gestures.py --step   # pause between gestures
```

### TouchDesigner point-cloud placeholders

Ten-thousand-point OBJ placeholders for the legacy TouchDesigner network live in `touchdesigner/models/`. The Three.js showcase instead samples the corresponding artwork in `website/assets/images/`.

Regenerate:
```bash
python tools/generate_point_clouds.py
```

---

## Project structure

```
Morphora/
├── .github/workflows/        # CI/CD: Automated Tests & GitHub Pages Deployment
│   ├── ci.yml                # Python unit tests & model integrity
│   └── deploy-pages.yml      # Automatic GitHub Pages publish
├── python/                   # Gesture detection + OSC sender
│   ├── main.py               # Webcam pipeline
│   ├── config.py             # System constants & states
│   ├── hand_tracker.py       # MediaPipe Tasks wrapper
│   ├── gesture_detector.py   # Geometric classifier
│   ├── state_machine.py      # Timed finite state machine
│   ├── osc_sender.py         # OSC dispatcher
│   ├── visual_bridge.py      # Local SSE state bridge to website
│   ├── simulate_gestures.py  # Mock gesture simulator
│   └── test_*.py             # Unit tests & monitors
├── touchdesigner/            # TD project, models, shaders, scripts
│   ├── main.toe              # Primary TouchDesigner project
│   ├── SETUP.md              # TD build guide
│   ├── models/               # 10,000-point OBJ models
│   ├── shaders/              # GLSL morphing shaders
│   └── scripts/              # Setup & OSC handler scripts
├── website/                  # Three.js point-cloud showcase
│   ├── index.html            # Main showcase structure
│   ├── style.css             # Glassmorphic dark styling
│   ├── script.js             # Interactive particle canvas & UI
│   ├── src/visuals.js        # Three.js point-cloud renderer
│   ├── package.json          # Three.js + build dependencies
│   └── assets/images/        # High-resolution visual captures & favicon
├── tools/                    # Generators & utilities
│   ├── launch_morphora.bat   # Unattended gallery auto-launcher
│   ├── serve_website.py      # Zero-dependency local website previewer
│   └── generate_point_clouds.py # Mathematical OBJ point cloud generator
├── docs/                     # Documentation & guides
│   ├── DEPLOYMENT.md         # Deployment: Web (Pages/Vercel) & Physical (Kiosk)
│   ├── TESTING.md            # Verification procedures
│   └── TROUBLESHOOTING.md    # Common pitfalls & debugging
├── vercel.json               # Zero-config Vercel deployment
└── netlify.toml              # Zero-config Netlify deployment
```

---

## Docs & Guides

- [Deployment Guide (Web & Physical Kiosk)](docs/DEPLOYMENT.md)
- [TouchDesigner setup](touchdesigner/SETUP.md)
- [Testing procedure](docs/TESTING.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

---

## License

See individual 3D model credits in `assets/references/MODEL_CREDITS.md`.
