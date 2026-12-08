import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const websiteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 3000;

await import('./copy-mediapipe.mjs');

const ctx = await esbuild.context({
    absWorkingDir: websiteDir,
    entryPoints: ['src/visuals.js'],
    bundle: true,
    sourcemap: true,
    format: 'esm',
    target: 'es2020',
    outfile: 'assets/js/morphora-visuals.bundle.js',
    logLevel: 'info',
});

await ctx.watch();
const { port: actualPort } = await ctx.serve({ servedir: websiteDir, host: '0.0.0.0', port });
console.log(`Morphora dev server running at http://localhost:${actualPort}`);

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, async () => {
        await ctx.dispose();
        process.exit(0);
    });
}
