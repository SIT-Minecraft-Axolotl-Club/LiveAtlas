// Headless Chrome (CDP) end-to-end check for the map + real-scene integration.
//
// Usage: node preview/check.mjs
//   BASE=http://127.0.0.1:8123/  OUT=preview/shots  CHROME="C:\...\chrome.exe"
//
// Asserts:
//  - LiveAtlas map boots (splash hidden, markers rendered)
//  - real-scene control button exists and opens the overlay iframe
//  - a marker popup exposes the "enter real scene" button
//  - the pixel campus app inside the iframe deep-links to the marker location,
//    starts the walking tour, and contains no elytra/race wording
//  - direct /campus/?x=&z= deep link works
//  - no console errors / uncaught exceptions in either frame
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
const PORT = Number(process.env.CDP_PORT || 9333);
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const problems = [];
const log = (...parts) => console.log(...parts);
const fail = message => {
  problems.push(message);
  console.error('FAIL: ' + message);
};

await fsp.mkdir(OUT, {recursive: true});

const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'dsh-cdp-'));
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
      if (target) return {target, port};
    } catch {}
    await sleep(150);
  }
  return null;
}

let page = null;
for (const port of [PORT, PORT + 1, PORT + 2]) {
  page = await launchChrome(port);
  if (page) {
    page = page.target;
    break;
  }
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
    this.contexts = new Map();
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
      if (message.method === 'Runtime.executionContextCreated') {
        const context = message.params.context;
        if (context.auxData && context.auxData.frameId) this.contexts.set(context.auxData.frameId, context.id);
      }
      if (message.method === 'Runtime.executionContextsCleared') this.contexts.clear();
      for (const listener of this.listeners.get(message.method) || []) listener(message.params);
    };
  }

  send(method, params = {}, sessionId) {
    return this.ready.then(() => new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, {resolve, reject});
      this.socket.send(JSON.stringify(sessionId ? {id, method, params, sessionId} : {id, method, params}));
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

cdp.on('Runtime.consoleAPICalled', params => {
  if (params.type !== 'error' && params.type !== 'assert') return;
  const text = params.args.map(arg => arg.value !== undefined ? String(arg.value) : (arg.description || arg.type)).join(' ');
  if (/favicon|Failed to load resource/.test(text)) return;
  problems.push('console error: ' + text);
  console.error('CONSOLE ERROR: ' + text);
});
cdp.on('Runtime.exceptionThrown', params => {
  const details = params.exceptionDetails;
  const text = (details.exception && details.exception.description) || details.text;
  problems.push('uncaught exception: ' + text);
  console.error('EXCEPTION: ' + text);
});
cdp.on('Log.entryAdded', params => {
  const entry = params.entry;
  if (entry.level !== 'error') return;
  if (/favicon|Failed to load resource/.test(entry.text)) return;
  problems.push('log error: ' + entry.text);
  console.error('LOG ERROR: ' + entry.text);
});

await cdp.send('Page.enable');
await cdp.send('Runtime.enable');
await cdp.send('Log.enable');
await cdp.send('Page.setLifecycleEventsEnabled', {enabled: true});

const evaluate = async (expression, contextId) => {
  const result = await cdp.send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
    ...(contextId ? {contextId} : {}),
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
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label} (last: ${JSON.stringify(last)})`);
}

async function screenshot(name) {
  const result = await cdp.send('Page.captureScreenshot', {format: 'png'});
  const file = path.join(OUT, name + '.png');
  await fsp.writeFile(file, Buffer.from(result.data, 'base64'));
  log('screenshot: ' + file);
  return file;
}

async function navigate(url) {
  const loaded = new Promise(resolve => {
    const off = cdp.on('Page.loadEventFired', () => { off(); resolve(); });
  });
  await cdp.send('Page.navigate', {url});
  await Promise.race([loaded, sleep(15000)]);
}


// ---------- helper expressions ----------
const sideButtonFind = `
  const buttons = [...document.querySelectorAll('.sidebar__buttons button')];
  const matches = (b) => /实景|real scene|realscene/i.test((b.title || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.className);
  return buttons.find(matches) || null;
`;
const realSceneFrame = `.real-scene-view iframe, iframe[src*="/campus/"]`;
const campusStateExpr = `(() => {
  const frame = document.querySelector('${realSceneFrame}');
  if (!frame || !frame.contentDocument) return null;
  const doc = frame.contentDocument;
  const game = doc.getElementById('game');
  if (!game || game.hidden) return null;
  const loader = doc.getElementById('loader');
  if (loader && !loader.hidden) return null;
  const bodyText = (doc.body.innerText || '').replace(/\\s+/g, ' ');
  const numbers = ((doc.getElementById('coordinates') || {}).textContent || '').match(/-?\\d+(?:\\.\\d+)?/g);
  const mode = (doc.getElementById('modeLabel') || {}).textContent || '';
  return {
    src: frame.src,
    mode,
    hint: (doc.getElementById('hintBar') || {}).textContent || '',
    place: (doc.getElementById('miniPlace') || {}).textContent || '',
    xyz: numbers ? numbers.map(Number) : [],
    walking: /步行/.test(mode),
    elytraMentions: (bodyText.match(/鞘翅|竞速|烟花|赛道|螈环/g) || []).length,
    backToMap: !!doc.getElementById('backToAtlas') && !doc.getElementById('backToAtlas').hidden,
    title: doc.title,
  };
})()`;

const pressF = `(() => {
  const d = document.querySelector('${realSceneFrame}').contentDocument;
  const send = (type, code) => d.dispatchEvent(new KeyboardEvent(type, {code, key: code === 'Space' ? ' ' : code, bubbles: true, cancelable: true}));
  send('keydown', 'KeyF'); send('keyup', 'KeyF'); return true;
})()`;

async function enterRealScene() {
  const clicked = await evaluate(`
    const button = (() => { ${sideButtonFind} })();
    if (!button) return null;
    button.click();
    return button.title || button.getAttribute('aria-label') || 'button';
  `);
  if (!clicked) fail('real-scene sidebar button not found');
  await waitUntil('real scene iframe', `return !!document.querySelector('${realSceneFrame}')`, 20000);
  return waitUntil('campus boots in real scene view', `return ${campusStateExpr};`, 180000);
}

async function returnToMap() {
  const clicked = await evaluate(`
    const button = document.querySelector('.real-scene-return') ||
      [...document.querySelectorAll('button')].find(b => /返回地图|back to map/i.test((b.textContent || '') + ' ' + (b.title || '')));
    if (!button) return false;
    button.click();
    return true;
  `);
  if (!clicked) fail('LiveAtlas "返回地图" button not found while real scene active');
  await waitUntil('back to leaflet map', `return !document.querySelector('${realSceneFrame}')`, 15000);
}

// ---------- 1. LiveAtlas map ----------
log('\n[1] map boots');
await navigate(BASE);
await waitUntil('splash hidden', `return !!document.querySelector('#splash') && (document.querySelector('#splash').hidden || getComputedStyle(document.querySelector('#splash')).opacity === '0')`, 90000);
await waitUntil('markers rendered', `return document.querySelectorAll('.leaflet-marker-icon').length > 0`, 90000);
const mapInfo = await evaluate(`
  const buttons = [...document.querySelectorAll('.sidebar__buttons button')].map(b => ({title: b.title, label: b.getAttribute('aria-label') || '', class: b.className}));
  const realsceneIndex = buttons.findIndex(b => /realscene|实景/i.test(b.class + ' ' + b.title));
  const mapsIndex = buttons.findIndex(b => /button--maps/.test(b.class));
  return {
    markers: document.querySelectorAll('.leaflet-marker-icon').length,
    sidebarButtons: buttons,
    sidebarButtonCount: buttons.length,
    hasSidebarRealScene: (() => { ${sideButtonFind} })() !== null,
    realsceneIndex,
    mapsIndex,
    hasControl: !!document.querySelector('[class*="realscene"], button[title*="实景"]'),
    hasLeaflet: !!document.querySelector('.leaflet-container'),
  };
`);
log('  ' + JSON.stringify(mapInfo));
if (!mapInfo.hasSidebarRealScene) fail('sidebar real-scene button not found (should be next to the maps button)');
if (!(mapInfo.realsceneIndex >= 0 && mapInfo.mapsIndex >= 0 && mapInfo.realsceneIndex === mapInfo.mapsIndex - 1)) {
  fail(`real-scene sidebar button should be immediately left of the maps button (realscene=${mapInfo.realsceneIndex}, maps=${mapInfo.mapsIndex})`);
}
if (!mapInfo.hasLeaflet) fail('leaflet map did not render');
await screenshot('01-map');

// ---------- 2. sidebar button enters real scene view (not an overlay) ----------
log('\n[2] sidebar button -> in-view real scene');
const entered = await enterRealScene();
log('  ' + JSON.stringify(entered));
if (!entered.walking) fail('real scene did not start in walking mode: ' + entered.mode);
if (entered.elytraMentions) fail('real scene still mentions elytra/race wording');
if (!/\?x=-?\d+/.test(entered.src)) fail('real scene iframe URL is missing deep-link coordinates (lobby would be shown): ' + entered.src);
const embeddedUi = await evaluate(`
  const frame = document.querySelector('${realSceneFrame}');
  const doc = frame.contentDocument;
  const lobby = doc.getElementById('lobby');
  const modeLabel = doc.getElementById('modeLabel');
  const hintBar = doc.getElementById('hintBar');
  const hidden = el => !el || el.hidden || getComputedStyle(el).display === 'none' || getComputedStyle(el).visibility === 'hidden' || !el.getClientRects().length;
  const visibleHotbarButtons = [...doc.querySelectorAll('.hotbar button')].filter(b => b.getClientRects().length > 0);
  const hotbarActions = visibleHotbarButtons.map(b => b.dataset.action || '');
  return {
    lobbyVisible: !!lobby && !lobby.hidden && getComputedStyle(lobby).display !== 'none' && lobby.getClientRects().length > 0,
    backToAtlasVisible: !hidden(doc.getElementById('backToAtlas')),
    modeLabelVisible: !hidden(modeLabel),
    hintBarVisible: !hidden(hintBar),
    hotbarActions,
    hotbarButtons: hotbarActions.length,
    actionDuplicates: hotbarActions.filter((action, index) => action && hotbarActions.indexOf(action) !== index),
    pauseVisible: !hidden(doc.querySelector('[data-action="pause"]')),
  };
`);
log('  embedded ui: ' + JSON.stringify(embeddedUi));
if (embeddedUi.lobbyVisible) fail('campus lobby is visible inside the real scene view');
if (embeddedUi.backToAtlasVisible) fail('campus shows its own back-to-map button next to the LiveAtlas one');
if (embeddedUi.pauseVisible) fail('embedded real scene still exposes a pause control');
if (embeddedUi.modeLabelVisible) fail('embedded real scene still shows the walking/flying mode label');
if (embeddedUi.hintBarVisible) fail('embedded real scene still shows the controls hint banner');
if (embeddedUi.hotbarButtons < 4) fail('embedded real scene hotbar lost its functions (only ' + embeddedUi.hotbarButtons + ' buttons)');
if (embeddedUi.actionDuplicates.length) fail('embedded real scene has duplicated control buttons: ' + JSON.stringify(embeddedUi.actionDuplicates));
const viewChrome = await evaluate(`
  const leaflet = document.querySelector('.map .leaflet-container');
  const controls = document.querySelector('.leaflet-control-container');
  return {
    leafletVisible: !!leaflet && getComputedStyle(leaflet).display !== 'none' && getComputedStyle(leaflet).visibility !== 'hidden',
    leafletControlsVisible: !!controls && getComputedStyle(controls).display !== 'none',
    hasOverlayHeader: !!document.querySelector('.real-scene__header'),
    hasView: !!document.querySelector('.real-scene-view'),
    hasReturnButton: [...document.querySelectorAll('button')].some(b => /返回地图|back to map/i.test((b.textContent || '') + ' ' + (b.title || ''))),
    mapClass: document.querySelector('.map') ? document.querySelector('.map').className : '',
    sidebarVisible: (() => {
      const sidebar = document.querySelector('.sidebar');
      if (!sidebar) return false;
      const style = getComputedStyle(sidebar);
      return style.display !== 'none' && style.visibility !== 'hidden' && sidebar.getClientRects().length > 0;
    })(),
    bodyClassName: document.body.className,
    sidebarDisplay: document.querySelector('.sidebar') ? getComputedStyle(document.querySelector('.sidebar')).display : null,
    frameUrl: (document.querySelector('${realSceneFrame}') || {}).src || '',
  };
`);
log('  ' + JSON.stringify(viewChrome));
if (!viewChrome.hasOverlayHeader) {
  // expected: no legacy overlay header
} else {
  fail('the old fullscreen overlay header is still used');
}
if (viewChrome.sidebarVisible) fail('LiveAtlas sidebar should be hidden while the real scene view is active');
if (!/\?x=-?\d+.*z=-?\d+/.test(viewChrome.frameUrl) && !/fly=1/.test(viewChrome.frameUrl)) fail('real scene iframe URL is missing deep-link coordinates: ' + viewChrome.frameUrl);
await sleep(1500);
await screenshot('02-real-scene-view');
// The host return button, minimap and coordinates should share the same left margin in the embedded view.
const alignment = await evaluate(`return (() => {
  const frame = document.querySelector('${realSceneFrame}');
  const doc = frame.contentDocument;
  const frameLeft = frame.getBoundingClientRect().left;
  const rect = el => el ? el.getBoundingClientRect() : null;
  const host = rect(document.querySelector('.real-scene-return'));
  const mini = rect(doc.querySelector('.mini'));
  const status = rect(doc.querySelector('.statusbar'));
  return {
    hostLeft: host ? Math.round(host.left) : null,
    miniLeft: mini ? Math.round(frameLeft + mini.left) : null,
    statusLeft: status ? Math.round(frameLeft + status.left) : null,
  };
})()`);
log('  left alignment: ' + JSON.stringify(alignment));
if (alignment.hostLeft === null || alignment.miniLeft === null) {
  fail('could not measure the embedded left alignment');
} else {
  if (Math.abs(alignment.hostLeft - alignment.miniLeft) > 2) fail(`return button left (${alignment.hostLeft}) is not aligned with the minimap left (${alignment.miniLeft})`);
  if (alignment.statusLeft !== null && Math.abs(alignment.statusLeft - alignment.miniLeft) > 2) fail(`coordinates left (${alignment.statusLeft}) is not aligned with the minimap left (${alignment.miniLeft})`);
}

// ---------- 3. return to map button ----------
log('\n[3] LiveAtlas return-to-map button');
await returnToMap();
await waitUntil('leaflet map markers again', `return document.querySelectorAll('.leaflet-marker-icon').length > 0`, 20000);
await screenshot('03-back-to-map');

// ---------- 4. marker popup entry ----------
log('\n[4] marker popup -> real scene at marker location');
await evaluate(`
  const icons = [...document.querySelectorAll('.leaflet-marker-icon')];
  const icon = icons.find(el => el.offsetParent !== null) || icons[0];
  if (icon) icon.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, view: window}));
  return !!icon;
`);
await waitUntil('marker popup with entry button', `return !!document.querySelector('.real-scene-button')`, 20000);
const popupCoords = await evaluate(`
  const button = document.querySelector('.real-scene-button');
  return {label: (button.textContent || '').trim(), popupText: (document.querySelector('.leaflet-popup-content') || {}).textContent?.slice(0, 80) || ''};
`);
log('  ' + JSON.stringify(popupCoords));
await screenshot('04-marker-popup');
await evaluate(`document.querySelector('.real-scene-button').click(); return true;`);
await waitUntil('real scene iframe after marker click', `return !!document.querySelector('${realSceneFrame}')`, 20000);
const markerScene = await waitUntil('campus boots at marker', `return ${campusStateExpr};`, 180000);
log('  ' + JSON.stringify(markerScene));
if (!markerScene.walking) fail('marker entry did not start walking mode');
if (!/[?&]x=-?\d+/.test(markerScene.src) || !/[?&]z=-?\d+/.test(markerScene.src)) fail('marker entry iframe URL has no x/z: ' + markerScene.src);
await sleep(1200);
await screenshot('05-real-scene-at-marker');

// ---------- 5. free flight in the embedded view ----------
log('\n[5] free flight via double tap');
// A quick double tap on the ascend/jump touch control should toggle flight on.
const doubleTap = `(async () => {
  const button = document.querySelector('#touchkeys button[data-key="Space"]');
  if (!button) return 'no button';
  const before = (document.getElementById('modeLabel') || {}).textContent || '';
  const tap = () => button.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true}));
  tap();
  tap();
  button.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true}));
  document.dispatchEvent(new KeyboardEvent('keyup', {code: 'Space', key: ' ', bubbles: true, cancelable: true}));
  await new Promise(resolve => setTimeout(resolve, 250));
  return {
    before,
    after: (document.getElementById('modeLabel') || {}).textContent || '',
    state: window.pixelCampus ? window.pixelCampus.state : null,
    hits: window.__tapHits || 0,
    log: window.__tapLog || null,
  };
})()`;
// Run the tap sequence inside the iframe realm, exactly like a real touch input would.
const tapped = await evaluate(`
  const frame = document.querySelector('${realSceneFrame}');
  return await frame.contentWindow.eval(${JSON.stringify(doubleTap)});
`);
log('  double tap: ' + JSON.stringify(tapped));
const flying = await waitUntil('flight mode via double tap', `
  const state = ${campusStateExpr};
  return state && /自由飞行/.test(state.mode) ? state : null;
`, 10000);
log('  ' + JSON.stringify(flying));
const startY = flying.xyz[1];
await evaluate(`(() => {
  const d = document.querySelector('${realSceneFrame}').contentDocument;
  d.dispatchEvent(new KeyboardEvent('keydown', {code: 'Space', key: ' ', bubbles: true, cancelable: true}));
  return true;
})()`);
const climbed = await waitUntil('spectator flight ascends', `
  const state = ${campusStateExpr};
  return state && state.xyz[1] > ${startY} + 1 ? state : null;
`, 8000).catch(() => null);
await evaluate(`(() => {
  const d = document.querySelector('${realSceneFrame}').contentDocument;
  d.dispatchEvent(new KeyboardEvent('keyup', {code: 'Space', key: ' ', bubbles: true}));
  return true;
})()`);
if (!climbed) fail(`spectator flight did not ascend (start Y ${startY})`);
else log('  after ascend: ' + JSON.stringify(climbed));
await screenshot('06-spectator-flight');
// Descend into the ground: landing must automatically switch back to walking.
await evaluate(`(() => {
  const d = document.querySelector('${realSceneFrame}').contentDocument;
  d.dispatchEvent(new KeyboardEvent('keydown', {code: 'ShiftLeft', key: 'Shift', bubbles: true, cancelable: true}));
  return true;
})()`);
const autoLanded = await waitUntil('auto switch to walking after landing', `
  const state = ${campusStateExpr};
  return state && /步行/.test(state.mode) ? state : null;
`, 25000).catch(() => null);
await evaluate(`(() => {
  const d = document.querySelector('${realSceneFrame}').contentDocument;
  d.dispatchEvent(new KeyboardEvent('keyup', {code: 'ShiftLeft', key: 'Shift', bubbles: true}));
  return true;
})()`);
if (!autoLanded) fail('flying into the ground did not automatically switch back to walking mode');
else log('  auto landed: ' + JSON.stringify(autoLanded));

// ---------- 6. LiveAtlas sidebar is hidden in the real scene view ----------
log('\n[6] sidebar hidden in real scene view');
const sidebarHidden = await evaluate(`
  const sidebar = document.querySelector('.sidebar');
  if (!sidebar) return null;
  const style = getComputedStyle(sidebar);
  return {
    hidden: style.display === 'none' || style.visibility === 'hidden' || !sidebar.getClientRects().length,
    display: style.display,
  };
`);
log('  ' + JSON.stringify(sidebarHidden));
if (!sidebarHidden || !sidebarHidden.hidden) fail('LiveAtlas sidebar buttons should be hidden in the real scene view');
await screenshot('07-real-scene-no-sidebar');

// ---------- 7. campus postMessage close ----------
log('\n[7] campus postMessage close');
await evaluate(`(() => {
  const frame = document.querySelector('${realSceneFrame}');
  // Run inside the iframe realm so event.source is the viewer window (as a real viewer close message would be)
  frame.contentWindow.eval("window.parent.postMessage({type:'pixel-campus:close'}, '*')");
  return true;
})()`);
await waitUntil('real scene closed via postMessage', `return !document.querySelector('${realSceneFrame}')`, 15000)
  .catch(() => fail('postMessage close protocol did not leave the real scene view'));

// ---------- 8. direct campus deep links ----------
log('\n[8] direct campus deep links');
await navigate(BASE + 'campus/?place=library');
const direct = await waitUntil('campus place deep link', `
  const game = document.getElementById('game');
  const loader = document.getElementById('loader');
  if (!game || game.hidden) return null;
  if (loader && !loader.hidden) return null;
  const bodyText = (document.body.innerText || '').replace(/\\s+/g, ' ');
  const mode = (document.getElementById('modeLabel') || {}).textContent || '';
  return {
    mode,
    walking: /步行/.test(mode),
    elytraMentions: (bodyText.match(/鞘翅|竞速|烟花|赛道|螈环/g) || []).length,
  };
`, 120000);
log('  ' + JSON.stringify(direct));
if (!direct.walking) fail('?place=library did not start walking mode');
if (direct.elytraMentions) fail('campus standalone still mentions elytra/race wording');
await screenshot('08-campus-standalone');
await navigate(BASE + 'campus/?place=library&fly=1');
const flyDirect = await waitUntil('campus fly deep link', `
  const game = document.getElementById('game');
  const loader = document.getElementById('loader');
  if (!game || game.hidden) return null;
  if (loader && !loader.hidden) return null;
  const mode = (document.getElementById('modeLabel') || {}).textContent || '';
  return /旁观飞行|自由飞行/.test(mode) ? {mode} : null;
`, 120000);
log('  ' + JSON.stringify(flyDirect));

// ---------- 10. mobile map + real scene view ----------
const mobileViewport = {width: 390, height: 844, deviceScaleFactor: 3, mobile: true, screenWidth: 390, screenHeight: 844};
const setMobile = () => Promise.all([
  cdp.send('Emulation.setDeviceMetricsOverride', mobileViewport),
  cdp.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 5}),
]);

log('\n[10] mobile map + real-scene view');
await setMobile();
await navigate(BASE);
await waitUntil('mobile map markers', `return document.querySelectorAll('.leaflet-marker-icon').length > 0`, 90000);
const mobileMapInfo = await evaluate(`
  const button = (() => { ${sideButtonFind} })();
  return {
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    hasSidebarButton: !!button,
    sidebarButtonTitle: button ? (button.title || button.getAttribute('aria-label') || '') : '',
  };
`);
log('  ' + JSON.stringify(mobileMapInfo));
if (!mobileMapInfo.hasSidebarButton) fail('real-scene sidebar button missing on mobile');
await screenshot('09-map-mobile');
const mobileScene = await enterRealScene();
const mobileLayout = await evaluate(`
  const frame = document.querySelector('${realSceneFrame}');
  const doc = frame.contentDocument;
  const rect = selector => {
    const el = doc.querySelector(selector);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const style = doc.defaultView.getComputedStyle(el);
    return {x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), display: style.display};
  };
  const game = doc.getElementById('game');
  const styleOf = selector => {
    const el = doc.querySelector(selector);
    if (!el) return null;
    const box = el.getBoundingClientRect();
    const style = doc.defaultView.getComputedStyle(el);
    return {x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), radius: style.borderRadius, display: style.display};
  };
  const keys = [...doc.querySelectorAll('#touchkeys button')].map(b => {
    const box = b.getBoundingClientRect();
    const style = doc.defaultView.getComputedStyle(b);
    const topElement = doc.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height),
      radius: style.borderRadius, text: (b.textContent || '').trim(), background: style.backgroundImage,
      opacity: style.opacity, visibility: style.visibility, display: style.display, zIndex: style.zIndex,
      position: style.position, topElement: topElement ? (topElement.id || topElement.className || topElement.tagName) : null,
    };
  });
  return {
    innerWidth: 390,
    innerHeight: 844,
    overflowX: doc.documentElement.scrollWidth > 390 + 1,
    hotbar: rect('.hotbar'),
    stick: rect('#stick'),
    stickSize: styleOf('#stick'),
    actionButtons: keys,
    touch: rect('#touch'),
    rotate: rect('#rotate'),
    mode: (doc.getElementById('modeLabel') || {}).textContent || '',
    gameVisible: !!game && !game.hidden,
  };
`);
log('  ' + JSON.stringify(mobileScene.mode) + ' layout=' + JSON.stringify(mobileLayout));
if (!mobileScene.walking) fail('mobile real scene did not start walking mode');
if (!mobileLayout.gameVisible) fail('mobile real scene game is not visible');
if (mobileLayout.overflowX) fail('mobile real scene overflows horizontally');
if (!mobileLayout.hotbar || mobileLayout.hotbar.y + mobileLayout.hotbar.h > 845) fail('mobile real scene hotbar is outside the viewport');
if (mobileLayout.hotbar && 844 - (mobileLayout.hotbar.y + mobileLayout.hotbar.h) > 44) {
  fail('mobile hotbar is not anchored to the bottom of the screen (gap ' + (844 - (mobileLayout.hotbar.y + mobileLayout.hotbar.h)) + 'px)');
}
if (!mobileLayout.stick || mobileLayout.stick.w < 100) fail('mobile Bedrock D-pad is too small');
if (!mobileLayout.actionButtons.length) fail('mobile action buttons are missing');
for (const button of mobileLayout.actionButtons) {
  if (button.w < 56 || button.h < 56) fail('mobile action button is too small for a Bedrock-style control: ' + JSON.stringify(button));
  if (!/assets\/gui\/touch\//.test(button.background)) fail('mobile action button does not use a vanilla Bedrock touch texture: ' + JSON.stringify(button));
}
// The bottom action button should sit at the same distance from the bottom edge as from the right edge,
// and the joystick should use that same margin on its left/bottom edges.
const descend = mobileLayout.actionButtons[mobileLayout.actionButtons.length - 1];
if (descend) {
  const bottomMargin = 844 - (descend.y + descend.h);
  const rightMargin = 390 - (descend.x + descend.w);
  log(`  margins: descend bottom=${bottomMargin} right=${rightMargin} stick left=${mobileLayout.stick.x} bottom=${844 - (mobileLayout.stick.y + mobileLayout.stick.h)}`);
  if (Math.abs(bottomMargin - rightMargin) > 1) fail(`descend button margins differ (bottom ${bottomMargin} vs right ${rightMargin})`);
  const stickBottom = 844 - (mobileLayout.stick.y + mobileLayout.stick.h);
  if (Math.abs(stickBottom - bottomMargin) > 1 || Math.abs(mobileLayout.stick.x - bottomMargin) > 1) {
    fail(`joystick margins differ from the action button margin (left ${mobileLayout.stick.x}, bottom ${stickBottom}, expected ${bottomMargin})`);
  }
}
if (mobileLayout.rotate && mobileLayout.rotate.display !== 'none' && mobileLayout.rotate.w * mobileLayout.rotate.h > 390 * 844 * 0.5) {
  fail('mobile real scene is blocked by the rotate overlay');
}
// The Bedrock D-pad must respond to presses, and the mandatory landscape gate must be shown in portrait.
const dpadCode = [
  '(async () => {',
  "  const buttons = [...document.querySelectorAll('#stick button[data-dpad]')];",
  '  const up = document.querySelector("#stick button[data-dpad=up]");',
  '  const styles = buttons.map(b => getComputedStyle(b).backgroundImage);',
  "  up.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerId: 21, pointerType: 'touch', isPrimary: true}));",
  '  await new Promise(resolve => setTimeout(resolve, 120));',
  '  const pressedDown = window.pixelCampus ? window.pixelCampus.state.pressed : -1;',
  "  up.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, pointerId: 21, pointerType: 'touch', isPrimary: true}));",
  '  await new Promise(resolve => setTimeout(resolve, 120));',
  '  const pressedUp = window.pixelCampus ? window.pixelCampus.state.pressed : -1;',
  "  const gate = document.getElementById('rotate');",
  '  return {',
  '    count: buttons.length, styles, pressedDown, pressedUp,',
  '    gateVisible: !!gate && !gate.hidden && getComputedStyle(gate).display !== "none",',
  '    gateHasButton: !!(gate && gate.querySelector("[data-action=orient]")),',
  '    gateText: gate ? (gate.textContent || "").replace(/\\s+/g, " ") : "",',
  '  };',
  '})()',
].join('\n');
const mobileControls = await evaluate(`
  const frame = document.querySelector('${realSceneFrame}');
  return await frame.contentWindow.eval(${JSON.stringify(dpadCode)});
`);
log('  mobile controls: ' + JSON.stringify(mobileControls));
if (mobileControls.count !== 4) fail('Bedrock D-pad is missing buttons: ' + JSON.stringify(mobileControls));
if (mobileControls.styles.some(style => !/assets\/gui\/touch\/(up|down|left|right)/.test(style || ''))) {
  fail('Bedrock D-pad buttons are missing vanilla arrow textures: ' + JSON.stringify(mobileControls.styles));
}
if (!(mobileControls.pressedDown > 0)) fail('D-pad press did not register movement input: ' + JSON.stringify(mobileControls));
if (mobileControls.pressedUp !== 0) fail('D-pad released input was not cleared: ' + JSON.stringify(mobileControls));
if (!mobileControls.gateVisible || !mobileControls.gateHasButton) fail('mandatory landscape/fullscreen gate is missing in mobile portrait');
await sleep(1200);
await screenshot('10-real-scene-mobile');
await setMobile();
await navigate(BASE + 'campus/?place=library');
const standaloneMobile = await waitUntil('standalone campus mobile', `
  const game = document.getElementById('game');
  const loader = document.getElementById('loader');
  if (!game || game.hidden) return null;
  if (loader && !loader.hidden) return null;
  const rotate = document.getElementById('rotate');
  const rotateStyle = rotate ? getComputedStyle(rotate) : null;
  return {
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    rotateBlocking: !!rotateStyle && rotateStyle.display !== 'none' && rotate.getBoundingClientRect().width * rotate.getBoundingClientRect().height > innerWidth * innerHeight * 0.5,
    hotbar: (() => { const el = document.querySelector('.hotbar'); if (!el) return null; const box = el.getBoundingClientRect(); return {y: Math.round(box.y), h: Math.round(box.height)}; })(),
  };
`, 120000);
log('  ' + JSON.stringify(standaloneMobile));
if (standaloneMobile.overflowX) fail('standalone campus overflows horizontally on mobile');
if (standaloneMobile.rotateBlocking) fail('standalone campus is blocked by the rotate overlay on mobile');
if (!standaloneMobile.hotbar || standaloneMobile.hotbar.y + standaloneMobile.hotbar.h > 845) fail('standalone campus hotbar outside the mobile viewport');
await screenshot('11-campus-mobile-standalone');
await cdp.send('Emulation.clearDeviceMetricsOverride');
await cdp.send('Emulation.setTouchEmulationEnabled', {enabled: false});

// ---------- 11. real scene deep link route ----------
log('\n[11] real scene route');
await navigate(BASE + '?view=realscene');
await waitUntil('route opens real scene iframe', `return !!document.querySelector('${realSceneFrame}')`, 20000);
await waitUntil('route campus boots', `return ${campusStateExpr};`, 180000);
const routeState = await evaluate(`
  return {
    hash: location.hash,
    hasView: !!document.querySelector('.real-scene-view'),
    sidebarHidden: (() => {
      const sidebar = document.querySelector('.sidebar');
      return !sidebar || getComputedStyle(sidebar).display === 'none';
    })(),
  };
`);
log('  ' + JSON.stringify(routeState));
if (!/realscene/.test(routeState.hash)) fail('real scene route did not sync to the URL hash: ' + routeState.hash);
if (!routeState.hasView) fail('?view=realscene did not open the real scene view');
if (!routeState.sidebarHidden) fail('real scene route did not hide the map sidebar');
await screenshot('12-realscene-route');
await returnToMap();
const clearedState = await evaluate(`return {hash: location.hash}`);
if (/realscene/.test(clearedState.hash)) fail('leaving the real scene did not clear the route hash: ' + clearedState.hash);

// ---------- results ----------
cdp.close();
chrome.kill();
await sleep(300);
await fsp.rm(profile, {recursive: true, force: true}).catch(() => {});

if (problems.length) {
  console.error(`\n${problems.length} problem(s):`);
  for (const problem of problems) console.error(' - ' + problem);
  process.exit(1);
}
console.log('\nALL CHECKS PASSED');
