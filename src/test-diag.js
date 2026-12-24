// Testi za diag.js (globinska diagnostika). Zagon: node --test test-diag.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('./diag.js');

const R = s => s + '\r\r>'; // surov odgovor adapterja

// ---------- ISO-TP / več okvirjev (glave izklopljene) ----------

test('frames: single frame', () => {
  assert.deepEqual(D.frames(R('5902FF')), [[0x59, 0x02, 0xFF]]);
});

test('frames: multi-frame with length line, truncated to length', () => {
  const raw = R('00B\r0:5902FF40350009\r1:40360008000000');
  assert.deepEqual(D.frames(raw), [[0x59, 0x02, 0xFF, 0x40, 0x35, 0x00, 0x09, 0x40, 0x36, 0x00, 0x08]]);
});

test('frames: two messages in one answer (pending + final)', () => {
  const m = D.frames(R('7F1978\r5902FF'));
  assert.equal(m.length, 2);
  assert.deepEqual(m[0], [0x7F, 0x19, 0x78]);
});

test('frames: NO DATA, ?, empty, null', () => {
  assert.deepEqual(D.frames('NO DATA\r\r>'), []);
  assert.deepEqual(D.frames('?\r>'), []);
  assert.deepEqual(D.frames(''), []);
  assert.deepEqual(D.frames(null), []);
});

test('frames: segment counter wraps after F', () => {
  const segs = [];
  for (let i = 0; i < 17; i++) segs.push((i & 15).toString(16).toUpperCase() + ':' + '11'.repeat(i === 0 ? 6 : 7));
  const len = 6 + 16 * 7;
  const m = D.frames(R(len.toString(16).toUpperCase().padStart(3, '0') + '\r' + segs.join('\r')));
  assert.equal(m.length, 1);
  assert.equal(m[0].length, len);
});

test('frames: odd-length line drops last nibble', () => {
  assert.deepEqual(D.frames(R('5902F')), [[0x59, 0x02]]);
});

// ---------- UDS kode ----------

test('udsDtc: 3-byte DTC to J2012 code + FTB', () => {
  assert.deepEqual(D.udsDtc(0x92, 0x34, 0x13), { code: 'B1234', ftb: 0x13, full: 'B1234-13' });
  assert.deepEqual(D.udsDtc(0x40, 0x35, 0x00), { code: 'C0035', ftb: 0x00, full: 'C0035-00' });
  assert.equal(D.udsDtc(0x03, 0x03, 0x00).code, 'P0303');
  assert.equal(D.udsDtc(0xC1, 0x00, 0x87).code, 'U0100');
});

test('dtcStatus bits', () => {
  const a = D.dtcStatus(0x09);
  assert.equal(a.testFailed, true);
  assert.equal(a.confirmedDTC, true);
  assert.equal(a.state, 'aktivna');
  assert.equal(D.dtcStatus(0x08).state, 'shranjena');
  assert.equal(D.dtcStatus(0x28).state, 'shranjena');
  assert.equal(D.dtcStatus(0x20).state, 'shranjena'); // testFailedSinceLastClear only
  assert.equal(D.dtcStatus(0x04).state, 'čakajoča');
  assert.equal(D.dtcStatus(0x50).state, null); // samo "test ni končan" -> ni napaka
  assert.equal(D.dtcStatus(0x00).state, null);
  assert.equal(D.dtcStatus(0x80).warningIndicatorRequested, true);
});

test('parseUds: positive response with records', () => {
  const r = D.parseUds([[0x59, 0x02, 0xFF, 0x40, 0x35, 0x00, 0x09, 0x40, 0x36, 0x00, 0x08]]);
  assert.equal(r.ok, true);
  assert.equal(r.dtcs.length, 2);
  assert.equal(r.dtcs[0].code, 'C0035');
  assert.equal(r.dtcs[0].state, 'aktivna');
  assert.equal(r.dtcs[1].code, 'C0036');
  assert.equal(r.dtcs[1].state, 'shranjena');
});

test('parseUds: no codes', () => {
  const r = D.parseUds([[0x59, 0x02, 0xFF]]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.dtcs, []);
});

test('parseUds: ignores records with only "not completed" bits and partial trailing record', () => {
  const r = D.parseUds([[0x59, 0x02, 0xFF, 0x92, 0x34, 0x13, 0x50, 0x92, 0x35]]);
  assert.deepEqual(r.dtcs, []);
});

test('parseUds: negative response 7F 19 11', () => {
  const r = D.parseUds([[0x7F, 0x19, 0x11]]);
  assert.equal(r.ok, false);
  assert.equal(r.nrc, 0x11);
});

test('parseUds: response pending (78) then answer', () => {
  const r = D.parseUds([[0x7F, 0x19, 0x78], [0x59, 0x02, 0xFF]]);
  assert.equal(r.ok, true);
  const p = D.parseUds([[0x7F, 0x19, 0x78]]);
  assert.equal(p.ok, false);
  assert.equal(p.pending, true);
});

test('parseUds: nothing', () => {
  const r = D.parseUds([]);
  assert.equal(r.ok, false);
  assert.equal(r.noAnswer, true);
});

test('modules: VW group adds 713/715/714 with +0x6A responses; others only standard', () => {
  const vw = D.modules('Škoda');
  const abs = vw.find(m => m.req === 0x713);
  assert.equal(abs.resp, 0x77D);
  assert.equal(abs.label, 'ABS/ESP');
  assert.equal(vw.find(m => m.req === 0x715).resp, 0x77F);
  assert.equal(vw.find(m => m.req === 0x7E1).label, 'Menjalnik');
  const bmw = D.modules('BMW');
  assert.ok(bmw.every(m => m.req >= 0x7E0 && m.req <= 0x7E7));
  assert.equal(bmw.find(m => m.req === 0x7E3).label, 'Neznan modul 0x7E3');
  const ford = D.modules('Ford');
  assert.equal(ford.find(m => m.req === 0x760).resp, 0x768);
});

// ---------- Mode 06 ----------

test('scale: unit/scaling IDs', () => {
  assert.deepEqual(D.scale(0x24, 12), { value: 12, unit: '' });
  assert.equal(D.scale(0x0A, 1000).value, 122);   // 0,122 mV/bit
  assert.equal(D.scale(0x0A, 1000).unit, 'mV');
  assert.equal(D.scale(0x0B, 450).value, 0.45);
  assert.equal(D.scale(0x10, 250).unit, 'ms');
  assert.equal(D.scale(0x16, 0).value, -40);       // 0,1 °C, odmik -40
  assert.equal(D.scale(0x81, 0xFFFE).value, -2);   // predznačeno
  assert.equal(D.scale(0x8B, 0xFC18).value, -1);   // -1000 * 0,001 V
  assert.equal(D.scale(0xEE, 7).unit, '?');        // neznan -> surovo
  assert.equal(D.scale(0xEE, 7).value, 7);
  assert.equal(D.scale(0xEE, 0xFFFF).value, -1);   // neznan predznačen
});

test('parseMode06: two records for misfire MID', () => {
  const b = [0x46, 0xA4, 0x0B, 0x24, 0x00, 0x23, 0x00, 0x00, 0xFF, 0xFF, 0xA4, 0x0C, 0x24, 0x00, 0x30, 0x00, 0x00, 0xFF, 0xFF];
  const r = D.parseMode06(b);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].mid, r[0].tid, r[0].value, r[0].min, r[0].max, r[0].pass], [0xA4, 0x0B, 35, 0, 65535, true]);
  assert.equal(r[1].value, 48);
});

test('parseMode06: limit fail and odd trailing bytes', () => {
  const b = [0x46, 0x21, 0x91, 0x24, 0x00, 0x05, 0x00, 0x0A, 0x01, 0x00, 0x21, 0x92];
  const r = D.parseMode06(b);
  assert.equal(r.length, 1);
  assert.equal(r[0].pass, false);
  assert.deepEqual(D.parseMode06([0x41, 0x00]), []);
  assert.deepEqual(D.parseMode06(null), []);
});

test('mode06 supported masks', () => {
  const s = D.mode06Supported([0x46, 0x00, 0xC0, 0x00, 0x80, 0x01]);
  assert.deepEqual([...s].sort((a, b) => a - b), [0x01, 0x02, 0x11, 0x20]);
});

test('misfire table from records', () => {
  const recs = D.parseMode06([0x46, 0xA4, 0x0B, 0x24, 0x00, 0x23, 0x00, 0x00, 0xFF, 0xFF, 0xA4, 0x0C, 0x24, 0x00, 0x30, 0x00, 0x00, 0xFF, 0xFF])
    .concat(D.parseMode06([0x46, 0xA2, 0x0B, 0x24, 0x00, 0x00, 0x00, 0x00, 0xFF, 0xFF]));
  const m = D.misfire(recs);
  assert.deepEqual(m, [{ cyl: 1, ewma: 0, last: null }, { cyl: 3, ewma: 35, last: 48 }]);
});

test('misfire level thresholds', () => {
  assert.equal(D.misfireLevel({ ewma: 0, last: 0 }), null);
  assert.equal(D.misfireLevel({ ewma: 2, last: 3 }), null);
  assert.equal(D.misfireLevel({ ewma: 6, last: 0 }), 'yellow');
  assert.equal(D.misfireLevel({ ewma: 0, last: 12 }), 'yellow');
  assert.equal(D.misfireLevel({ ewma: 25, last: 0 }), 'red');
  assert.equal(D.misfireLevel({ ewma: null, last: 60 }), 'red');
});

test('mid names', () => {
  assert.equal(D.midName(0x01), 'Lambda sonda vrsta 1, senzor 1');
  assert.equal(D.midName(0x06), 'Lambda sonda vrsta 2, senzor 2');
  assert.equal(D.midName(0x21), 'Katalizator vrsta 1');
  assert.equal(D.midName(0xA4), 'Izpadi vžiga valj 3');
});

// ---------- Mode 02 ----------

test('freeze frame parsing', () => {
  const ff = D.parseFreeze({
    '0202': R('4202000303'), '020C': R('420C003200'), '020D': R('420D006E'),
    '0205': R('42050084'), '0204': R('42040073'),
  });
  assert.deepEqual(ff, { dtc: 'P0303', rpm: 3200, speed: 110, coolant: 92, load: 45.1 });
  assert.equal(D.freezeText(ff), 'napaka se je zgodila pri 3200 vrt/min, 110 km/h, 92 °C, obremenitev motorja 45,1 %');
});

test('freeze frame: none stored (0000) or NO DATA', () => {
  assert.equal(D.parseFreeze({ '0202': R('4202000000') }), null);
  assert.equal(D.parseFreeze({ '0202': 'NO DATA\r>' }), null);
  const p = D.parseFreeze({ '0202': R('4202000171'), '020C': 'NO DATA' });
  assert.equal(p.dtc, 'P0171');
  assert.equal(p.rpm, null);
  assert.equal(D.freezeText(p), 'ni dodatnih podatkov o trenutku napake');
});

// ---------- Mode 09 ----------

const ascii = s => [...s].map(c => c.charCodeAt(0));

test('mode 09 CALID (CAN, with count, null padding)', () => {
  const b = [0x49, 0x04, 0x01, ...ascii('04E906027HE'), 0, 0, 0, 0, 0];
  assert.deepEqual(D.parse09(b, 0x04), ['04E906027HE']);
});

test('mode 09 two CALIDs and two CVNs', () => {
  const b = [0x49, 0x04, 0x02, ...ascii('CAL1234567890123'), ...ascii('XY'), ...new Array(14).fill(0)];
  assert.deepEqual(D.parse09(b, 0x04), ['CAL1234567890123', 'XY']);
  assert.deepEqual(D.parse09([0x49, 0x06, 0x02, 0x1A, 0x2B, 0x3C, 0x4D, 0x00, 0x00, 0xBE, 0xEF], 0x06), ['1A2B3C4D', '0000BEEF']);
});

test('mode 09 ECU name', () => {
  const name = 'ECM\x00-EngineControl';
  const b = [0x49, 0x0A, 0x01, ...ascii(name), 0];
  assert.deepEqual(D.parse09(b, 0x0A), ['ECM-EngineControl']);
});

test('mode 09 from raw CAN multi-frame and legacy lines', () => {
  const raw = R('013\r0:490401303445\r1:39303630323748\r2:45000000000000');
  assert.deepEqual(D.read09(raw, 0x04, true), ['04E906027HE']);
  // ne-CAN (ISO 9141/KWP): vsaka vrstica 49 04 <zaporedna št.> + 4 bajti
  const legacy = R('49040130344539\r49040230363032\r49040337484500\r49040400000000');
  assert.deepEqual(D.read09(legacy, 0x04, false), ['04E906027HE']);
  assert.deepEqual(D.read09('NO DATA', 0x04, true), []);
  assert.deepEqual(D.read09(R('4906011A2B3C4D'), 0x06, true), ['1A2B3C4D']);
});

// ---------- compareCalibration ----------

const insp = (calid, cvn) => ({ data: { deep: { calibration: { ecus: [{ id: '7E0', module: 'Motor', calids: [calid], cvns: [cvn] }] } } } });

test('compareCalibration: differs from most common', () => {
  const cur = { ecus: [{ id: '7E0', module: 'Motor', calids: ['04E906027XX'], cvns: ['DEADBEEF'] }] };
  const f = D.compareCalibration(cur, [insp('04E906027HE', '1A2B3C4D'), insp('04E906027HE', '1A2B3C4D'), insp('OTHER', '00000000')]);
  assert.equal(f.level, 'yellow');
  assert.match(f.title, /chiptuning/);
  assert.match(f.detail, /posodobitev/);
});

test('compareCalibration: same, too few, or no data', () => {
  const cur = { ecus: [{ id: '7E0', module: 'Motor', calids: ['04E906027HE'], cvns: ['1A2B3C4D'] }] };
  assert.equal(D.compareCalibration(cur, [insp('04E906027HE', '1A2B3C4D'), insp('04E906027HE', '1A2B3C4D')]), null);
  assert.equal(D.compareCalibration({ ecus: [{ id: '7E0', calids: ['X'], cvns: ['Y'] }] }, [insp('04E906027HE', '1A2B3C4D')]), null);
  assert.equal(D.compareCalibration(null, [insp('A', 'B'), insp('A', 'B')]), null);
  assert.equal(D.compareCalibration(cur, []), null);
  // tudi celoten pregled kot "current"
  const f = D.compareCalibration(insp('Z', 'Z'), [insp('A', 'B'), insp('A', 'B')]);
  assert.equal(f.level, 'yellow');
});

test('compareCalibration: only CVN differs', () => {
  const cur = { ecus: [{ id: '7E0', calids: ['04E906027HE'], cvns: ['FFFFFFFF'] }] };
  const f = D.compareCalibration(cur, [insp('04E906027HE', '1A2B3C4D'), insp('04E906027HE', '1A2B3C4D')]);
  assert.equal(f.level, 'yellow');
  assert.match(f.detail, /FFFFFFFF/);
});

// ---------- End-to-end z lažnim adapterjem ----------

// Lažni ELM327: sledi ATSH in odgovarja iz SIM tabele s ključi "GLAVA|UKAZ".
function fake(map) {
  let hdr = '7DF';
  const sent = [];
  return {
    sent,
    get header() { return hdr; },
    async send(cmd) {
      const c = cmd.replace(/\s+/g, '').toUpperCase();
      sent.push(c);
      if (c.startsWith('ATSH')) { hdr = c.slice(4); return 'OK\r\r>'; }
      if (c.startsWith('AT')) return 'OK\r\r>';
      const r = map[hdr + '|' + c] ?? map[c];
      return (r == null ? 'NO DATA' : r) + '\r\r>';
    },
  };
}

const ctxFor = (t, extra = {}) => Object.assign({
  send: c => t.send(c), isCan: true, protocol: '6', vin: 'WVWZZZAUZHW123456', make: 'Volkswagen', year: 2017,
  diesel: false, prompt: async () => {}, onStep: () => {}, cancelled: () => false,
}, extra);

const FORBIDDEN = /^(04|14|2E|31|11|27|28|85|10)|^ATPP|^ATWS|^ATZ/;

test('e2e healthy: no red/yellow, state restored', async () => {
  const t = fake(D.SIM.healthy);
  const r = await D.runDeepDiag(ctxFor(t));
  assert.deepEqual(r.findings.filter(f => f.level !== 'info'), []);
  assert.ok(r.data.modules.some(m => m.label === 'Airbag' && m.answered));
  assert.equal(r.data.misfire.length, 4);
  assert.equal(r.data.calibration.ecus[0].calids[0], '04E906027JT');
  const tail = t.sent.slice(-5);
  assert.ok(tail.includes('ATSH7DF') && tail.includes('ATCRA') && tail.includes('ATH0') && tail.includes('ATFCSM0'));
  assert.equal(t.header, '7DF');
  assert.ok(!t.sent.some(c => FORBIDDEN.test(c)), 'samo bralni ukazi');
});

test('e2e faulty: airbag, ABS, misfire cyl 3, freeze frame, calibration', async () => {
  const t = fake(D.SIM.faulty);
  const r = await D.runDeepDiag(ctxFor(t, { make: 'Škoda', vin: 'TMBJJ7NE8L0123456' }));
  const red = r.findings.filter(f => f.level === 'red').map(f => f.title).join(' | ');
  assert.match(red, /Airbag.*B1234.*shranjena/);
  assert.match(red, /ABS\/ESP.*C0035.*aktivna/);
  assert.match(red, /valj 3/);
  const yellow = r.findings.filter(f => f.level === 'yellow').map(f => f.title).join(' | ');
  assert.match(yellow, /Klima.*B1050/);
  assert.match(yellow, /Katalizator/);
  assert.ok(r.findings.some(f => f.level === 'info' && /P0303/.test(f.title) && /3200 vrt\/min, 110 km\/h, 92 °C/.test(f.detail)));
  assert.ok(r.findings.some(f => f.level === 'info' && /04E906027HE/.test(f.title + f.detail)));
  // armatura: najprej 7F 19 78, nato pravi odgovor
  assert.ok(r.data.modules.find(m => m.label === 'Armatura').answered);
  // karoserija: 7F 19 11 -> ne podpira
  const body = r.data.modules.find(m => m.label === 'Karoserija');
  assert.equal(body.nrc, 0x11);
  assert.equal(r.data.misfire.find(m => m.cyl === 3).ewma, 35);
  assert.equal(r.data.freezeFrame.dtc, 'P0303');
  assert.equal(t.header, '7DF');
  assert.ok(!t.sent.some(c => FORBIDDEN.test(c)));
});

test('e2e: header per module is set before 1902FF, flow control to request id', async () => {
  const t = fake(D.SIM.healthy);
  await D.runDeepDiag(ctxFor(t));
  const i = t.sent.indexOf('ATSH715');
  assert.ok(i >= 0);
  assert.deepEqual(t.sent.slice(i, i + 4), ['ATSH715', 'ATCRA77F', 'ATFCSH715', '1902FF']);
});

test('e2e non-CAN: skip UDS and mode 06 with info, no header changes', async () => {
  const t = fake({ '0202': '4202000000', '0904': 'NO DATA' });
  const r = await D.runDeepDiag(ctxFor(t, { isCan: false, protocol: '3' }));
  assert.ok(r.findings.some(f => f.level === 'info' && /CAN/.test(f.detail)));
  assert.ok(!t.sent.some(c => c.startsWith('ATSH') || c.startsWith('ATCRA') || c.startsWith('19')));
  assert.equal(r.findings.filter(f => f.level !== 'info').length, 0);
});

test('e2e: transport that throws or answers nothing never throws', async () => {
  const r = await D.runDeepDiag(ctxFor({ send: async () => { throw new Error('BLE'); } }));
  assert.ok(Array.isArray(r.findings));
  const r2 = await D.runDeepDiag(ctxFor(fake({})));
  assert.ok(r2.findings.some(f => /ni odgovoril/.test(f.title + f.detail)));
});

test('e2e: cancelled stops early but still restores', async () => {
  const t = fake(D.SIM.healthy);
  await D.runDeepDiag(ctxFor(t, { cancelled: () => true }));
  assert.ok(!t.sent.includes('1902FF'));
  assert.equal(t.header, '7DF');
});

test('simTransport mirrors SIM', async () => {
  const s = D.simTransport('faulty');
  await s.send('ATSH715');
  assert.match(await s.send('19 02 FF'), /^5902FF92341328/);
});
