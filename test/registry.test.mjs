import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

function problems(doc) {
  const out = [];
  const rows = doc
    .split('\n')
    .filter((line) => /^\|\s*\d+\s*\|/.test(line))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));

  rows.forEach((cells, i) => {
    const number = cells[0];
    if (number !== String(i + 1)) out.push(`${number}: numbers are not sequential`);
    const guards = [...(cells[3] ?? '').matchAll(/`([^`:]+)::([^`]+)`/g)];
    if (guards.length === 0) out.push(`${number}: no guard`);
    for (const [, file, symbol] of guards) {
      const abs = path.resolve(root, file);
      const text = abs.startsWith(root) && fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
      if (text === null) out.push(`${number}: ${file} does not exist`);
      else if (file.startsWith('test/') && !text.includes(`test('${symbol}'`)) out.push(`${number}: no test titled "${symbol}" in ${file}`);
      else if (!file.startsWith('test/') && !text.includes(symbol)) out.push(`${number}: "${symbol}" not found in ${file}`);
    }
  });
  return out;
}

test('every failure mode has a guard that exists in the code or tests', () => {
  const doc = fs.readFileSync(path.join(root, 'docs', 'failure-modes.md'), 'utf8');
  const rows = doc.split('\n').filter((line) => /^\|\s*\d+\s*\|/.test(line));
  assert.ok(rows.length >= 8, 'the register lists at least eight failure modes');
  assert.deepEqual(problems(doc), []);
});

test('the register check catches a missing file, a missing title, no guard and a gap in the numbers', () => {
  const doc = [
    '| No. | Failure mode | Customer impact | Guard |',
    '|-----|--------------|-----------------|-------|',
    '| 1 | a | b | `no-such-file.mjs::anything` |',
    '| 2 | a | b | `test/holds.test.mjs::this title does not exist` |',
    '| 3 | a | b | nothing in backticks |',
    '| 5 | a | b | `src/confirm.mjs::recordPayment` |',
  ].join('\n');
  const found = problems(doc).join('\n');
  assert.match(found, /1: no-such-file\.mjs does not exist/);
  assert.match(found, /2: no test titled "this title does not exist"/);
  assert.match(found, /3: no guard/);
  assert.match(found, /5: numbers are not sequential/);
});
