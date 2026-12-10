/* Shadowstep build: inline three.js + the game into one index.html, and unpack the models.
   Run with:  npm install --no-save three@0.137.0 && node build.js
   The published page makes no external requests except the Poki SDK. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = __dirname;
const tpl = fs.readFileSync(path.join(root, 'src/index.tpl.html'), 'utf8');
const game = fs.readFileSync(path.join(root, 'src/game.js'), 'utf8');

function vendor(file) {
  const local = path.join(root, 'vendor', file);
  if (fs.existsSync(local)) return fs.readFileSync(local, 'utf8');
  const nm = path.join(root, 'node_modules/three', file);
  if (fs.existsSync(nm)) return fs.readFileSync(nm, 'utf8');
  console.error('missing three.js file: ' + file + ' (run: npm install --no-save three@0.137.0)');
  process.exit(1);
}

const three = [
  vendor('build/three.min.js'),
  vendor('examples/js/loaders/GLTFLoader.js'),
  vendor('examples/js/utils/SkeletonUtils.js'),
].join('\n');

if (three.includes('</script')) {
  console.error('three.js bundle contains a closing script tag; refusing to inline');
  process.exit(1);
}

/* models are stored as gzipped base64 so the repo stays text-only; unpack them here */
const modelsDir = path.join(root, 'models');
fs.mkdirSync(modelsDir, { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'assets'))) {
  if (!f.endsWith('.gz.b64')) continue;
  const out = f.replace('.gz.b64', '');
  const gz = Buffer.from(fs.readFileSync(path.join(root, 'assets', f), 'utf8').trim(), 'base64');
  fs.writeFileSync(path.join(modelsDir, out), zlib.gunzipSync(gz));
  console.log('unpacked models/' + out);
}

const out = tpl.replace('/*__THREE__*/', three).replace('/*__JS__*/', game);
fs.writeFileSync(path.join(root, 'index.html'), out);
console.log('wrote index.html', out.length, 'bytes');
