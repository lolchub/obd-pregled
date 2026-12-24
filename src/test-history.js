// Preverjanja za združevanje rezultatov in primerjave z zgodovino (node --test test-history.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./core.js');

const rep = (o = {}) => ({
  id: o.id || 'x', vin: o.vin || 'WVWZZZAUZHW123456', at: o.at || '2026-12-20T10:00:00Z',
  vinInfo: { valid: true, make: 'Volkswagen', year: 2017 },
  data: Object.assign({ stored: [], pending: [], permanent: [], kmSinceClear: 5000, voltageOff: 12.6, idle: { ltft: 2 } }, o.data || {}),
  extra: o.extra || {},
  result: o.result || { overall: 'green', score: 100, findings: [] },
});

test('combine doda najdbe, odstrani podvojene kode motorja in ponovno izračuna oceno', () => {
  const base = { overall: 'red', score: 75, findings: [{ level: 'red', title: 'Shranjena napaka P0301', detail: '' }] };
  const extra = [
    { level: 'red', title: 'Motor: P0301', detail: '', module: 'Motor', code: 'P0301' },
    { level: 'red', title: 'Airbag: B1234', detail: '', module: 'Airbag', code: 'B1234' },
    { level: 'yellow', title: 'Šibak zagon', detail: '' },
    { level: 'info', title: 'Opomba', detail: '' },
  ];
  const r = C.combine(base, extra, { stored: ['P0301'], pending: [], permanent: [] });
  assert.equal(r.findings.length, 4);
  assert.equal(r.score, 100 - 25 - 25 - 8);
  assert.equal(r.overall, 'red');
  assert.equal(r.findings[r.findings.length - 1].level, 'info');
  const g = C.combine({ overall: 'green', score: 100, findings: [] }, [{ level: 'yellow', title: 'a', detail: '' }], {});
  assert.equal(g.overall, 'yellow');
  assert.equal(C.combine({ overall: 'green', score: 100, findings: [] }, [], {}).overall, 'green');
});

test('modelKey: znamka, letnik in znaki 4-8 VIN', () => {
  assert.equal(C.modelKey(rep()), 'Volkswagen|2017|ZZZAU');
  assert.equal(C.modelKey({ vin: null, vinInfo: { valid: false } }), null);
});

test('primerjava z istimi modeli potrebuje vsaj 3 prejšnje preglede', () => {
  const others = [1, 2].map(i => rep({ id: 'o' + i, vin: 'WVWZZZAUZHW00000' + i, data: { idle: { ltft: 1 } } }));
  assert.deepEqual(C.compareWithSameModel(rep({ data: { idle: { ltft: 14 } } }), others), []);
});

test('primerjava z istimi modeli: slabše od večine', () => {
  const others = [1, 2, 3, 4, 5].map(i => rep({ id: 'o' + i, vin: 'WVWZZZAUZHW00000' + i, data: { idle: { ltft: i - 2 }, voltageOff: 12.6 } }));
  const f = C.compareWithSameModel(rep({ data: { idle: { ltft: 9 }, voltageOff: 12.6 } }), others);
  assert.ok(f.some(x => /popravek goriva/i.test(x.title) && x.level === 'info'));
  assert.match(f[0].title, /100 %|5 od 5/);
  // isti VIN se ne šteje kot drug avto
  const same = [1, 2, 3].map(i => rep({ id: 's' + i }));
  assert.deepEqual(C.compareWithSameModel(rep({ id: 'now' }), same), []);
  // povprečen avto -> nič
  assert.deepEqual(C.compareWithSameModel(rep({ data: { idle: { ltft: 1 } } }), others).filter(x => /goriva/.test(x.title)), []);
});

test('ponovni pregled istega avta (zaloga)', () => {
  const prev = rep({ id: 'p', at: '2026-11-01T10:00:00Z', data: { kmSinceClear: 5000, voltageOff: 12.7, stored: [] } });
  // kode so bile vmes pobrisane
  let f = C.compareWithPrevious(rep({ data: { kmSinceClear: 30 } }), prev);
  assert.ok(f.some(x => x.level === 'red' && /pobrisan/i.test(x.title)));
  // nove kode
  f = C.compareWithPrevious(rep({ data: { stored: ['P0420'], kmSinceClear: 5100 } }), prev);
  assert.ok(f.some(x => x.level === 'yellow' && /P0420/.test(x.title)));
  // akumulator se prazni med stanjem
  f = C.compareWithPrevious(rep({ data: { voltageOff: 12.2, kmSinceClear: 5010 } }), prev);
  assert.ok(f.some(x => x.level === 'yellow' && /akumulator/i.test(x.title)));
  // vse enako -> samo info
  f = C.compareWithPrevious(rep({ data: { kmSinceClear: 5040 } }), prev);
  assert.ok(f.every(x => x.level === 'info'));
  assert.equal(C.compareWithPrevious(rep(), null).length, 0);
});
