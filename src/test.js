// Preverjanja za jedro (node --test test.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./core.js');
const S = require('./sim.js');

test('čiščenje odgovora ELM327', () => {
  assert.deepEqual(C.lines('SEARCHING...\r41 0C 1A F8\r\r>'), ['410C1AF8']);
  assert.equal(C.lines('NO DATA\r>').length, 0);
  assert.equal(C.lines('UNABLE TO CONNECT\r>').length, 0);
});

test('obrati, hitrost, temperatura, napetost, popravki goriva', () => {
  assert.equal(C.pid('41 0C 1A F8', 0x0C), 1726);
  assert.equal(C.pid('410D32', 0x0D), 50);
  assert.equal(C.pid('41 05 7B', 0x05), 83);
  assert.equal(C.pid('41 42 30 D4', 0x42), 12.5);
  assert.equal(C.pid('41 07 80', 0x07), 0);
  assert.equal(C.pid('41 07 97', 0x07), 18);   // (0x97-128)*100/128 = 17.97
  assert.equal(C.pid('41 06 6A', 0x06), -17.2);
  assert.equal(C.pid('41 31 00 08', 0x31), 8);
  assert.equal(C.pid('41 31 2E 4A', 0x31), 11850);
  assert.equal(C.pid('NO DATA', 0x31), null);
  assert.equal(C.voltage('12.4V'), 12.4);
  assert.equal(C.voltage('?'), null);
});

test('podprti PID-i iz bitne maske', () => {
  // 0100 -> BE 1F A8 13: PID 01 je podprt, PID 02 ne, 03 da ...
  const s = C.supported(['41 00 BE 1F A8 13'], 0x00);
  assert.ok(s.has(0x01));
  assert.ok(!s.has(0x02));
  assert.ok(s.has(0x0C));
  assert.ok(s.has(0x20));
});

test('dekodiranje kod napak', () => {
  assert.equal(C.dtcCode(0x01, 0x33), 'P0133');
  assert.equal(C.dtcCode(0x43, 0x00), 'C0300');
  assert.equal(C.dtcCode(0x9A, 0x12), 'B1A12');
  assert.equal(C.dtcCode(0xC1, 0x00), 'U0100');
  // CAN: 43 + število kod + pari
  assert.deepEqual(C.dtcs('43 02 03 01 04 20', '43', true), ['P0301', 'P0420']);
  assert.deepEqual(C.dtcs('43 00', '43', true), []);
  // starejši protokol: 3 kode na vrstico, ničle so prazna mesta
  assert.deepEqual(C.dtcs('43 01 33 00 00 00 00', '43', false), ['P0133']);
  // CAN z več okvirji
  assert.deepEqual(C.dtcs('00A\r0: 43 04 03 01 03 02\r1: 04 20 01 71 00 00\r', '43', true),
    ['P0301', 'P0302', 'P0420', 'P0171']);
});

test('pripravljenost monitorjev (PID 01)', () => {
  // MIL prižgan, 2 kodi, bencin, katalizator in EVAP podprta, katalizator ni končan
  const r = C.readiness('41 01 82 07 65 01');
  assert.equal(r.mil, true);
  assert.equal(r.dtcCount, 2);
  assert.equal(r.diesel, false);
  const cat = r.monitors.find(m => m.id === 'catalyst');
  assert.equal(cat.supported, true);
  assert.equal(cat.complete, false);
  const evap = r.monitors.find(m => m.id === 'evap');
  assert.equal(evap.supported, true);
  assert.equal(evap.complete, true);
  assert.equal(r.incomplete, 1);
});

test('branje VIN (CAN več okvirjev in starejši protokol)', () => {
  const can = '014\r0: 49 02 01 57 56 57\r1: 5A 5A 5A 41 55 5A 48\r2: 57 31 32 33 34 35 36\r';
  assert.equal(C.vin(can), 'WVWZZZAUZHW123456');
  const legacy = '49 02 01 00 00 00 57\r49 02 02 56 57 5A 5A\r49 02 03 5A 41 55 5A\r49 02 04 48 57 31 32\r49 02 05 33 34 35 36\r';
  assert.equal(C.vin(legacy), 'WVWZZZAUZHW123456');
  assert.equal(C.vin('NO DATA'), null);
});

test('podatki iz VIN', () => {
  const d = C.vinInfo('WVWZZZAUZHW123456', 2026);
  assert.equal(d.make, 'Volkswagen');
  assert.equal(d.year, 2017);
  assert.equal(d.valid, true);
  assert.equal(C.vinInfo('TMBJJ7NE8L0123456', 2026).make, 'Škoda');
  assert.equal(C.vinInfo('TMBJJ7NE8L0123456', 2026).year, 2020);
  assert.equal(C.vinInfo('ABC', 2026).valid, false);
  assert.equal(C.vinInfo('WVWZZZAUZHW12345O', 2026).valid, false); // črka O ni dovoljena
});

const base = () => ({
  readiness: C.readiness('41 01 00 07 65 00'),
  stored: [], pending: [], permanent: [],
  kmSinceClear: 12000, warmupsSinceClear: 255,
  voltageOff: 12.6, voltageRun: 14.1,
  idle: { ltft: 2, stft: 1, coolantMax: 90, rpmAvg: 780, samples: 10 },
});

test('ocena: zdrav avto je zelen', () => {
  const r = C.evaluate(base());
  assert.equal(r.overall, 'green');
  assert.equal(r.score, 100);
});

test('ocena: nedavno pobrisane napake so rdeče', () => {
  const d = base(); d.kmSinceClear = 8; d.warmupsSinceClear = 2;
  d.readiness = C.readiness('41 01 00 07 65 61');
  const r = C.evaluate(d);
  assert.equal(r.overall, 'red');
  assert.ok(r.findings.some(f => f.level === 'red' && /pobrisan/i.test(f.title)));
});

test('ocena: meje za km od brisanja', () => {
  const d = base(); d.kmSinceClear = 300;
  assert.equal(C.evaluate(d).overall, 'yellow');
  d.kmSinceClear = 99;
  assert.equal(C.evaluate(d).overall, 'red');
  d.kmSinceClear = 500;
  assert.equal(C.evaluate(d).overall, 'green');
  d.kmSinceClear = null; // ni podprto
  assert.equal(C.evaluate(d).overall, 'green');
});

test('ocena: kode, akumulator, alternator, popravki goriva, pregrevanje', () => {
  let d = base(); d.stored = ['P0301'];
  let r = C.evaluate(d);
  assert.equal(r.overall, 'red');
  assert.match(r.findings[0].detail, /vžig|valj/i);

  d = base(); d.pending = ['P0420'];
  assert.equal(C.evaluate(d).overall, 'yellow');

  d = base(); d.permanent = ['P0420'];
  assert.equal(C.evaluate(d).overall, 'red');

  d = base(); d.voltageOff = 12.1;
  assert.equal(C.evaluate(d).overall, 'yellow');
  d.voltageOff = 11.7;
  assert.equal(C.evaluate(d).overall, 'red');

  d = base(); d.voltageRun = 13.0;
  assert.equal(C.evaluate(d).overall, 'yellow');
  d.voltageRun = 15.3;
  assert.equal(C.evaluate(d).overall, 'red');

  d = base(); d.idle.ltft = 12;
  assert.equal(C.evaluate(d).overall, 'yellow');
  d.idle.ltft = -22;
  assert.equal(C.evaluate(d).overall, 'red');

  d = base(); d.idle.coolantMax = 112;
  assert.equal(C.evaluate(d).overall, 'red');

  d = base(); d.readiness.mil = true;
  assert.equal(C.evaluate(d).overall, 'red');
});

test('ocena: točke in vrstni red (rdeče najprej)', () => {
  const d = base(); d.stored = ['P0171']; d.pending = ['P0420']; d.voltageOff = 12.1;
  const r = C.evaluate(d);
  assert.equal(r.score, 100 - 25 - 8 - 8);
  assert.equal(r.findings[0].level, 'red');
  const d2 = base(); d2.stored = ['P0300', 'P0301', 'P0302', 'P0303', 'P0304'];
  assert.equal(C.evaluate(d2).score, 0); // ne gre pod 0
});

test('celoten pregled s simulatorjem: trije scenariji', async () => {
  const opts = { idleSeconds: 3, sampleMs: 0, year: 2026 };
  const h = await C.runInspection(S.create('healthy'), opts);
  assert.equal(h.vin, 'WVWZZZAUZHW123456');
  assert.equal(h.result.overall, 'green');
  assert.equal(h.data.kmSinceClear, 11850);

  const c = await C.runInspection(S.create('cleared'), opts);
  assert.equal(c.result.overall, 'red');
  assert.equal(c.data.kmSinceClear, 8);
  assert.deepEqual(c.data.pending, ['P0420']);

  const f = await C.runInspection(S.create('faulty'), opts);
  assert.equal(f.result.overall, 'red');
  assert.deepEqual(f.data.stored, ['P0301', 'P0171']);
  assert.ok(f.data.idle.ltft > 15);
  assert.ok(f.data.voltageOff < 12);
});

test('pregled preživi adapter, ki ne podpira ničesar razen osnov', async () => {
  const r = await C.runInspection(S.create('minimal'), { idleSeconds: 2, sampleMs: 0, year: 2026 });
  assert.equal(r.vin, null);
  assert.equal(r.data.kmSinceClear, null);
  assert.ok(['green', 'yellow'].includes(r.result.overall));
  assert.ok(r.result.findings.some(f => f.level === 'info'));
});

test('ocena: kilometri iz krmilnika proti števcu', () => {
  const d = base(); d.odometer = 182000; d.odoManual = 121000;
  assert.equal(C.evaluate(d).overall, 'red');
  d.odoManual = 181500;
  assert.equal(C.evaluate(d).overall, 'green');
  d.odometer = null;
  assert.equal(C.evaluate(d).overall, 'green');
  assert.equal(C.pid('41 A6 00 1B C5 60', 0xA6), 182000);
});
