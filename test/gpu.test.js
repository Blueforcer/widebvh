import test from 'node:test';
import assert from 'node:assert/strict';
import { chrome, open } from './browser.mjs';

test('on the graphics card, every ray against every triangle', { skip: !chrome && 'Chrome not found, set CHROME_PATH' }, async t => {
  const { adapter, results } = await open('test/gpu.html', { timeout: 240000 }); t.diagnostic(adapter);
  for (const r of results) await t.test(r.name, () => assert.ok(r.ok, `${r.differs ?? ''} differ. ${r.first ?? ''}`));
});
