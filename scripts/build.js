import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const watch = process.argv.includes('--watch');

/** After each bundle: write index.html with the hashed names, then a service worker that knows them. */
const finish = {
  name: 'finish',
  setup(b) {
    b.onEnd(async (result) => {
      if (result.errors.length) return;
      const outputs = Object.keys(result.metafile.outputs).filter((f) => /\.(js|css)$/.test(f)).map((f) => '/' + path.relative(dist, path.resolve(root, f)));
      const html = fs.readFileSync(path.join(root, 'client/index.html'), 'utf8')
        .replace('%CSS%', outputs.find((f) => f.endsWith('.css'))).replace('%JS%', outputs.find((f) => f.endsWith('.js')));
      fs.cpSync(path.join(root, 'public'), dist, { recursive: true });
      fs.writeFileSync(path.join(dist, 'index.html'), html);
      const shell = ['/', ...outputs, '/icon.svg', '/manifest.webmanifest'];
      const version = crypto.createHash('sha256').update(html).digest('hex').slice(0, 10);
      await esbuild.build({
        entryPoints: [path.join(root, 'client/sw.js')], outfile: path.join(dist, 'sw.js'), minify: true, target: 'es2019',
        define: { SHELL: JSON.stringify(shell), VERSION: JSON.stringify(version) },
      });
      for (const f of outputs) console.log(f, `${(gzipSync(fs.readFileSync(path.join(dist, f))).length / 1024).toFixed(1)} KB gzipped`);
    });
  },
};

fs.rmSync(dist, { recursive: true, force: true });
const ctx = await esbuild.context({
  absWorkingDir: root, entryPoints: ['client/main.jsx'], bundle: true, minify: !watch, metafile: true, outdir: 'dist/assets', entryNames: 'app-[hash]',
  target: ['es2019', 'chrome70', 'firefox68', 'safari14.1'], jsx: 'automatic', jsxImportSource: 'preact', plugins: [finish],
});
await ctx.rebuild();
if (watch) await ctx.watch();
else await ctx.dispose();
