// Headless Chrome (CDP) check for the WeChat / QQ in-app browser guard.
//
// Usage: node preview/check-browser-guard.mjs
//   BASE=http://127.0.0.1:8123/  OUT=preview/shots  CHROME="C:\...\chrome.exe"
//
// Asserts:
//  - WeChat mobile UA: the guard covers the page, the copy / continue buttons work
//  - QQ mobile UA: the guard shows, with the QQ wording
//  - Desktop UA: the guard stays hidden and the map still boots (splash hidden, Leaflet mounted)
//  - ?browser-guard=on forces the guard on desktop (used for previews)
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const BASE = (process.env.BASE || 'http://127.0.0.1:8123/').replace(/\/?$/, '/');
const OUT = path.resolve(process.env.OUT || path.join(here, 'shots'));
const PORT = Number(process.env.CDP_PORT || 9344);
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const WECHAT_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
  'Mobile/15E148 MicroMessenger/8.0.44(0x18002c2c) NetType/WIFI Language/zh_CN';
const QQ_UA = 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; PGT-AN20 Build/TP1A.220905.001) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Version/4.0 Chrome/111.0.5563.116 MQQBrowser/6.2 TBS/046428 Safari/537.36 ' +
  'V1_AND_SQ_8.9.68_2108_YYB_D QQ/8.9.68.12275 NetType/WIFI WebP/0.4.0 Pixel/1260';
const WIN_WECHAT_UA = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/81.0.4044.138 Safari/537.36 NetType/WIFI MicroMessenger/7.0.20.1781(0x6700143B) WindowsWechat(0x63090a13)';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/131.0.0.0 Safari/537.36';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const problems = [];
const log = (...parts) => console.log(...parts);

function check(label, condition, detail) {
  if (condition) {
    log('  ok   ' + label + (detail ? ` (${detail})` : ''));
  } else {
    problems.push(label + (detail ? ` (${detail})` : ''));
    console.error('  FAIL ' + label + (detail ? ` (${detail})` : ''));
  }
}

await fsp.mkdir(OUT, {recursive: true});

const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-guard-cdp-'));
let chrome = null;
let chromeLog = '';

const chromeFlags = [
  '--headless=new',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-extensions',
  '--disable-background-networking',
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--user-data-dir=' + profile,
  '--window-size=1440,900',
  '--hide-scrollbars',
  '--mute-audio',
  '--no-first-run',
  '--disable-features=Translate,MediaRouter',
  'about:blank',
];

async function launchChrome(port) {
  chrome = spawn(CHROME, ['--remote-debugging-port=' + port, ...chromeFlags], {stdio: ['ignore', 'pipe', 'pipe']});
  chrome.stderr.on('data', data => chromeLog += data.toString());
  chrome.stdout.on('data', data => chromeLog += data.toString());
  for (let i = 0; i < 400; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const target = targets.find(item => item.type === 'page');
      if (target) return target;
    } catch {}
    await sleep(150);
  }
  return null;
}

let page = null;
for (const port of [PORT, PORT + 1, PORT + 2]) {
  page = await launchChrome(port);
  if (page) break;
  try { chrome.kill(); } catch {}
  chromeLog = '';
}
if (!page) throw new Error('Chrome debugger did not start\n' + chromeLog.slice(-3000));

class CDP {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.socket.onopen = resolve;
      this.socket.onerror = reject;
    });
    this.socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(message.error.message + ' ' + JSON.stringify(message.error.data || '')));
        else entry.resolve(message.result);
        return;
      }
      for (const listener of this.listeners.get(message.method) || []) listener(message.params);
    };
  }

  send(method, params = {}) {
    return this.ready.then(() => new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, {resolve, reject});
      this.socket.send(JSON.stringify({id, method, params}));
    }));
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
    return () => this.listeners.set(method, (this.listeners.get(method) || []).filter(item => item !== listener));
  }

  close() {
    try { this.socket.close(); } catch {}
  }
}

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.ready;

cdp.on('Runtime.exceptionThrown', params => {
  const details = params.exceptionDetails;
  const text = (details.exception && details.exception.description) || details.text;
  if (/favicon|Failed to load resource|tile/i.test(text)) return;
  problems.push('uncaught exception: ' + text);
  console.error('EXCEPTION: ' + text);
});

await cdp.send('Page.enable');
await cdp.send('Runtime.enable');

const evaluate = async expression => {
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error('evaluate failed: ' + (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
  }
  return result.result.value;
};

async function waitUntil(label, expression, timeout = 30000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await evaluate(expression);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${label} (last: ${JSON.stringify(last)})`);
}

async function screenshot(name) {
  const result = await cdp.send('Page.captureScreenshot', {format: 'png'});
  const file = path.join(OUT, name + '.png');
  await fsp.writeFile(file, Buffer.from(result.data, 'base64'));
  log('  shot ' + file);
  return file;
}

async function navigate(url) {
  const loaded = new Promise(resolve => {
    const off = cdp.on('Page.loadEventFired', () => { off(); resolve(); });
  });
  await cdp.send('Page.navigate', {url});
  await Promise.race([loaded, sleep(15000)]);
  await sleep(300);
}

const device = (width, height, mobile) => cdp.send('Emulation.setDeviceMetricsOverride', {
  width, height, deviceScaleFactor: 2, mobile, screenWidth: width, screenHeight: height,
});

const guardState = `(() => {
  const guard = document.getElementById('la-browser-guard');
  const app = document.getElementById('app');
  const splash = document.getElementById('splash');
  if (!guard) return {present: false};
  const style = getComputedStyle(guard);
  return {
    present: true,
    visible: style.display !== 'none',
    appVisibility: app ? getComputedStyle(app).visibility : null,
    splashDisplay: splash ? getComputedStyle(splash).display : null,
    title: (document.getElementById('la-bg-title') || {}).textContent,
    app: (document.getElementById('la-bg-app') || {}).textContent,
    action: (document.getElementById('la-bg-action') || {}).textContent,
    url: (document.getElementById('la-bg-url') || {}).textContent,
    copyLabel: (document.getElementById('la-bg-copy') || {}).textContent,
    continueLabel: (document.getElementById('la-bg-continue') || {}).textContent,
    status: (document.getElementById('la-bg-status') || {}).textContent,
    overlayZ: style.zIndex,
  };
})()`;

// ---------------------------------------------------------------- WeChat
log('\n[1] WeChat mobile UA');
await device(390, 844, true);
await cdp.send('Emulation.setUserAgentOverride', {userAgent: WECHAT_UA, platform: 'iPhone'});
await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5});
await navigate(BASE);
const wechat = await waitUntil('wechat guard', `return (${guardState}).visible ? (${guardState}) : null;`);
check('guard is visible', wechat.visible === true);
check('guard covers the map', wechat.appVisibility === 'hidden', 'app visibility=' + wechat.appVisibility);
check('splash is hidden', wechat.splashDisplay === 'none', 'splash display=' + wechat.splashDisplay);
check('title is Chinese', wechat.title === '请在浏览器中打开', wechat.title);
check('mentions 微信', wechat.app === '微信', wechat.app);
check('says 在浏览器中打开', wechat.action.indexOf('在浏览器中打开') >= 0, wechat.action);
check('shows current url', wechat.url === BASE.slice(0, -1) || decodeURI(wechat.url).startsWith(decodeURI(BASE)), wechat.url);
check('has copy button', wechat.copyLabel === '复制链接', wechat.copyLabel);
check('has continue button', wechat.continueLabel === '仍然继续访问', wechat.continueLabel);
check('guard is on top', Number(wechat.overlayZ) > 1000, wechat.overlayZ);
await screenshot('browser-guard-wechat');

log('\n[2] copy button');
await evaluate(`document.getElementById('la-bg-copy').click(); return true;`);
const status = await waitUntil('copy status', `return (document.getElementById('la-bg-status').textContent || '').trim() || null;`);
check('copy gives feedback', status.length > 0, status);
await screenshot('browser-guard-wechat-copied');

log('\n[3] continue button');
await evaluate(`document.getElementById('la-bg-continue').click(); return true;`);
await sleep(400);
const dismissed = await evaluate(`return {
  visible: getComputedStyle(document.getElementById('la-browser-guard')).display !== 'none',
  appVisibility: getComputedStyle(document.getElementById('app')).visibility,
  remembered: sessionStorage.getItem('laBrowserGuardDismissed'),
};`);
check('guard closes', dismissed.visible === false);
check('map becomes visible again', dismissed.appVisibility === 'visible', dismissed.appVisibility);
check('remembered for the session', dismissed.remembered === '1', dismissed.remembered);

// ---------------------------------------------------------------- QQ
log('\n[4] QQ mobile UA');
await cdp.send('Emulation.setUserAgentOverride', {userAgent: QQ_UA, platform: 'Linux armv8l'});
await evaluate(`sessionStorage.clear(); return true;`);
await navigate(BASE);
const qq = await waitUntil('qq guard', `return (${guardState}).visible ? (${guardState}) : null;`);
check('guard is visible', qq.visible === true);
check('mentions QQ', qq.app === 'QQ', qq.app);
check('uses QQ wording', qq.action.indexOf('在浏览器打开') >= 0, qq.action);
await screenshot('browser-guard-qq');

// ---------------------------------------------------------------- desktop WeChat
log('\n[4b] Windows WeChat client UA');
await cdp.send('Emulation.setUserAgentOverride', {userAgent: WIN_WECHAT_UA, platform: 'Win32'});
await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: false});
await device(1280, 800, false);
await evaluate(`sessionStorage.clear(); return true;`);
await navigate(BASE);
const winWechat = await waitUntil('windows wechat guard', `return (${guardState}).visible ? (${guardState}) : null;`);
check('guard shows in desktop WeChat too', winWechat.visible === true);
check('mentions 微信', winWechat.app === '微信', winWechat.app);
await screenshot('browser-guard-windows-wechat');

// ---------------------------------------------------------------- desktop
log('\n[5] desktop Chrome UA');
await cdp.send('Emulation.setUserAgentOverride', {userAgent: DESKTOP_UA, platform: 'Win32'});
await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: false});
await device(1440, 900, false);
await evaluate(`sessionStorage.clear(); return true;`);
await navigate(BASE);
const desktop = await waitUntil('desktop map', `return getComputedStyle(document.getElementById('splash')).display === 'none' ? ({
  guardVisible: getComputedStyle(document.getElementById('la-browser-guard')).display !== 'none',
  leaflet: !!document.querySelector('.leaflet-container'),
  markers: document.querySelectorAll('.leaflet-marker-icon').length,
  sidebarButtons: document.querySelectorAll('.sidebar__buttons button').length,
}) : null;`, 45000);
check('guard stays hidden', desktop.guardVisible === false);
check('leaflet map mounted', desktop.leaflet === true);
check('markers rendered', desktop.markers > 0, 'markers=' + desktop.markers);
check('sidebar rendered', desktop.sidebarButtons > 0, 'buttons=' + desktop.sidebarButtons);
await screenshot('browser-guard-desktop');

log('\n[6] forced preview on desktop (?browser-guard=on)');
await navigate(BASE + '?browser-guard=on');
const forced = await waitUntil('forced guard', `return (${guardState}).visible ? (${guardState}) : null;`);
check('guard can be forced on desktop', forced.visible === true);
check('falls back to 微信 / QQ wording', forced.app === '微信 / QQ', forced.app);
await screenshot('browser-guard-desktop-forced');

log('\n[7] debug mode (?browser-guard=debug)');
await navigate(BASE + '?browser-guard=debug');
const debug = await waitUntil('debug guard', `return (${guardState}).visible ? (${guardState}) : null;`);
check('debug mode shows the guard', debug.visible === true);
check('debug mode prints the UA', (debug.url || '').indexOf('UA:') >= 0, (debug.url || '').slice(0, 70));
check('debug mode keeps the map hidden', debug.appVisibility === 'hidden', debug.appVisibility);
await screenshot('browser-guard-debug');

cdp.close();
try { chrome.kill(); } catch {}
try { await fsp.rm(profile, {recursive: true, force: true}); } catch {}

log('\n' + (problems.length ? `FAILED (${problems.length})\n - ` + problems.join('\n - ') : 'ALL CHECKS PASSED'));
process.exit(problems.length ? 1 : 0);
