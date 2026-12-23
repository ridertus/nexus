// Text stays readable (at least 4.5:1) with every colour the user can pick (NEXUS-V4.md section 5.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultData } from '../src/seed.js';
import { NexusService } from '../src/service.js';
import { LocalStorageStore } from '../web/browser-store.js';
import fs from 'node:fs';
import { ACCENTS } from '../web/accents.js';
import { covered } from '../web/keyboard.js';

const css = fs.readFileSync(new URL('../web/styles/base.css', import.meta.url), 'utf8');
const token = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(css)![1]!;
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

test('every accent is readable on every surface, and text is readable on every accent', () => {
  assert.equal(token('a'), ACCENTS[0][0]);
  for (const [accent, name] of ACCENTS) {
    for (const bg of ['bg', 'c', 'c2', 'l']) assert.ok(contrast(accent, token(bg)) >= 4.5, `${name} on ${bg}`);
    assert.ok(contrast(token('on-a'), accent) >= 4.5, `text on ${name}`);
  }
  for (const text of ['t', 'd', 'w', 'ok']) for (const bg of ['bg', 'c', 'c2']) assert.ok(contrast(token(text), token(bg)) >= 4.5, `${text} on ${bg}`);
});

// ---------------- saved data that cannot be opened ----------------
const memory = (text?: string) => {
  const m = new Map<string, string>(text === undefined ? [] : [['nexus.data', text]]);
  return { m, ls: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } } as unknown as Storage };
};

test('data that cannot be opened is never written over without asking', () => {
  const good = JSON.stringify(defaultData());
  for (const [text, why] of [['', 'damaged'], ['{"accounts":[', 'damaged'], ['null', 'damaged'], ['[]', 'damaged'], ['{}', 'damaged'], ['"x"', 'damaged'], [good.replace('"bills":[]', '"bills":[null]'), 'damaged'],
    [good.replace('"goals":[]', '"goals":5'), 'damaged'], [good.replace('"schemaVersion":1', '"schemaVersion":9'), 'newer']] as const) {
    const { m, ls } = memory(text), store = new LocalStorageStore(ls), svc = new NexusService(store);
    assert.equal(store.unreadable?.why, why, text);
    for (const run of [() => svc.updateAccount('acc_bank', { openingBalance: 5 }), () => svc.replaceAll(defaultData()), () => svc.markQuietDay(svc.today())]) assert.throws(run);
    assert.deepEqual([...m], [['nexus.data', text]], 'nothing written');

    // the user agreed about other text than what is there now
    assert.throws(() => store.overwrite('other', () => svc.replaceAll(defaultData())));
    // a file that is refused, or storage that is full, keeps the lock
    assert.throws(() => store.overwrite(text, () => svc.replaceAll({ hello: 1 })));
    assert.throws(() => svc.replaceAll(defaultData()));
    assert.deepEqual([...m], [['nexus.data', text]], 'still nothing written');

    store.overwrite(text, () => svc.replaceAll(defaultData()));
    assert.equal(m.get('nexus.data'), good);
    assert.equal(new LocalStorageStore(ls).load().accounts.length, 4);
    svc.updateAccount('acc_bank', { openingBalance: 5 });
  }
  const first = new LocalStorageStore(memory().ls);
  first.load();
  assert.equal(first.unreadable, null, 'a first run is not damaged data');
});

// ---------------- on-screen keyboard ----------------
test('the keyboard takes its space once, however the browser reports it', () => {
  const v = (o: object) => covered({ inner: 844, rest: 844, top: 0, height: 844, scale: 1, key: 0, ...o });
  assert.equal(v({}), 0, 'closed');
  assert.equal(v({ height: 544 }), 300, 'only the visual viewport shrinks');
  assert.equal(v({ height: 544, top: 120 }), 180, 'and the view has moved down');
  assert.equal(v({ key: 300 }), 300, 'nothing shrinks, only the VirtualKeyboard API knows');
  assert.equal(v({ height: 544, key: 300 }), 300, 'both report it');
  assert.equal(v({ inner: 544, height: 544 }), 0, 'the page itself shrinks');
  assert.equal(v({ inner: 544, height: 544, key: 300 }), 0, 'the page shrinks and the API reports it too');
  assert.equal(v({ height: 788 }), 0, 'a browser bar is not a keyboard');
  assert.equal(v({ height: 422, scale: 2 }), 0, 'nor is zooming in');
});

test('installed app: full screen, with the same address as before', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../web/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.deepEqual([m.display, m.start_url, m.scope], ['fullscreen', './', './']);
});
