/* Shadowstep build: inline three.js and the game code into one self-contained index.html.
   Run with:  npm install --no-save three@0.149.0 && node build.js
   The published file has no external requests except the Poki SDK. */
const fs = require('fs');
const path = require('path');

const root = __dirname;
const tpl = fs.readFileSync(path.join(root, 'src/index.tpl.html'), 'utf8');
const game = fs.readFileSync(path.join(root, 'src/game.js'), 'utf8');

const candidates = [
  path.join(root, 'node_modules/three/build/three.min.js'),
  path.join(root, 'vendor/three.min.js'),
];
const threePath = candidates.find((p) => fs.existsSync(p));
if (!threePath) {
  console.error('three.min.js not found. Run: npm install --no-save three@0.149.0');
  process.exit(1);
}
const three = fs.readFileSync(threePath, 'utf8');

if (three.includes('</script')) {
  console.error('three.min.js contains a closing script tag; refusing to inline');
  process.exit(1);
}

const out = tpl.replace('/*__THREE__*/', three).replace('/*__JS__*/', game);
fs.writeFileSync(path.join(root, 'index.html'), out);
console.log('wrote index.html', out.length, 'bytes (three.js from ' + path.basename(path.dirname(path.dirname(threePath))) + ')');
