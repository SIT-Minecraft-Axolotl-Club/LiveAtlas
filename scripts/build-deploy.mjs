// Assemble the deployable map.sitmc.club site.
//
// 1. takes a built LiveAtlas dist (vite output)
// 2. copies the pixel-campus real-scene app to <out>/campus/ (web files only)
// 3. rebuilds index.html from the live map.sitmc.club template, pointing at the
//    freshly hashed bundle files and injecting the realScene config
//
// Usage:
//   node scripts/build-deploy.mjs [--dist=dist] [--campus=pixel-campus]
//        [--template=deploy-live-index.html] [--out=deploy/site] [--no-real-scene]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = /^--([^=]+)=(.*)$/.exec(arg);
  if (match) return [match[1], match[2]];
  return [arg.replace(/^--/, ''), true];
}));

const dist = path.resolve(repo, args.dist || 'dist');
const campus = path.resolve(repo, args.campus || 'pixel-campus');
const template = path.resolve(repo, args.template || 'deploy/index.template.html');
const out = path.resolve(repo, args.out || 'deploy/site');
const realScene = !args['no-real-scene'];
const campusExcludes = new Set(['offline.js', 'tools', 'NOTES.md', '.git', 'node_modules', 'ui-shots']);

const fail = message => {
  console.error('build-deploy: ' + message);
  process.exit(1);
};

if (!fs.existsSync(path.join(dist, 'index.html'))) fail(`missing ${path.join(dist, 'index.html')}, run vite build first`);
if (!fs.existsSync(path.join(campus, 'index.html'))) fail(`missing campus app at ${campus}`);
if (!fs.existsSync(template)) fail(`missing index.html template at ${template}`);

const builtIndex = await fsp.readFile(path.join(dist, 'index.html'), 'utf8');
const extract = (html, pattern) => {
  const match = pattern.exec(html);
  return match ? match[1] : null;
};
const built = {
  script: extract(builtIndex, /<script[^>]*type="module"[^>]*src="([^"]+)"/),
  vendor: extract(builtIndex, /<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/),
  css: extract(builtIndex, /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/),
};
if (!built.script || !built.css) fail('could not find bundle assets in built index.html');

let html = await fsp.readFile(template, 'utf8');
const old = {
  script: extract(html, /<script[^>]*type="module"[^>]*src="([^"]+)"/),
  vendor: extract(html, /<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"/),
  css: extract(html, /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/),
};

if (!old.script || !old.css) fail('could not find bundle assets in template index.html');

// Rewrite the three known bundle references. Keep the template's own attributes.
html = html.replace(/(<script[^>]*type="module"[^>]*src=")[^"]+(")/, `$1${built.script}$2`);
html = html.replace(/(<link[^>]*rel="modulepreload"[^>]*href=")[^"]+(")/, `$1${built.vendor || built.script}$2`);
html = html.replace(/(<link[^>]*rel="stylesheet"[^>]*href=")[^"]+(")/, `$1${built.css}$2`);

// Keep the splash version string in sync with the build.
const pkg = JSON.parse(await fsp.readFile(path.join(repo, 'package.json'), 'utf8'));
html = html.replace(/(#splash:after\s*\{[^}]*?content:\s*')[^']+('\s*;)/s, `$1${pkg.version}$2`);

if (realScene) {
  const marker = '            // Config version. Do not modify.';
  if (!html.includes(marker)) fail('could not find the config version marker in the index.html template');
  const config = [
    '            // 校园实景（像素上应）视图：与「平面视图 / 立体视图」并列的第三种地图视图',
    '            realScene: {',
    '                enabled: true,',
    "                url: './campus/',",
    "                label: '实景漫游',",
    "                controlLabel: '实景漫游',",
    "                markerLabel: '进入实景',",
    "                returnLabel: '返回地图',",
    '                newTab: false',
    '            },',
    '',
    marker,
  ].join('\n');
  html = html.replace(marker, config);
}

await fsp.rm(out, {recursive: true, force: true});
await fsp.mkdir(out, {recursive: true});

// Copy the built frontend (hashed assets + favicons).
await fsp.cp(dist, out, {
  recursive: true,
  filter: source => !source.endsWith('.map') && !source.includes(`${path.sep}dist${path.sep}campus`),
});
await fsp.writeFile(path.join(out, 'index.html'), html);

// Copy the pixel campus app next to the map so it is served from the same origin.
const copyCampus = async (from, to) => {
  await fsp.mkdir(to, {recursive: true});
  for (const entry of await fsp.readdir(from, {withFileTypes: true})) {
    if (campusExcludes.has(entry.name)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await copyCampus(source, target);
    } else if (entry.isFile()) {
      await fsp.copyFile(source, target);
    }
  }
};
await copyCampus(campus, path.join(out, 'campus'));

const walk = async dir => {
  let bytes = 0, files = 0;
  for (const entry of await fsp.readdir(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await walk(full);
      bytes += nested.bytes;
      files += nested.files;
    } else {
      bytes += (await fsp.stat(full)).size;
      files++;
    }
  }
  return {bytes, files};
};
const total = await walk(out);
console.log(`build-deploy: wrote ${out}`);
console.log(`  frontend bundle: ${built.script} ${built.vendor || ''} ${built.css}`);
console.log(`  campus app:      ${path.join(out, 'campus')}`);
console.log(`  realScene:       ${realScene ? 'enabled' : 'disabled'}`);
console.log(`  size:            ${(total.bytes / 1024 / 1024).toFixed(1)} MB in ${total.files} files`);
