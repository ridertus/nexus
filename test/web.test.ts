// Text stays readable (at least 4.5:1) with every colour the user can pick (NEXUS-V4.md section 5.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ACCENTS } from '../web/accents.js';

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
