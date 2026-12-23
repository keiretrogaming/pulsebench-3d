import fs from 'node:fs';
import path from 'node:path';
import { rollup } from 'rollup';
import resolve from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';

const root = path.resolve(import.meta.dirname, '..');
const entry = path.join(root, 'src', 'app.js');
const cssPath = path.join(root, 'src', 'styles.css');
const tplPath = path.join(root, 'src', 'template.html');
const outDir = path.join(root, 'dist');
const outputs = [path.join(outDir, 'pulsebench_3d.html'), path.join(root, 'index.html')];

async function build() {
  console.log('Bundling Three.js + PulseBench 3D with Rollup + Terser...');
  const bundle = await rollup({
    input: entry,
    plugins: [
      resolve({ browser: true }),
      terser({
        compress: { passes: 2 },
        mangle: true,
        format: { comments: false },
      }),
    ],
  });

  const { output } = await bundle.generate({
    format: 'iife',
    name: 'PulseBench3D',
    sourcemap: false,
  });
  await bundle.close();

  const jsCode = output[0].code.replace(/<\/script/gi, '<\\/script');
  const cssCode = fs.readFileSync(cssPath, 'utf8');
  const template = fs.readFileSync(tplPath, 'utf8');

  // The MIT license requires this notice in every copy, and the minifier removes all comments.
  const license = fs.readFileSync(path.join(root, 'node_modules', 'three', 'LICENSE'), 'utf8').trim();
  const notice = `/*\nIncludes three.js ${JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'three', 'package.json'), 'utf8')).version}\n${license}\n*/\n`;

  // Link previews need absolute addresses, so they are added only when package.json names the published site.
  const { homepage } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const site = homepage ? new URL('./', homepage.replace(/\/*$/, '/')).href : '';
  const siteMeta = site
    ? `<link rel="canonical" href="${site}" />\n  <meta property="og:url" content="${site}" />\n  <meta property="og:image" content="${site}preview.jpg" />\n  <meta name="twitter:card" content="summary_large_image" />`
    : '';

  const finalHtml = template
    .replace('<!--__SITE_META__-->', () => siteMeta)
    .replace('/*__INLINE_CSS__*/', () => cssCode)
    .replace('/*__INLINE_JS__*/', () => notice + jsCode);

  fs.mkdirSync(outDir, { recursive: true });
  // Pass --dist-only to try a build without replacing the shipped index.html.
  const targets = process.argv.includes('--dist-only') ? outputs.slice(0, 1) : outputs;
  for (const file of targets) fs.writeFileSync(file, finalHtml, 'utf8');

  const kb = (Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1);
  console.log(`Built self-contained single-file HTML: ${targets.join(', ')} (${kb} KB)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
