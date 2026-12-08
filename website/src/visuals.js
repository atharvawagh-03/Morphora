import * as THREE from 'three';
import { createBrowserCameraTracker } from './gestureEngine.js';

const PARTICLE_COUNT = 10000;
const SAMPLE_SIDE = 480;
const MORPH_DURATION_MS = 2500;
const SHAPES = ['butterfly', 'dragon', 'lily'];

const STATE_INFO = new Map([
    [0, { form: 'butterfly', label: 'BUTTERFLY', morphing: false, cubeOpen: false }],
    [1, { form: 'dragon', label: 'MORPH → DRAGON', morphing: true, cubeOpen: false }],
    [2, { form: 'dragon', label: 'DRAGON', morphing: false, cubeOpen: false }],
    [3, { form: 'lily', label: 'MORPH → LILY', morphing: true, cubeOpen: false }],
    [4, { form: 'lily', label: 'LILY', morphing: false, cubeOpen: false }],
    [5, { form: 'lily', label: 'CUBE OPEN', morphing: false, cubeOpen: true }],
]);

const cardVertexShader = `
    attribute float aSize;
    attribute float aBrightness;
    attribute float aPhase;
    uniform float uTime;
    uniform float uPixelRatio;
    varying vec3 vColor;
    varying float vAlpha;

    void main() {
        vec3 animatedPosition = position;
        animatedPosition.z += sin(uTime * 0.9 + aPhase) * 0.015;
        vec4 viewPosition = modelViewMatrix * vec4(animatedPosition, 1.0);
        gl_Position = projectionMatrix * viewPosition;
        gl_PointSize = clamp(aSize * uPixelRatio * (3.1 / max(-viewPosition.z, 0.5)), 1.5, 14.0);
        vColor = color;
        vAlpha = 0.78 + aBrightness * 0.22 + sin(uTime * 1.4 + aPhase) * 0.08;
    }
`;

const stageVertexShader = `
    attribute vec3 aTargetPosition;
    attribute vec3 aTargetColor;
    attribute float aSize;
    attribute float aTargetSize;
    attribute float aBrightness;
    attribute float aTargetBrightness;
    attribute float aPhase;
    attribute vec3 aSeed;

    uniform float uTime;
    uniform float uPixelRatio;
    uniform float uMorphT;

    varying vec3 vColor;
    varying float vAlpha;

    void main() {
        float t = clamp(uMorphT, 0.0, 1.0);
        float ease = t * t * (3.0 - 2.0 * t);
        float arc = sin(3.14159265 * t);

        vec3 pos = mix(position, aTargetPosition, ease);

        // Swirling bloom during state morph transitions
        float swirlAngle = arc * (0.65 + aSeed.x * 0.45);
        float c = cos(swirlAngle);
        float s = sin(swirlAngle);
        pos.xz = mat2(c, -s, s, c) * pos.xz;
        pos += aSeed * (arc * 0.26);

        // Gentle idle breathing motion
        pos.z += sin(uTime * 0.85 + aPhase) * 0.016;
        pos.y += cos(uTime * 0.6 + aPhase * 0.7) * 0.005;

        vec4 viewPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * viewPosition;

        float pointSize = mix(aSize, aTargetSize, ease) * (1.0 + arc * 0.35);
        gl_PointSize = clamp(pointSize * uPixelRatio * (3.8 / max(-viewPosition.z, 0.6)), 1.6, 18.0);

        vColor = mix(color, aTargetColor, ease);
        float brightness = mix(aBrightness, aTargetBrightness, ease);
        vAlpha = 0.8 + brightness * 0.2 + sin(uTime * 1.3 + aPhase) * 0.07;
    }
`;

const fragmentShader = `
    varying vec3 vColor;
    varying float vAlpha;

    void main() {
        float dist = length(gl_PointCoord - vec2(0.5));
        if (dist > 0.5) {
            discard;
        }
        float core = 1.0 - smoothstep(0.06, 0.32, dist);
        float halo = exp(-dist * 7.0) * 0.48;
        float intensity = core * 1.15 + halo * 0.85;
        gl_FragColor = vec4(vColor * intensity, intensity * vAlpha);
        #include <colorspace_fragment>
    }
`;

function seededRandom(seed) {
    let value = seed >>> 0;
    return () => {
        value = (value * 1664525 + 1013904223) >>> 0;
        return value / 4294967296;
    };
}

function loadImage(imagePath) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Could not load artwork at ${imagePath}.`));
        image.src = imagePath;
    });
}

function lowerBound(cdf, target) {
    let low = 0;
    let high = cdf.length - 1;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (cdf[mid] < target) {
            low = mid + 1;
        } else {
            high = mid;
        }
    }
    return low;
}

function sampleArtwork(image, shapeIndex) {
    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_SIDE;
    canvas.height = SAMPLE_SIDE;

    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
        throw new Error('Could not create a canvas context for particle sampling.');
    }

    context.fillStyle = '#000000';
    context.fillRect(0, 0, SAMPLE_SIDE, SAMPLE_SIDE);

    const imageAspect = image.naturalWidth / image.naturalHeight;
    const sampleWidth = imageAspect >= 1 ? SAMPLE_SIDE : Math.round(SAMPLE_SIDE * imageAspect);
    const sampleHeight = imageAspect >= 1 ? Math.round(SAMPLE_SIDE / imageAspect) : SAMPLE_SIDE;
    const offsetX = Math.floor((SAMPLE_SIDE - sampleWidth) / 2);
    const offsetY = Math.floor((SAMPLE_SIDE - sampleHeight) / 2);

    context.drawImage(image, offsetX, offsetY, sampleWidth, sampleHeight);
    const { data } = context.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE);

    const brightnessMap = new Float32Array(SAMPLE_SIDE * SAMPLE_SIDE);
    for (let i = 0; i < SAMPLE_SIDE * SAMPLE_SIDE; i += 1) {
        const p = i * 4;
        brightnessMap[i] = Math.max(data[p], data[p + 1], data[p + 2]) / 255;
    }

    const candidates = [];
    const cumulativeWeights = [];
    let totalWeight = 0;

    for (let y = offsetY; y < offsetY + sampleHeight; y += 1) {
        for (let x = offsetX; x < offsetX + sampleWidth; x += 1) {
            const idx = y * SAMPLE_SIDE + x;
            const brightness = brightnessMap[idx];
            if (brightness < 0.15) {
                continue;
            }

            const leftB = x > offsetX ? brightnessMap[idx - 1] : brightness;
            const upB = y > offsetY ? brightnessMap[idx - SAMPLE_SIDE] : brightness;
            const edge = Math.min(1, (Math.abs(brightness - leftB) + Math.abs(brightness - upB)) * 1.8);
            const weight = Math.pow(brightness, 2.2) + edge * brightness * 0.95;

            totalWeight += weight;
            const p = idx * 4;
            candidates.push({
                x,
                y,
                red: data[p],
                green: data[p + 1],
                blue: data[p + 2],
                brightness,
            });
            cumulativeWeights.push(totalWeight);
        }
    }

    if (candidates.length === 0 || totalWeight <= 0) {
        throw new Error('The reference artwork contains no bright pixels to sample.');
    }

    const random = seededRandom(803 + shapeIndex * 7919);
    const points = new Array(PARTICLE_COUNT);
    for (let i = 0; i < PARTICLE_COUNT; i += 1) {
        const target = ((i + random()) / PARTICLE_COUNT) * totalWeight;
        const picked = candidates[lowerBound(cumulativeWeights, target)];
        points[i] = {
            x: picked.x + (random() - 0.5) * 0.85,
            y: picked.y + (random() - 0.5) * 0.85,
            red: picked.red,
            green: picked.green,
            blue: picked.blue,
            brightness: picked.brightness,
        };
    }

    // Deterministic Fisher-Yates shuffle so morphing flows across the full cloud
    for (let i = PARTICLE_COUNT - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        const temp = points[i];
        points[i] = points[j];
        points[j] = temp;
    }

    return points;
}

function shapeDepth(nx, ny, brightness, shapeIndex) {
    const bOffset = (brightness - 0.5) * 0.05;
    if (shapeIndex === 0) {
        // Butterfly: gentle forward wing dihedral
        return Math.abs(nx) * 0.14 - 0.05 + bOffset;
    }
    if (shapeIndex === 1) {
        // Dragon: sinuous S-curve depth
        return Math.sin(nx * 2.8 + ny * 1.4) * 0.11 + bOffset;
    }
    // Lily: cupped radial petals curving forward
    return Math.hypot(nx, ny) * 0.18 - 0.08 + bOffset;
}

function buildShapeCloud(image, shapeIndex) {
    const points = sampleArtwork(image, shapeIndex);
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const colors = new Float32Array(PARTICLE_COUNT * 3);
    const sizes = new Float32Array(PARTICLE_COUNT);
    const brightnesses = new Float32Array(PARTICLE_COUNT);
    const phases = new Float32Array(PARTICLE_COUNT);
    const seeds = new Float32Array(PARTICLE_COUNT * 3);

    const random = seededRandom(1709 + shapeIndex * 6151);
    const imageAspect = image.naturalWidth / image.naturalHeight;
    const fitScale = Math.min(1, 1 / imageAspect);
    const imageWidth = 1.76 * imageAspect * fitScale;
    const imageHeight = 1.76 * fitScale;
    const color = new THREE.Color();

    for (let index = 0; index < PARTICLE_COUNT; index += 1) {
        const point = points[index];
        const i3 = index * 3;

        const nx = (point.x / SAMPLE_SIDE - 0.5) * imageWidth;
        const ny = (0.5 - point.y / SAMPLE_SIDE) * imageHeight;
        const nz = shapeDepth(nx, ny, point.brightness, shapeIndex);

        positions[i3] = nx;
        positions[i3 + 1] = ny;
        positions[i3 + 2] = nz;

        // Slight luminance lift keeps dark crimson/pink edges luminous in WebGL
        const r = Math.min(1, Math.pow(point.red / 255, 0.88) * 1.08);
        const g = Math.min(1, Math.pow(point.green / 255, 0.88) * 1.08);
        const b = Math.min(1, Math.pow(point.blue / 255, 0.88) * 1.08);
        color.setRGB(r, g, b, THREE.SRGBColorSpace);

        colors[i3] = color.r;
        colors[i3 + 1] = color.g;
        colors[i3 + 2] = color.b;

        brightnesses[index] = point.brightness;
        sizes[index] = 1.65 + point.brightness * 2.15;
        phases[index] = random() * Math.PI * 2;

        const theta = random() * Math.PI * 2;
        const phi = Math.acos(2 * random() - 1);
        seeds[i3] = Math.sin(phi) * Math.cos(theta);
        seeds[i3 + 1] = Math.sin(phi) * Math.sin(theta);
        seeds[i3 + 2] = Math.cos(phi);
    }

    return { positions, colors, sizes, brightnesses, phases, seeds };
}

function createCardScene(canvas, cloud) {
    const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x03050a, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 3.2;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(cloud.positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(cloud.colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(cloud.sizes, 1));
    geometry.setAttribute('aBrightness', new THREE.BufferAttribute(cloud.brightnesses, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(cloud.phases, 1));

    const material = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uPixelRatio: { value: renderer.getPixelRatio() },
        },
        vertexShader: cardVertexShader,
        fragmentShader,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });

    const particles = new THREE.Points(geometry, material);
    particles.frustumCulled = false;
    scene.add(particles);

    const resize = () => {
        const width = Math.max(canvas.clientWidth, 1);
        const height = Math.max(canvas.clientHeight, 1);
        const aspect = width / height;
        renderer.setSize(width, height, false);
        camera.left = -aspect;
        camera.right = aspect;
        camera.top = 1;
        camera.bottom = -1;
        camera.updateProjectionMatrix();
        material.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();

    let targetRotX = 0;
    let targetRotY = 0;

    const onPointerMove = (event) => {
        const bounds = canvas.getBoundingClientRect();
        const horizontal = (event.clientX - bounds.left) / bounds.width - 0.5;
        const vertical = (event.clientY - bounds.top) / bounds.height - 0.5;
        targetRotY = horizontal * 0.35;
        targetRotX = -vertical * 0.25;
    };
    const onPointerLeave = () => {
        targetRotX = 0;
        targetRotY = 0;
    };

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);

    const clock = new THREE.Clock();
    let frame = 0;
    const render = () => {
        material.uniforms.uTime.value = clock.getElapsedTime();
        particles.rotation.x += (targetRotX - particles.rotation.x) * 0.1;
        particles.rotation.y += (targetRotY - particles.rotation.y) * 0.1;
        renderer.render(scene, camera);
        frame = window.requestAnimationFrame(render);
    };
    render();

    return () => {
        window.cancelAnimationFrame(frame);
        resizeObserver.disconnect();
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerleave', onPointerLeave);
        geometry.dispose();
        material.dispose();
        renderer.dispose();
    };
}

function createStageScene(canvas, clouds) {
    const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x03050a, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
    camera.position.set(0, 0, 3.0);

    const initial = clouds.butterfly;
    const posAttr = new THREE.BufferAttribute(new Float32Array(initial.positions), 3);
    const targetPosAttr = new THREE.BufferAttribute(new Float32Array(initial.positions), 3);
    const colorAttr = new THREE.BufferAttribute(new Float32Array(initial.colors), 3);
    const targetColorAttr = new THREE.BufferAttribute(new Float32Array(initial.colors), 3);
    const sizeAttr = new THREE.BufferAttribute(new Float32Array(initial.sizes), 1);
    const targetSizeAttr = new THREE.BufferAttribute(new Float32Array(initial.sizes), 1);
    const brightAttr = new THREE.BufferAttribute(new Float32Array(initial.brightnesses), 1);
    const targetBrightAttr = new THREE.BufferAttribute(new Float32Array(initial.brightnesses), 1);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', posAttr);
    geometry.setAttribute('aTargetPosition', targetPosAttr);
    geometry.setAttribute('color', colorAttr);
    geometry.setAttribute('aTargetColor', targetColorAttr);
    geometry.setAttribute('aSize', sizeAttr);
    geometry.setAttribute('aTargetSize', targetSizeAttr);
    geometry.setAttribute('aBrightness', brightAttr);
    geometry.setAttribute('aTargetBrightness', targetBrightAttr);
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(initial.phases, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(initial.seeds, 3));

    const material = new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uPixelRatio: { value: renderer.getPixelRatio() },
            uMorphT: { value: 1 },
        },
        vertexShader: stageVertexShader,
        fragmentShader,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });

    const particles = new THREE.Points(geometry, material);
    particles.frustumCulled = false;
    scene.add(particles);

    // 3D Wireframe Cube for Lily CUBE_OPEN state
    const cubeEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.78, 1.78, 1.78));
    const cubeMaterial = new THREE.LineBasicMaterial({
        color: 0xffd8ea,
        transparent: true,
        opacity: 0,
    });
    const cubeWireframe = new THREE.LineSegments(cubeEdges, cubeMaterial);
    cubeWireframe.scale.setScalar(0.8);
    cubeWireframe.visible = false;
    scene.add(cubeWireframe);

    const resize = () => {
        const width = Math.max(canvas.clientWidth, 1);
        const height = Math.max(canvas.clientHeight, 1);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        material.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    resize();

    // Pointer drag orbit
    let isDragging = false;
    let lastX = 0;
    let lastY = 0;
    let userYaw = 0;
    let userPitch = 0;

    canvas.addEventListener('pointerdown', (e) => {
        isDragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!isDragging) return;
        userYaw += (e.clientX - lastX) * 0.0065;
        userPitch = Math.max(-0.8, Math.min(0.8, userPitch + (e.clientY - lastY) * 0.0055));
        lastX = e.clientX;
        lastY = e.clientY;
    });
    const endDrag = () => { isDragging = false; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('dblclick', () => {
        userYaw = 0;
        userPitch = 0;
    });

    // Morph state tracking
    let currentForm = 'butterfly';
    let targetForm = 'butterfly';
    let morphStart = performance.now();
    let morphDuration = MORPH_DURATION_MS;
    let morphActive = false;
    let cubeOpen = false;
    let cubeFactor = 0;

    function copyIntoSource(cloud) {
        posAttr.array.set(cloud.positions);
        colorAttr.array.set(cloud.colors);
        sizeAttr.array.set(cloud.sizes);
        brightAttr.array.set(cloud.brightnesses);
        posAttr.needsUpdate = true;
        colorAttr.needsUpdate = true;
        sizeAttr.needsUpdate = true;
        brightAttr.needsUpdate = true;
    }

    function copyIntoTarget(cloud) {
        targetPosAttr.array.set(cloud.positions);
        targetColorAttr.array.set(cloud.colors);
        targetSizeAttr.array.set(cloud.sizes);
        targetBrightAttr.array.set(cloud.brightnesses);
        targetPosAttr.needsUpdate = true;
        targetColorAttr.needsUpdate = true;
        targetSizeAttr.needsUpdate = true;
        targetBrightAttr.needsUpdate = true;
    }

    function snapshotCurrentIntoSource() {
        const t = Math.min(1, Math.max(0, material.uniforms.uMorphT.value));
        const ease = t * t * (3 - 2 * t);
        const lerpArray = (src, dst) => {
            for (let i = 0; i < src.length; i += 1) {
                src[i] = src[i] + (dst[i] - src[i]) * ease;
            }
        };
        lerpArray(posAttr.array, targetPosAttr.array);
        lerpArray(colorAttr.array, targetColorAttr.array);
        lerpArray(sizeAttr.array, targetSizeAttr.array);
        lerpArray(brightAttr.array, targetBrightAttr.array);
        posAttr.needsUpdate = true;
        colorAttr.needsUpdate = true;
        sizeAttr.needsUpdate = true;
        brightAttr.needsUpdate = true;
    }

    function morphTo(nextForm, durationMs = MORPH_DURATION_MS) {
        if (!clouds[nextForm]) return;
        if (nextForm === targetForm && (morphActive || material.uniforms.uMorphT.value >= 1)) {
            return;
        }
        if (morphActive) {
            snapshotCurrentIntoSource();
        } else {
            copyIntoSource(clouds[currentForm]);
        }
        copyIntoTarget(clouds[nextForm]);
        targetForm = nextForm;
        morphStart = performance.now();
        morphDuration = Math.max(200, durationMs);
        morphActive = true;
        material.uniforms.uMorphT.value = 0;
    }

    function setCubeOpen(open) {
        cubeOpen = Boolean(open);
    }

    const clock = new THREE.Clock();
    let frame = 0;
    const render = () => {
        const elapsed = clock.getElapsedTime();
        material.uniforms.uTime.value = elapsed;

        if (morphActive) {
            const progress = Math.min(1, (performance.now() - morphStart) / morphDuration);
            material.uniforms.uMorphT.value = progress;
            if (progress >= 1) {
                morphActive = false;
                currentForm = targetForm;
                copyIntoSource(clouds[currentForm]);
            }
        }

        const swayY = isDragging ? 0 : Math.sin(elapsed * 0.42) * 0.14;
        const swayX = isDragging ? 0 : Math.cos(elapsed * 0.35) * 0.04;
        particles.rotation.y += ((userYaw + swayY) - particles.rotation.y) * 0.08;
        particles.rotation.x += ((userPitch + swayX) - particles.rotation.x) * 0.08;

        // Animate 3D wireframe cube
        const targetCube = cubeOpen ? 1 : 0;
        cubeFactor += (targetCube - cubeFactor) * 0.08;
        if (cubeFactor > 0.01) {
            cubeWireframe.visible = true;
            cubeMaterial.opacity = cubeFactor * 0.78;
            cubeWireframe.scale.setScalar(0.82 + cubeFactor * 0.24);
            cubeWireframe.rotation.y = particles.rotation.y + elapsed * 0.22;
            cubeWireframe.rotation.x = particles.rotation.x + 0.24 + Math.sin(elapsed * 0.5) * 0.06;
        } else {
            cubeWireframe.visible = false;
        }

        renderer.render(scene, camera);
        frame = window.requestAnimationFrame(render);
    };
    render();

    return {
        morphTo,
        setCubeOpen,
        getCurrentForm: () => targetForm,
        dispose: () => {
            window.cancelAnimationFrame(frame);
            resizeObserver.disconnect();
            geometry.dispose();
            material.dispose();
            cubeEdges.dispose();
            cubeMaterial.dispose();
            renderer.dispose();
        },
    };
}

const GUIDE_PROMPTS = new Map([
    [0, '<strong>Next Gesture:</strong> Make a <strong>LEFT FIST → OPEN</strong> your palm to morph into the <strong>Red Dragon</strong>.'],
    [1, '<strong>Morphing:</strong> Transforming Butterfly → <strong>Red Dragon</strong>… hold steady.'],
    [2, '<strong>Next Gesture:</strong> Make a <strong>LEFT FIST → OPEN</strong> your palm again to morph into the <strong>Dark Pink Lily</strong>.'],
    [3, '<strong>Morphing:</strong> Transforming Dragon → <strong>Dark Pink Lily</strong>… hold steady.'],
    [4, '<strong>Next Gesture:</strong> <strong>PINCH</strong> Thumb + Index on your <strong>RIGHT hand</strong> to open the 3D Cube (or open <strong>BOTH palms</strong> to reset).'],
    [5, '<strong>Cube Open:</strong> <strong>RIGHT PINCH</strong> to close cube · Open <strong>BOTH palms</strong> to reset to <strong>Blue Butterfly</strong>.'],
]);

function updateGuide(stateNum) {
    const promptEl = document.getElementById('gesture-next-prompt');
    if (promptEl) {
        promptEl.innerHTML = GUIDE_PROMPTS.get(stateNum) || GUIDE_PROMPTS.get(0);
    }

    const stepOrder = ['butterfly', 'dragon', 'lily', 'cube'];
    let activeStep = 'butterfly';
    if (stateNum === 1 || stateNum === 2) activeStep = 'dragon';
    else if (stateNum === 3 || stateNum === 4) activeStep = 'lily';
    else if (stateNum === 5) activeStep = 'cube';

    const activeIdx = stepOrder.indexOf(activeStep);
    document.querySelectorAll('[data-guide-step]').forEach((el) => {
        const idx = stepOrder.indexOf(el.dataset.guideStep);
        el.classList.toggle('is-current', idx === activeIdx);
        el.classList.toggle('is-done', idx >= 0 && idx < activeIdx);
    });
}

function updateHandsHUD(left, right) {
    const leftPill = document.getElementById('hand-left-pill');
    const rightPill = document.getElementById('hand-right-pill');
    if (leftPill) {
        leftPill.textContent = `L: ${left}`;
        leftPill.classList.toggle('is-active', left !== 'none');
    }
    if (rightPill) {
        rightPill.textContent = `R: ${right}`;
        rightPill.classList.toggle('is-active', right !== 'none');
    }
}

function updateUI(form, stateLabel, cubeOpen) {
    document.querySelectorAll('.form-card').forEach((card) => {
        const active = card.dataset.form === form;
        card.classList.toggle('is-active', active);
        card.classList.toggle('cube-open', active && cubeOpen);
        card.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll('[data-stage-form]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.stageForm === form);
    });

    const cubeBtn = document.getElementById('stage-cube-btn');
    if (cubeBtn) {
        cubeBtn.classList.toggle('is-active', cubeOpen);
    }

    const statePill = document.getElementById('stage-state-pill');
    if (statePill) {
        statePill.textContent = `STATE: ${stateLabel}`;
    }
}

function initGestureStudio(getStage, statusEl) {
    const connBadge = document.getElementById('stage-conn-badge');
    const connText = document.getElementById('stage-conn-text');
    const camBtn = document.getElementById('stage-camera-btn');
    const camStatus = document.getElementById('camera-status-text');
    const placeholder = document.getElementById('camera-placeholder');
    const videoEl = document.getElementById('gesture-video');
    const overlayCanvas = document.getElementById('gesture-overlay-canvas');
    const pythonImg = document.getElementById('python-video-stream');

    let pythonConnected = false;
    let cameraMode = 'idle'; // idle | browser | python
    let pendingState = 0;

    const applyState = (stateNum, source = 'gesture') => {
        pendingState = Number(stateNum);
        const info = STATE_INFO.get(pendingState);
        if (!info) return;
        const stage = getStage();
        if (stage) {
            stage.morphTo(info.form, info.morphing ? MORPH_DURATION_MS : 900);
            stage.setCubeOpen(info.cubeOpen);
        }
        updateUI(info.form, info.label, info.cubeOpen);
        updateGuide(pendingState);
        if (statusEl) {
            statusEl.textContent = source === 'browser'
                ? `Browser gesture state: ${info.label}`
                : `Live gesture state: ${info.label}`;
        }
    };

    const showBrowserVideo = () => {
        cameraMode = 'browser';
        if (pythonImg) pythonImg.hidden = true;
        if (videoEl) videoEl.hidden = false;
        if (overlayCanvas) overlayCanvas.hidden = false;
        if (placeholder) placeholder.hidden = true;
        if (camBtn) camBtn.textContent = 'Stop Camera';
        setConnectionBadge(true, 'Device Camera Live');
    };

    const browserTracker = createBrowserCameraTracker({
        videoEl,
        overlayCanvas,
        onStreamReady: showBrowserVideo,
        onState: (stateNum) => applyState(stateNum, 'browser'),
        onHands: (left, right) => updateHandsHUD(left, right),
        onStatus: (msg) => {
            if (camStatus) camStatus.textContent = msg;
        },
    });

    function setConnectionBadge(connected, label) {
        if (connBadge) connBadge.classList.toggle('is-connected', connected);
        if (connText) connText.textContent = label;
    }

    function stopCamera() {
        browserTracker.stop();
        if (pythonImg) {
            pythonImg.src = '';
            pythonImg.hidden = true;
        }
        if (videoEl) videoEl.hidden = false;
        if (overlayCanvas) overlayCanvas.hidden = false;
        if (placeholder) placeholder.hidden = false;
        cameraMode = 'idle';
        if (camBtn) camBtn.textContent = 'Start Camera';
        if (camStatus) camStatus.textContent = 'Camera stopped';
        setConnectionBadge(pythonConnected, pythonConnected ? 'Python Tracker Live' : 'Preview Mode');
    }

    async function startCamera() {
        if (cameraMode !== 'idle') return;
        if (camStatus) camStatus.textContent = 'Opening device camera…';

        const result = await browserTracker.start();
        if (result.ok) {
            showBrowserVideo();
            return;
        }

        // On Windows, Python OpenCV may hold exclusive access to the webcam:
        // mirror Python's live annotated feed over /video when connected.
        if (pythonConnected && pythonImg) {
            cameraMode = 'python';
            if (videoEl) videoEl.hidden = true;
            if (overlayCanvas) overlayCanvas.hidden = true;
            if (placeholder) placeholder.hidden = true;
            pythonImg.src = `http://127.0.0.1:8765/video?t=${Date.now()}`;
            pythonImg.hidden = false;
            if (camBtn) camBtn.textContent = 'Stop Camera';
            if (camStatus) camStatus.textContent = 'Python tracker camera active (:8765)';
            setConnectionBadge(true, 'Python Camera Live');
            return;
        }

        if (camStatus) {
            const messages = {
                InsecureContext: 'Open via http://localhost:8080 or HTTPS to allow camera access',
                NotAllowedError: 'Camera permission denied — allow camera access in browser settings',
                NotFoundError: 'No camera device found on this machine',
                NotReadableError: 'Camera is in use by another app — close it and retry',
            };
            camStatus.textContent = messages[result.reason] || `Camera unavailable (${result.reason})`;
        }
    }

    if (camBtn) {
        camBtn.addEventListener('click', () => {
            if (cameraMode === 'idle') {
                startCamera();
            } else {
                stopCamera();
            }
        });
    }

    const heroLaunchBtn = document.getElementById('launch-live-gesture-btn');
    if (heroLaunchBtn) {
        heroLaunchBtn.addEventListener('click', () => {
            startCamera();
        });
    }

    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        const events = new EventSource('http://127.0.0.1:8765/events');
        events.onopen = () => {
            pythonConnected = true;
            if (cameraMode === 'idle') {
                setConnectionBadge(true, 'Python Tracker Live');
                if (statusEl) {
                    statusEl.textContent = 'Gesture tracker connected · Use hand gestures or click Start Camera';
                }
            }
        };

        events.onmessage = (message) => {
            const event = JSON.parse(message.data);
            if (event.type === 'state') {
                const stateNum = Number(event.value);
                if (cameraMode !== 'browser') {
                    applyState(stateNum, 'python');
                }
                browserTracker.syncExternalState(stateNum);
            } else if (event.type === 'hands' && cameraMode !== 'browser') {
                updateHandsHUD(event.left, event.right);
            }
        };

        events.onerror = () => {
            pythonConnected = false;
            if (cameraMode === 'python') {
                stopCamera();
            } else if (cameraMode === 'idle') {
                setConnectionBadge(false, 'Preview Mode');
                if (statusEl) {
                    statusEl.textContent = 'Click "Live 3D Gesture Stage" or "Start Camera" to use device hand gestures';
                }
            }
        };
    }

    return {
        applyPendingState: () => {
            if (pendingState !== 0) {
                applyState(pendingState, cameraMode === 'browser' ? 'browser' : 'gesture');
            }
        },
        syncManualForm: (form, cubeOpen) => {
            const stateMap = { butterfly: 0, dragon: 2, lily: cubeOpen ? 5 : 4 };
            const stateNum = stateMap[form] ?? 0;
            pendingState = stateNum;
            browserTracker.syncExternalState(stateNum);
            updateGuide(stateNum);
        },
    };
}

async function init() {
    const cards = [...document.querySelectorAll('.form-card')];
    const statusEl = document.getElementById('forms-status');
    let stage = null;

    // Attach camera & button handlers immediately so clicking Live 3D Gesture Stage
    // opens the device camera without waiting for 3D texture sampling.
    updateUI('butterfly', 'BUTTERFLY', false);
    updateGuide(0);
    const studio = initGestureStudio(() => stage, statusEl);

    const clouds = {};
    await Promise.all(cards.map(async (card) => {
        const shape = card.dataset.form;
        const shapeIndex = SHAPES.indexOf(shape);
        const canvas = card.querySelector('.form-particle-canvas');
        if (shapeIndex < 0 || !canvas) {
            throw new Error(`Invalid particle card configuration for ${shape}`);
        }
        const image = await loadImage(canvas.dataset.image);
        const cloud = buildShapeCloud(image, shapeIndex);
        clouds[shape] = cloud;
        createCardScene(canvas, cloud);
    }));

    const stageCanvas = document.getElementById('live-stage-canvas');
    stage = createStageScene(stageCanvas, clouds);
    studio.applyPendingState();

    const selectForm = (form, cubeOpen = false) => {
        stage.morphTo(form, 1100);
        stage.setCubeOpen(cubeOpen);
        const label = cubeOpen ? 'CUBE OPEN' : form.toUpperCase();
        updateUI(form, label, cubeOpen);
        studio.syncManualForm(form, cubeOpen);
        if (statusEl) {
            statusEl.textContent = `Previewing ${label}`;
        }
    };

    cards.forEach((card) => {
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        const select = () => {
            selectForm(card.dataset.form, false);
            document.getElementById('live-stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        };
        card.addEventListener('click', select);
        card.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select();
            }
        });
    });

    document.querySelectorAll('[data-stage-form]').forEach((btn) => {
        btn.addEventListener('click', () => {
            selectForm(btn.dataset.stageForm, false);
        });
    });

    const cubeBtn = document.getElementById('stage-cube-btn');
    if (cubeBtn) {
        cubeBtn.addEventListener('click', () => {
            const nextCube = !cubeBtn.classList.contains('is-active');
            selectForm('lily', nextCube);
        });
    }

    const fsBtn = document.getElementById('stage-fullscreen-btn');
    const stageEl = document.getElementById('live-stage');
    if (fsBtn && stageEl) {
        fsBtn.addEventListener('click', async () => {
            try {
                if (document.fullscreenElement) {
                    await document.exitFullscreen();
                } else {
                    await stageEl.requestFullscreen();
                }
            } catch (err) {
                console.warn('Fullscreen unavailable:', err);
            }
        });
        document.addEventListener('fullscreenchange', () => {
            fsBtn.textContent = document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen';
        });
    }
}

init().catch((error) => {
    console.error('Could not initialize the Three.js particle models:', error);
    const statusEl = document.getElementById('forms-status');
    if (statusEl) {
        statusEl.textContent = 'Particle renderer failed to start. Check WebGL support and reload the page.';
    }
});
