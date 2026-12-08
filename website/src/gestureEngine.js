import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_TIP = 12;
const RING_TIP = 16;
const PINKY_TIP = 20;
const FINGERTIPS = [INDEX_TIP, MIDDLE_TIP, RING_TIP, PINKY_TIP];

const FIST_DISTANCE_THRESHOLD = 0.45;
const OPEN_PALM_DISTANCE_THRESHOLD = 0.45;
const PINCH_CLOSE_THRESHOLD = 0.12;
const PINCH_OPEN_THRESHOLD = 0.18;
const STABILITY_FRAMES = 4;
const EVENT_COOLDOWN_MS = 600;
const MORPH_DURATION_MS = 2500;

const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const LOCAL_WASM_PATH = 'assets/mediapipe/wasm';
const LOCAL_MODEL_PATH = 'assets/mediapipe/hand_landmarker.task';
const FALLBACK_MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function dist3(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const dz = (a.z || 0) - (b.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function palmCenter(landmarks) {
    const w = landmarks[WRIST];
    const m = landmarks[MIDDLE_MCP];
    return {
        x: (w.x + m.x) / 2,
        y: (w.y + m.y) / 2,
        z: ((w.z || 0) + (m.z || 0)) / 2,
    };
}

function handScale(landmarks) {
    return Math.max(dist3(landmarks[WRIST], landmarks[MIDDLE_MCP]), 1e-6);
}

function isFist(landmarks) {
    const center = palmCenter(landmarks);
    const scale = handScale(landmarks);
    let maxRatio = 0;
    for (const tip of FINGERTIPS) {
        const ratio = dist3(landmarks[tip], center) / scale;
        if (ratio > maxRatio) maxRatio = ratio;
    }
    return maxRatio < FIST_DISTANCE_THRESHOLD;
}

function isOpenPalm(landmarks) {
    const center = palmCenter(landmarks);
    const scale = handScale(landmarks);
    let minRatio = Infinity;
    for (const tip of FINGERTIPS) {
        const ratio = dist3(landmarks[tip], center) / scale;
        if (ratio < minRatio) minRatio = ratio;
    }
    return minRatio > OPEN_PALM_DISTANCE_THRESHOLD;
}

class BrowserGestureDetector {
    constructor() {
        this.leftBuffer = [];
        this.rightBuffer = [];
        this.leftPrev = 'none';
        this.rightPrev = 'none';
        this.leftPinchActive = false;
        this.rightPinchActive = false;
        this.lastEventTime = 0;
    }

    _pinchPose(landmarks, active) {
        const pinchDist = dist3(landmarks[THUMB_TIP], landmarks[INDEX_TIP]) / handScale(landmarks);
        if (active) {
            if (pinchDist > PINCH_OPEN_THRESHOLD) return ['open', false];
            return ['pinch', true];
        }
        if (pinchDist < PINCH_CLOSE_THRESHOLD) return ['pinch', true];
        return ['neutral', false];
    }

    _classify(landmarks, side) {
        if (!landmarks) {
            if (side === 'left') this.leftPinchActive = false;
            else this.rightPinchActive = false;
            return 'none';
        }
        const active = side === 'left' ? this.leftPinchActive : this.rightPinchActive;
        const [pinchPose, pinchActive] = this._pinchPose(landmarks, active);
        if (side === 'left') this.leftPinchActive = pinchActive;
        else this.rightPinchActive = pinchActive;

        if (pinchPose === 'pinch') return 'pinch';
        if (isFist(landmarks)) return 'fist';
        if (isOpenPalm(landmarks)) return 'open';
        return 'neutral';
    }

    _pushAndStable(buffer, pose) {
        buffer.push(pose);
        if (buffer.length > STABILITY_FRAMES) buffer.shift();
        if (buffer.length < STABILITY_FRAMES) return 'none';
        const first = buffer[0];
        return buffer.every((p) => p === first) ? first : 'none';
    }

    update(hands) {
        const rawLeft = this._classify(hands.Left, 'left');
        const rawRight = this._classify(hands.Right, 'right');

        let left = hands.Left ? this._pushAndStable(this.leftBuffer, rawLeft) : (this._pushAndStable(this.leftBuffer, 'none'), 'none');
        let right = hands.Right ? this._pushAndStable(this.rightBuffer, rawRight) : (this._pushAndStable(this.rightBuffer, 'none'), 'none');

        if (left === 'none' && hands.Left) {
            left = rawLeft !== 'neutral' ? rawLeft : 'neutral';
        }
        if (right === 'none' && hands.Right) {
            right = rawRight !== 'neutral' ? rawRight : 'neutral';
        }

        const events = [];
        const now = performance.now();
        if (now - this.lastEventTime >= EVENT_COOLDOWN_MS) {
            if (['fist', 'neutral', 'none'].includes(this.leftPrev) && left === 'open') {
                events.push('left_fist_open');
            }
            if (this.rightPrev !== 'pinch' && right === 'pinch') {
                events.push('right_pinch');
            }
            if (
                left === 'open'
                && right === 'open'
                && (this.leftPrev !== 'open' || this.rightPrev !== 'open')
            ) {
                events.push('two_hand_open');
            }
            if (events.length > 0) {
                this.lastEventTime = now;
            }
        }

        if (left !== 'none') this.leftPrev = left;
        if (right !== 'none') this.rightPrev = right;
        return { left, right, events };
    }
}

class BrowserStateMachine {
    constructor() {
        this.state = 0; // BUTTERFLY
        this.morphStart = null;
    }

    get isMidMorph() {
        return this.state === 1 || this.state === 3;
    }

    tick() {
        if (!this.isMidMorph || this.morphStart === null) return false;
        if (performance.now() - this.morphStart >= MORPH_DURATION_MS) {
            this.state = this.state === 1 ? 2 : 4;
            this.morphStart = null;
            return true;
        }
        return false;
    }

    handleEvent(event) {
        if (event === 'left_fist_open') {
            if (this.state === 0) {
                this.state = 1;
                this.morphStart = performance.now();
                return true;
            }
            if (this.state === 2) {
                this.state = 3;
                this.morphStart = performance.now();
                return true;
            }
        } else if (event === 'right_pinch') {
            if (this.state === 4) {
                this.state = 5;
                this.morphStart = null;
                return true;
            }
            if (this.state === 5) {
                this.state = 4;
                this.morphStart = null;
                return true;
            }
        } else if (event === 'two_hand_open') {
            if (!this.isMidMorph && this.state !== 0) {
                this.state = 0;
                this.morphStart = null;
                return true;
            }
        }
        return false;
    }

    setState(nextState) {
        this.state = Number(nextState);
        this.morphStart = this.isMidMorph ? performance.now() : null;
    }
}

async function resolveModelPath() {
    try {
        const res = await fetch(LOCAL_MODEL_PATH, { method: 'HEAD' });
        if (res.ok) return LOCAL_MODEL_PATH;
    } catch {
        // Fallback to remote model URL when local asset is not present
    }
    return FALLBACK_MODEL_URL;
}

export function createBrowserCameraTracker({ videoEl, overlayCanvas, onState, onHands, onStatus, onStreamReady }) {
    let landmarker = null;
    let landmarkerPromise = null;
    let stream = null;
    let rafId = 0;
    let running = false;
    let lastLeft = '';
    let lastRight = '';

    const detector = new BrowserGestureDetector();
    const fsm = new BrowserStateMachine();

    const mirrorCanvas = document.createElement('canvas');
    const mirrorCtx = mirrorCanvas.getContext('2d');

    async function createLandmarkerWithFallback(vision, modelAssetPath) {
        try {
            return await HandLandmarker.createFromOptions(vision, {
                baseOptions: { modelAssetPath, delegate: 'GPU' },
                runningMode: 'VIDEO',
                numHands: 2,
                minHandDetectionConfidence: 0.6,
                minHandPresenceConfidence: 0.6,
                minTrackingConfidence: 0.5,
            });
        } catch (gpuErr) {
            console.warn('MediaPipe GPU delegate unavailable, falling back to CPU:', gpuErr);
            return await HandLandmarker.createFromOptions(vision, {
                baseOptions: { modelAssetPath, delegate: 'CPU' },
                runningMode: 'VIDEO',
                numHands: 2,
                minHandDetectionConfidence: 0.6,
                minHandPresenceConfidence: 0.6,
                minTrackingConfidence: 0.5,
            });
        }
    }

    async function ensureLandmarker() {
        if (landmarker) return landmarker;
        if (!landmarkerPromise) {
            landmarkerPromise = (async () => {
                onStatus?.('Camera live · Loading hand tracker…');
                const vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
                const modelAssetPath = await resolveModelPath();
                const instance = await createLandmarkerWithFallback(vision, modelAssetPath);
                landmarker = instance;
                return instance;
            })().catch((err) => {
                landmarkerPromise = null;
                throw err;
            });
        }
        return landmarkerPromise;
    }

    function drawLandmarks(hands, leftPose, rightPose) {
        const ctx = overlayCanvas.getContext('2d');
        if (!ctx) return;
        const w = overlayCanvas.width;
        const h = overlayCanvas.height;
        ctx.clearRect(0, 0, w, h);

        for (const [label, landmarks] of Object.entries(hands)) {
            if (!landmarks) continue;
            const color = label === 'Left' ? '#00c2ff' : '#ff4d6d';
            const pose = label === 'Left' ? leftPose : rightPose;

            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            ctx.beginPath();
            for (const [a, b] of HAND_CONNECTIONS) {
                ctx.moveTo(landmarks[a].x * w, landmarks[a].y * h);
                ctx.lineTo(landmarks[b].x * w, landmarks[b].y * h);
            }
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            for (const lm of landmarks) {
                ctx.beginPath();
                ctx.arc(lm.x * w, lm.y * h, 3, 0, Math.PI * 2);
                ctx.fill();
            }

            const wx = landmarks[0].x * w;
            const wy = Math.max(18, landmarks[0].y * h - 12);
            ctx.font = '600 13px "JetBrains Mono", monospace';
            ctx.fillStyle = color;
            ctx.fillText(`${label.toUpperCase()} · ${pose.toUpperCase()}`, Math.min(w - 130, Math.max(8, wx - 24)), wy);
        }
    }

    function loop() {
        if (!running) return;
        if (landmarker && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
            const vw = videoEl.videoWidth;
            const vh = videoEl.videoHeight;
            if (mirrorCanvas.width !== vw || mirrorCanvas.height !== vh) {
                mirrorCanvas.width = vw;
                mirrorCanvas.height = vh;
                overlayCanvas.width = vw;
                overlayCanvas.height = vh;
            }

            // Mirror horizontally to match Python HandTracker (FLIP_FRAME = True)
            mirrorCtx.save();
            mirrorCtx.translate(vw, 0);
            mirrorCtx.scale(-1, 1);
            mirrorCtx.drawImage(videoEl, 0, 0, vw, vh);
            mirrorCtx.restore();

            const result = landmarker.detectForVideo(mirrorCanvas, performance.now());
            const hands = { Left: null, Right: null };
            if (result.landmarks && result.handedness) {
                for (let i = 0; i < result.landmarks.length; i += 1) {
                    const label = result.handedness[i]?.[0]?.categoryName;
                    if (label === 'Left' || label === 'Right') {
                        hands[label] = result.landmarks[i];
                    }
                }
            }

            const { left, right, events } = detector.update(hands);
            drawLandmarks(hands, left, right);

            if (left !== lastLeft || right !== lastRight) {
                lastLeft = left;
                lastRight = right;
                onHands?.(left, right);
            }

            let stateChanged = false;
            for (const event of events) {
                if (fsm.handleEvent(event)) stateChanged = true;
            }
            if (fsm.tick()) stateChanged = true;
            if (stateChanged) {
                onState?.(fsm.state);
            }
        }
        rafId = window.requestAnimationFrame(loop);
    }

    return {
        syncExternalState(state) {
            fsm.setState(state);
        },
        isRunning() {
            return running;
        },
        async start() {
            if (running) return { ok: true, mode: 'browser' };
            if (!window.isSecureContext) {
                return { ok: false, reason: 'InsecureContext' };
            }
            if (!navigator.mediaDevices?.getUserMedia) {
                return { ok: false, reason: 'Unsupported' };
            }
            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 540 } },
                    audio: false,
                });
                videoEl.srcObject = stream;
                await videoEl.play();

                running = true;
                onStreamReady?.();
                rafId = window.requestAnimationFrame(loop);

                ensureLandmarker()
                    .then(() => {
                        if (running) {
                            onStatus?.('Device camera active · Show your hands to morph models');
                        }
                    })
                    .catch((err) => {
                        console.error('HandLandmarker failed to load:', err);
                        if (running) {
                            onStatus?.(`Camera live · Hand tracker error (${err?.message || 'load failed'})`);
                        }
                    });

                return { ok: true, mode: 'browser' };
            } catch (err) {
                console.warn('getUserMedia failed:', err?.name, err?.message);
                if (stream) {
                    stream.getTracks().forEach((t) => t.stop());
                    stream = null;
                }
                return { ok: false, reason: err?.name || 'Error', error: err };
            }
        },
        stop() {
            running = false;
            if (rafId) {
                window.cancelAnimationFrame(rafId);
                rafId = 0;
            }
            if (stream) {
                stream.getTracks().forEach((t) => t.stop());
                stream = null;
            }
            videoEl.srcObject = null;
            const ctx = overlayCanvas.getContext('2d');
            if (ctx) ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        },
    };
}
