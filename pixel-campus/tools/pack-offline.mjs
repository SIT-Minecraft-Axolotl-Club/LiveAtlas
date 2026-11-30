// 重新生成 offline.js：把项目内除 offline.js / *.map / tools/ 以外的文件
// 打包成 base64 单文件，供 file:// 模式下的模块解析器使用。
// 用法：node tools/pack-offline.mjs
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUTPUT = 'offline.js';

// MIME 表与项目约定一致；未知扩展名回退到 application/octet-stream。
const MIME = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.woff': 'font/woff',
  '.gz': 'application/gzip',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// 末尾解析器必须与旧版 offline.js 逐字节一致：把 import './x.js' 改写成 blob URL。
const RESOLVER = `const urls=new Map(), decoder=new TextDecoder();
globalThis.pixelSitFile=function resolve(name) {
  if(urls.has(name))return urls.get(name);
  const entry=files[name];
  if(!entry)throw Error('游戏文件缺失 '+name);
  const raw=atob(entry[1]), bytes=new Uint8Array(raw.length);
  for(let i=0;i<bytes.length;i++)bytes[i]=raw.charCodeAt(i);
  let content=bytes;
  if(name.endsWith('.js')&&name!=='block-worker.js'){
    const folder=name.slice(0,name.lastIndexOf('/')+1);
    content=decoder.decode(bytes).replace(/(\\bfrom\\s*['"])\\.\\/([^'"]+\\.js)(['"])/g,
      (_,open,path,close)=>open+resolve(folder+path)+close);
  }
  const url=URL.createObjectURL(new Blob([content],{type:entry[0]}));
  urls.set(name,url);
  delete files[name];
  return url;
};`;

function skip(rel) {
  if (rel === OUTPUT) return true;
  if (rel === 'tools' || rel.startsWith('tools/')) return true;
  return rel.endsWith('.map');
}

// 与旧包一致：按名称排序后逐项深度优先遍历，目录与文件混排。
function collect(dir = ROOT, out = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (!skip(rel)) collect(abs, out);
    } else if (entry.isFile() && !skip(rel)) {
      out.push(rel);
    }
  }
  return out;
}

function mimeOf(rel) {
  return MIME[path.extname(rel).toLowerCase()] || 'application/octet-stream';
}

const files = collect();
if (!files.includes('app.js') || !files.includes('tour.js')) {
  throw new Error('打包清单异常：缺少 app.js 或 tour.js');
}
const chunks = ['(()=>{const files={\n'];
for (const rel of files) {
  const base64 = fs.readFileSync(path.join(ROOT, rel)).toString('base64');
  chunks.push(`"${rel}":["${mimeOf(rel)}", "${base64}"],\n`);
}
chunks.push('};\n\n', RESOLVER, '\n})();\n');
const output = chunks.join('');
fs.writeFileSync(path.join(ROOT, OUTPUT), output);
console.log(`已生成 ${OUTPUT}：${files.length} 个文件，${(output.length / 1048576).toFixed(1)} MB`);
