import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const websiteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(websiteDir, '..');

const wasmSrc = path.join(websiteDir, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = path.join(websiteDir, 'assets', 'mediapipe', 'wasm');

if (fs.existsSync(wasmSrc)) {
    fs.mkdirSync(wasmDest, { recursive: true });
    for (const file of fs.readdirSync(wasmSrc)) {
        fs.copyFileSync(path.join(wasmSrc, file), path.join(wasmDest, file));
    }
    console.log(`Copied MediaPipe WASM runtime -> ${wasmDest}`);
}

const modelSrc = path.join(repoRoot, 'python', 'models', 'hand_landmarker.task');
const modelDest = path.join(websiteDir, 'assets', 'mediapipe', 'hand_landmarker.task');

if (fs.existsSync(modelSrc)) {
    fs.mkdirSync(path.dirname(modelDest), { recursive: true });
    fs.copyFileSync(modelSrc, modelDest);
    console.log(`Copied hand_landmarker.task -> ${modelDest}`);
}
