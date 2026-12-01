import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VIEWPORTS = [
  [320, 568, true],
  [360, 640, true],
  [375, 667, true],
  [390, 844, true],
  [393, 852, true],
  [412, 915, true],
  [430, 932, true],
  [844, 390, true],
  [768, 1024, true],
  [820, 1180, true],
  [1024, 768, true],
  [1280, 600, false],
  [1366, 657, false],
  [1440, 680, false],
  [1536, 730, false],
  [1440, 900, false],
  [1920, 960, false],
  [2560, 1300, false],
].map(([width, height, touch]) => ({ id: `${width}x${height}`, width, height, touch }));

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
].filter(Boolean);

const TOLERANCE_PX = 0.5;
const TOLERANCE_FONT = 0.01;

const USAGE = `uso:
  node docs/scripts/geometry-gate.mjs record --out <archivo.json> [--base http://127.0.0.1:8799] [--path /servicios/squai-one] [--viewports 390x844,1280x600]
  node docs/scripts/geometry-gate.mjs compare <antes.json> <despues.json> [--allow <permitidos.json>]`;

const args = (argv) => {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[++i];
    else positional.push(argv[i]);
  }
  return { flags, positional };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const measurePage = async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await document.fonts.ready;
  const step = Math.max(200, Math.floor(innerHeight / 2));
  for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
    scrollTo(0, y);
    await wait(60);
  }
  scrollTo(0, 0);
  await wait(600);

  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'BR', 'SOURCE', 'LINK', 'META']);
  const STATE_CLASS = /^(astro-|is-|has-|js-)/;
  const signature = (el) => {
    const classes = [...el.classList].filter((name) => !STATE_CLASS.test(name)).sort();
    return el.localName + (classes.length ? '.' + classes.join('.') : '');
  };
  const round = (value) => Math.round(value * 100) / 100;
  const ownText = (el) =>
    [...el.childNodes]
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .slice(0, 32);

  const elements = {};
  const walk = (el, key) => {
    if (SKIP.has(el.tagName)) return;
    const style = getComputedStyle(el);
    if (style.display === 'none') return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      elements[key] = [round(rect.width), round(rect.height), parseFloat(style.fontSize), ownText(el)];
    }
    if (el instanceof SVGElement) return;
    const seen = new Map();
    for (const child of el.children) {
      const sig = signature(child);
      const index = seen.get(sig) ?? 0;
      seen.set(sig, index + 1);
      walk(child, `${key}/${sig}[${index}]`);
    }
  };

  const rootKey = (el, index) => el.id || signature(el) || `raiz${index}`;
  const roots = [];
  for (const child of document.body.children) {
    if (SKIP.has(child.tagName)) continue;
    if (child.classList.contains('page-frame')) {
      for (const inner of child.children) {
        if (inner.localName === 'main') roots.push(...inner.children);
        else roots.push(inner);
      }
    } else roots.push(child);
  }
  const used = new Map();
  roots.forEach((el, index) => {
    if (SKIP.has(el.tagName)) return;
    let key = rootKey(el, index);
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    if (count) key = `${key}[${count}]`;
    walk(el, key);
  });

  const doc = document.documentElement;
  const hero = document.querySelector('[data-hero]');
  let heroInfo = { present: false };
  if (hero) {
    const heroRect = hero.getBoundingClientRect();
    heroInfo = {
      present: true,
      top: round(heroRect.top),
      height: round(heroRect.height),
      bottom: round(heroRect.bottom),
      fits: heroRect.top >= -1 && heroRect.bottom <= innerHeight + 1,
    };
  }

  return {
    innerWidth,
    innerHeight,
    pointerCoarse: matchMedia('(pointer: coarse)').matches,
    hoverNone: matchMedia('(hover: none)').matches,
    horizontalScroll: {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      overflows: doc.scrollWidth - doc.clientWidth > 1,
    },
    pageHeight: doc.scrollHeight,
    hero: heroInfo,
    elements,
  };
};

const findChrome = () => {
  const found = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Chrome no encontrado. Define CHROME con la ruta del ejecutable.');
  return found;
};

const launchChrome = async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geometry-gate-'));
  const child = spawn(
    findChrome(),
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = path.join(userDir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  if (!fs.existsSync(portFile)) {
    child.kill();
    throw new Error('Chrome no abrio el puerto de depuracion');
  }
  const [port, browserPath] = fs.readFileSync(portFile, 'utf8').trim().split('\n');
  const close = async () => {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill();
    await Promise.race([exited, sleep(5000)]);
    try {
      fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {}
  };
  return { url: `ws://127.0.0.1:${port}${browserPath}`, close };
};

const connect = async (url) => {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('no se pudo conectar por CDP')), { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const listeners = [];
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
      else call.resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject, method });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const waitFor = (method, sessionId, timeout = 30000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout esperando ${method}`)), timeout);
      const listener = (message) => {
        if (message.method !== method || message.sessionId !== sessionId) return;
        clearTimeout(timer);
        listeners.splice(listeners.indexOf(listener), 1);
        resolve(message.params);
      };
      listeners.push(listener);
    });
  return { send, waitFor, close: () => socket.close() };
};

const measureViewport = async (cdp, viewport, pageUrl) => {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.touch,
  });
  await send('Emulation.setTouchEmulationEnabled', viewport.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const loaded = cdp.waitFor('Page.loadEventFired', sessionId);
  const { errorText } = await send('Page.navigate', { url: pageUrl });
  if (errorText) throw new Error(`${pageUrl}: ${errorText}`);
  await loaded;
  const { result, exceptionDetails } = await send('Runtime.evaluate', {
    expression: `(${measurePage.toString()})()`,
    awaitPromise: true,
    returnByValue: true,
  });
  await cdp.send('Target.closeTarget', { targetId });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? 'fallo la medicion');
  return { ...viewport, ...result.value };
};

const record = async ({ flags }) => {
  if (!flags.out) throw new Error(USAGE);
  const base = (flags.base ?? 'http://127.0.0.1:8799').replace(/\/$/, '');
  const pagePath = flags.path ?? '/servicios/squai-one';
  const wanted = flags.viewports ? new Set(flags.viewports.split(',')) : null;
  const viewports = VIEWPORTS.filter((viewport) => !wanted || wanted.has(viewport.id));
  if (!viewports.length) throw new Error('ningun viewport coincide con --viewports');

  const probe = await fetch(base + pagePath).catch(() => null);
  if (!probe?.ok) throw new Error(`${base}${pagePath} no responde 200. Corre: pnpm build && node docs/scripts/serve-dist.mjs`);

  const chrome = await launchChrome();
  const cdp = await connect(chrome.url);
  const run = {
    version: 1,
    createdAt: new Date().toISOString(),
    base,
    path: pagePath,
    commit: gitHead(),
    browser: (await cdp.send('Browser.getVersion')).product,
    viewports: {},
  };
  try {
    for (const viewport of viewports) {
      const measured = await measureViewport(cdp, viewport, base + pagePath);
      run.viewports[viewport.id] = measured;
      const issues = [];
      if (measured.horizontalScroll.overflows) issues.push('scroll horizontal');
      if (measured.hero.present && !measured.hero.fits) issues.push('hero no cabe');
      console.log(
        `${viewport.id.padEnd(10)} ${String(Object.keys(measured.elements).length).padStart(5)} elementos  ${issues.join(', ') || 'ok'}`,
      );
    }
  } finally {
    cdp.close();
    await chrome.close();
  }
  fs.mkdirSync(path.dirname(path.resolve(flags.out)), { recursive: true });
  fs.writeFileSync(flags.out, JSON.stringify(run));
  console.log(`escrito ${flags.out}`);
};

const gitHead = () => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

const globToRegExp = (glob) =>
  new RegExp('^' + glob.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');

const loadAllow = (file) => {
  if (!file) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed.allow)) throw new Error(`${file}: falta el arreglo "allow"`);
  return parsed.allow.map((entry) => {
    if (!entry.match || !entry.reason) throw new Error(`${file}: cada entrada necesita "match" y "reason"`);
    return { ...entry, regexp: globToRegExp(entry.match), viewports: entry.viewports ? new Set(entry.viewports) : null };
  });
};

const classify = (before, after) => {
  if (!before) return { kind: 'added' };
  if (!after) return { kind: 'removed' };
  const [bw, bh, bf] = before;
  const [aw, ah, af] = after;
  const shrinks = [];
  if (aw < bw - TOLERANCE_PX) shrinks.push('ancho');
  if (ah < bh - TOLERANCE_PX) shrinks.push('alto');
  if (af < bf - TOLERANCE_FONT) shrinks.push('fuente');
  if (shrinks.length) return { kind: 'shrunk', shrinks };
  const changed =
    Math.abs(aw - bw) > TOLERANCE_PX || Math.abs(ah - bh) > TOLERANCE_PX || Math.abs(af - bf) > TOLERANCE_FONT;
  return changed ? { kind: 'grew' } : null;
};

const describe = (before, after) => {
  const fmt = (entry) => (entry ? `${entry[0]}x${entry[1]} ${entry[2]}px` : '-');
  return `${fmt(before)} -> ${fmt(after)}`;
};

const compare = ({ positional, flags }) => {
  const [beforeFile, afterFile] = positional.slice(1);
  if (!beforeFile || !afterFile) throw new Error(USAGE);
  const before = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
  const after = JSON.parse(fs.readFileSync(afterFile, 'utf8'));
  const allow = loadAllow(flags.allow);

  const failures = [];
  const permitted = [];
  const groups = new Map();
  const unusedAllow = new Set(allow);

  for (const id of Object.keys(before.viewports)) {
    const b = before.viewports[id];
    const a = after.viewports[id];
    if (!a) {
      failures.push(`${id}: falta en la corrida despues`);
      continue;
    }
    if (a.horizontalScroll.overflows && !b.horizontalScroll.overflows) {
      failures.push(`${id}: scroll horizontal nuevo (scrollWidth ${a.horizontalScroll.scrollWidth} > ${a.horizontalScroll.clientWidth})`);
    }
    if (b.hero.present && b.hero.fits && !(a.hero.present && a.hero.fits)) {
      failures.push(`${id}: el hero ya no cabe en el primer pantallazo (alto ${b.hero.height} -> ${a.hero.height ?? '-'}, viewport ${a.innerHeight})`);
    }

    const keys = new Set([...Object.keys(b.elements), ...Object.keys(a.elements)]);
    for (const key of keys) {
      const result = classify(b.elements[key], a.elements[key]);
      if (!result) continue;
      const entry = allow.find((item) => item.regexp.test(key) && (!item.viewports || item.viewports.has(id)));
      if (entry) unusedAllow.delete(entry);
      const permittedChange = entry && (result.kind !== 'shrunk' || entry.shrink === true);
      const groupKey = `${permittedChange ? 'ok' : 'fail'}|${result.kind}|${key}`;
      const group = groups.get(groupKey) ?? {
        permitted: Boolean(permittedChange),
        kind: result.kind,
        key,
        shrinks: result.shrinks,
        reason: entry?.reason,
        viewports: [],
        sample: describe(b.elements[key], a.elements[key]),
        text: (a.elements[key] ?? b.elements[key])[3],
      };
      group.viewports.push(id);
      groups.set(groupKey, group);
    }
  }

  for (const group of groups.values()) (group.permitted ? permitted : failures).push(group);

  const label = { added: 'NUEVO', removed: 'QUITADO', shrunk: 'REDUCIDO', grew: 'CAMBIO' };
  const printGroup = (group) => {
    const extra = group.shrinks ? ` (${group.shrinks.join('+')})` : '';
    const text = group.text ? ` "${group.text}"` : '';
    console.log(`  ${label[group.kind]}${extra} ${group.key}${text}`);
    console.log(`      ${group.sample}  [${group.viewports.length}/${Object.keys(before.viewports).length}: ${group.viewports.join(' ')}]`);
    if (group.reason) console.log(`      permitido: ${group.reason}`);
  };

  const failureGroups = failures.filter((item) => typeof item === 'object');
  const failureLines = failures.filter((item) => typeof item === 'string');

  console.log(`antes:   ${beforeFile} (${before.commit?.slice(0, 7) ?? '?'})`);
  console.log(`despues: ${afterFile} (${after.commit?.slice(0, 7) ?? '?'})`);
  if (permitted.length) {
    console.log(`\ncambios permitidos (${permitted.length}):`);
    permitted.forEach(printGroup);
  }
  for (const item of unusedAllow) console.log(`\naviso: la entrada permitida "${item.match}" no coincidio con ningun cambio`);

  const heroOut = Object.keys(after.viewports).filter((id) => {
    const hero = after.viewports[id].hero;
    return hero.present && !hero.fits;
  });
  const overflow = Object.keys(after.viewports).filter((id) => after.viewports[id].horizontalScroll.overflows);
  console.log(`\nhero fuera del primer pantallazo (despues): ${heroOut.join(' ') || 'ninguno'}`);
  console.log(`scroll horizontal (despues): ${overflow.join(' ') || 'ninguno'}`);

  if (failureLines.length || failureGroups.length) {
    console.log(`\nFALLA: ${failureLines.length + failureGroups.length} problemas`);
    failureLines.forEach((line) => console.log(`  ${line}`));
    failureGroups.forEach(printGroup);
    process.exit(1);
  }
  console.log('\nOK: nada se redujo ni cambio fuera de la lista permitida');
};

const main = async () => {
  const parsed = args(process.argv.slice(2));
  const [command] = parsed.positional;
  if (command === 'record') return record(parsed);
  if (command === 'compare') return compare(parsed);
  throw new Error(USAGE);
};

main().catch((error) => {
  console.error(error.message);
  process.exit(2);
});
