// Preverjanja za razširitev po znamkah (node --test test-brands.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const B = require('./brands.js');

const near = (a, b, eps = 0.01) => assert.ok(a != null && Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const ev = (f, bytes) => B.evalFormula(f, bytes);

// ---------- Formule ----------

test('formule: nepredznačena cela števila in skaliranje', () => {
  assert.equal(ev('u24', [0x01, 0xE2, 0x40]), 123456);           // VAG 295A / 2203 km
  assert.equal(ev('u16 * 10', [0x30, 0x39]), 123450);            // VAG PQ35 2203 (×10 km)
  assert.equal(ev('u32 / 10', [0x00, 0x12, 0xD6, 0x44]), 123450);// VAG 3841 menjalnik
  assert.equal(ev('u32le / 10', [0x44, 0xD6, 0x12, 0x00]), 123450);
  assert.equal(ev('u32 * 8', [0x00, 0x00, 0x3C, 0x3A]), 123344);// BMW DA23
  assert.equal(ev('u8', [0x05]), 5);
  assert.equal(ev('u8 - 40', [0x6E]), 70);                       // 2104 DSG
  assert.equal(ev('u8 - 58', [0x93]), 89);                       // 202F olje (armatura)
  near(ev('u16 / 1000 + 4', [0x21, 0x98]), 12.6);                // 2A07 V
  near(ev('u8 / 10 + 9', [0x23]), 12.5);                         // 2A10 V v mirovanju
  near(ev('u16 / 10 - 273.1', [0x0D, 0xFD]), 85.0);              // 11BE olje °C
  near(ev('u16 * 78.125 / 10000', [0x23, 0x00]), 70);            // 1ABF meja pepela
  near(ev('u16 * 127.998 / 65535', [0x05, 0x00]), 2.5);          // 1AC3 ure
  near(ev('u32 * 0.0011921 / 10000', [0x09, 0x00, 0x00, 0x00]), 18.0); // 1ABD pepel g
  near(ev('u8 * 3 / 4 - 48', [0x5C]), 21);                       // BMW 5854 °C
});

test('formule: predznak in odmik bajta', () => {
  near(ev('s16 / 100', [0xFF, 0xF6]), -0.1);
  near(ev('s16 / 100', [0x03, 0x52]), 8.5);
  near(ev('s16 / 100', [0x80, 0x00]), -327.68);
  near(ev('s16 / 10', [0x00, 0xC8]), 20.0);
  assert.equal(ev('u24@1', [0x3C, 0x01, 0xE2, 0x3F]), 123455);   // 2A0A km za bajtom temperature
  near(ev('u16@2 / 4000 + 6', [0x00, 0xC8, 0x65, 0x90]), 12.5);  // BMW 402B napetost
  near(ev('u16@4 / 12.5 - 200', [0, 0, 0, 0, 0x09, 0xAB]), -2.0);// BMW 402B tok
  assert.equal(ev('u32@1', [0x00, 0x00, 0x01, 0xD4, 0xC0]), 120000);
});

test('formule: prekratek odgovor in napačen zapis', () => {
  assert.equal(ev('u24', [0x01, 0xE2]), null);
  assert.equal(ev('u16@2', [0x01, 0x02, 0x03]), null);
  assert.equal(ev('u8', []), null);
  assert.equal(ev('u8', null), null);
  assert.throws(() => B.parseFormula('x16 / 2'));
  assert.throws(() => B.parseFormula('u16 /'));
  assert.throws(() => B.parseFormula('u16 % 3'));
  assert.throws(() => B.parseFormula('u12'));
});

// ---------- Odgovori UDS ----------

test('UDS 0x62: enookvirni pozitiven odgovor', () => {
  const r = B.parseUds('62295A01E240\r\r>', '295A');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.bytes, [0x01, 0xE2, 0x40]);
  assert.deepEqual(B.parseUds('62 29 5A 01 E2 40 \r>', '295a').bytes, [0x01, 0xE2, 0x40]);
});

test('UDS 0x62: večokvirni odgovor (ISO-TP) z dolžino in polnilom', () => {
  // 0x0C = 12 bajtov: 62 18 21 + 9 podatkovnih; zadnji okvir ima polnilo AA
  const raw = '00C\r0: 62 18 21 00 00 01\r1: D4 C0 00 01 86 A0 AA\r\r>';
  const r = B.parseUds(raw, '1821');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.bytes, [0x00, 0x00, 0x01, 0xD4, 0xC0, 0x00, 0x01, 0x86, 0xA0]);
  assert.equal(ev('u32@1', r.bytes), 120000);
  assert.equal(ev('u32@5', r.bytes), 100000);
});

test('UDS 0x7F: negativni odgovori', () => {
  let r = B.parseUds('7F2231\r>', '1ABE');
  assert.equal(r.status, 'nrc'); assert.equal(r.nrc, 0x31); assert.equal(r.nrcName, 'requestOutOfRange');
  r = B.parseUds('7F 22 22', '1ABE');
  assert.equal(r.nrc, 0x22); assert.equal(r.nrcName, 'conditionsNotCorrect');
  r = B.parseUds('7F2211', '1ABE');
  assert.equal(r.nrc, 0x11); assert.equal(r.nrcName, 'serviceNotSupported');
  r = B.parseUds('7F227F', '1ABE');
  assert.equal(r.nrc, 0x7F); assert.equal(r.nrcName, 'serviceNotSupportedInActiveSession');
  assert.ok(B.needsOtherSession(r));
  assert.ok(!B.needsOtherSession(B.parseUds('7F2222', '1ABE')));
});

test('UDS: "response pending" (0x78) in nato pravi odgovor', () => {
  const r = B.parseUds('7F2278\r62295A01E240\r>', '295A');
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.bytes, [0x01, 0xE2, 0x40]);
  assert.equal(B.parseUds('7F2278\r>', '295A').status, 'nodata');
});

test('UDS: NO DATA, ?, prazno, napačen DID, liha dolžina, BMW razširjeni naslov', () => {
  for (const raw of ['NO DATA\r>', '?\r>', '', null, 'CAN ERROR\r>', 'BUFFER FULL\r>', 'STOPPED\r>']) {
    assert.equal(B.parseUds(raw, '295A').status, 'nodata', String(raw));
  }
  assert.equal(B.parseUds('62295B01E240', '295A').status, 'invalid');
  const odd = B.parseUds('62295A01E24', '295A');      // liho število znakov: zadnji pol-bajt zavržen
  assert.equal(odd.status, 'ok');
  assert.deepEqual(odd.bytes, [0x01, 0xE2]);
  assert.equal(ev('u24', odd.bytes), null);
  // odgovor z bajtom razširjenega naslova F1 pred podatki
  assert.deepEqual(B.parseUds('F1 62 55 8E 00 01 E2 40', '558E').bytes, [0x00, 0x01, 0xE2, 0x40]);
});

// ---------- Tabela ----------

test('tabela identifikatorjev: obvezna polja, viri, formule', () => {
  assert.ok(B.IDENTIFIERS.length > 30);
  for (const r of B.IDENTIFIERS) {
    for (const k of ['brand', 'module', 'reqId', 'resId', 'did', 'key', 'name', 'slovenianName', 'formula', 'unit', 'source', 'confidence']) {
      assert.ok(r[k] != null && r[k] !== '', `${r.did} ${k}`);
    }
    assert.match(r.did, /^[0-9A-F]{4}$/);
    assert.match(r.reqId, /^[0-9A-F]{3}$/);
    assert.match(r.resId, /^[0-9A-F]{3}$/);
    assert.ok(['high', 'medium', 'low'].includes(r.confidence), r.did);
    assert.ok(r.source.split(' ').every(s => s.startsWith('https://')), r.did);
    assert.doesNotThrow(() => B.parseFormula(r.formula), r.formula);
  }
});

test('preprost simulator: isti ukaz ne odgovarja dvema krmilnikoma različno', () => {
  for (const sc of ['healthy', 'faulty']) {
    const seen = {};
    for (const [hdr, map] of Object.entries(B.SIM_BY_HEADER[sc])) {
      for (const cmd of Object.keys(map)) {
        assert.ok(!seen[cmd] || seen[cmd] === hdr, `${sc} ${cmd} v ${seen[cmd]} in ${hdr}`);
        seen[cmd] = hdr;
      }
    }
    assert.ok(Object.keys(B.SIM[sc]).length > 10);
    for (const k of Object.keys(B.SIM[sc])) assert.match(k, /^22[0-9A-F]{4}$/);
  }
});

test('izbira profila po znamki', () => {
  for (const m of ['Volkswagen', 'Audi', 'Škoda', 'Seat']) assert.equal(B.profileFor(m), 'VAG');
  for (const m of ['BMW', 'Mini']) assert.equal(B.profileFor(m), 'BMW');
  for (const m of ['Renault', 'Ford', 'Mercedes-Benz', undefined, 'Neznana znamka']) assert.equal(B.profileFor(m), null);
});

// ---------- Ocena ----------

const val = (value, confidence = 'medium') => ({ value, confidence });

test('kilometri: neujemanje med krmilniki je rdeče, nizko zaupanje le rumeno', () => {
  let f = B.odometerFindings({ engine: val(187400), cluster: val(98000) }, null, {});
  assert.ok(f.some(x => x.level === 'red' && x.title.startsWith('Kilometri v krmilnikih se ne ujemajo')));
  f = B.odometerFindings({ engine: val(123456), cluster: val(123460), gearbox: val(123450) }, null, {});
  assert.ok(!f.some(x => x.level !== 'info'));
  f = B.odometerFindings({ engine: val(123456), cluster: val(123460) }, 110000, {});
  assert.ok(f.some(x => x.level === 'red'), 'ročni vnos se mora primerjati');
  f = B.odometerFindings({ engine: val(123456), gearboxLow: val(150000, 'low') }, null, {});
  assert.ok(!f.some(x => x.level === 'red'));
  assert.ok(f.some(x => x.level === 'yellow'));
  // kilometri dogodka v ABS višji od števca
  f = B.odometerFindings({ cluster: val(98000) }, null, { absBrakeDry: val(186900, 'low') });
  assert.ok(f.some(x => x.level === 'yellow' && /ABS/.test(x.title)));
});

test('DPF: saje blizu meje rumeno, pepel blizu meje rdeče, zdrav filter brez opozoril', () => {
  let f = B.dpfFindings({ sootCalc: 31.5, ash: 66, ashLimit: 70, kmSinceRegen: 410 });
  assert.ok(f.some(x => x.level === 'yellow' && /saj/.test(x.title) && /31,5 g/.test(x.title)));
  assert.ok(f.some(x => x.level === 'red' && /pepel/i.test(x.title) && /66,0 g/.test(x.title)));
  f = B.dpfFindings({ sootCalc: 9.2, sootMeas: 8.5, ash: 18, ashLimit: 70 });
  assert.ok(!f.some(x => x.level !== 'info'));
  f = B.dpfFindings({ sootMeas: 45 });
  assert.ok(f.some(x => x.level === 'red'));
  f = B.dpfFindings({ ash: 52 }); // brez meje iz krmilnika: privzeta 70 g
  assert.ok(f.some(x => x.level === 'yellow'));
  f = B.dpfFindings({});
  assert.ok(f.length === 1 && f[0].level === 'info');
});

test('injektorji, servis, akumulator', () => {
  let f = B.injectorFindings({ cyl1: 0.05, cyl2: -0.1, cyl3: 2.6, cyl4: 0.1 }, 88);
  assert.ok(f.some(x => x.level === 'yellow' && /valj 3/.test(x.title) && /2,6/.test(x.title)));
  f = B.injectorFindings({ cyl1: 0.05, cyl2: -2.4 }, 40);   // hladen motor: le opomba
  assert.ok(!f.some(x => x.level === 'yellow'));
  f = B.serviceFindings({ oilKmSince: 16200, oilKmInterval: 15000, oilDaysSince: 100, oilDaysInterval: 365 });
  assert.ok(f.some(x => x.level === 'yellow' && /zamuja/.test(x.title) && /1\.200 km/.test(x.title)));
  f = B.serviceFindings({ oilKmSince: 5000, oilKmInterval: 15000, oilDaysSince: 120, oilDaysInterval: 365 });
  assert.ok(!f.some(x => x.level !== 'info'));
  f = B.batteryFindingsVag({ soc: 42 });
  assert.ok(f.some(x => x.level === 'yellow' && /42 %/.test(x.title)));
  assert.ok(!B.batteryFindingsVag({ soc: 82 }).some(x => x.level !== 'info'));
});

// ---------- Od začetka do konca ----------

// Majhen lažni adapter: sledi ATSH / ATCEA in odgovarja po glavi.
function fakeTransport(byHeader) {
  const sent = [];
  let hdr = '7DF', ext = null;
  return {
    sent,
    async send(cmd) {
      sent.push(cmd);
      const c = cmd.replace(/\s+/g, '').toUpperCase();
      if (c.startsWith('ATSH')) { hdr = c.slice(4); return 'OK\r\r>'; }
      if (c === 'ATCEA') { ext = null; return 'OK\r\r>'; }
      if (c.startsWith('ATCEA')) { ext = c.slice(5); return 'OK\r\r>'; }
      if (c.startsWith('AT')) return 'OK\r\r>';
      const map = byHeader[ext ? hdr + ':' + ext : hdr] || {};
      return (map[c] || 'NO DATA') + '\r\r>';
    },
  };
}

const FORBIDDEN = /^(04|10|11|14|27|28|2E|31|3B|85)/;

function checkSafeAndRestored(sent) {
  for (const c of sent) {
    if (c.startsWith('AT')) continue;
    assert.match(c, /^22[0-9A-F]{4}$/, 'samo branje 0x22: ' + c);
    assert.ok(!FORBIDDEN.test(c), c);
  }
  const tail = sent.slice(-6);
  for (const c of ['ATFCSM0', 'ATCRA', 'ATSH7DF', 'ATH0']) assert.ok(tail.includes(c), 'obnovi ' + c);
  assert.ok(sent.lastIndexOf('ATSH7DF') > sent.lastIndexOf('ATSH7E0'));
}

const ctxFor = (t, extra) => Object.assign({
  send: t.send, isCan: true, protocol: '6', vin: 'WVWZZZAUZHW123456', make: 'Volkswagen', year: 2017,
  diesel: true, prompt: async () => {}, onStep: () => {}, cancelled: () => false,
}, extra);

test('E2E VAG dizel, zdrav: brez rdečih/rumenih, vrednosti prebrane', async () => {
  const t = fakeTransport(B.SIM_BY_HEADER.healthy);
  const r = await B.runBrandChecks(ctxFor(t));
  const bad = r.findings.filter(f => f.level !== 'info');
  assert.deepEqual(bad, []);
  assert.equal(r.data.profile, 'VAG');
  assert.equal(r.data.odometers.engine.value, 123456);
  assert.equal(r.data.odometers.cluster.value, 123456);
  assert.equal(r.data.odometers.gearbox.value, 123450);
  near(r.data.dpf.sootCalc, 9.2);
  near(r.data.dpf.ash, 18.0);
  near(r.data.temps.engineOil, 85.0);
  assert.equal(r.data.service.oilKmLeft, 10000);
  assert.equal(r.data.battery.soc, 82);
  assert.ok(r.data.unavailable.some(u => u.did === '1AC3' && u.reason === 'requestOutOfRange'));
  checkSafeAndRestored(t.sent);
  JSON.parse(JSON.stringify(r.data)); // čisti JSON
});

test('E2E VAG dizel, okvara: DPF saje, pepel, kilometri', async () => {
  const t = fakeTransport(B.SIM_BY_HEADER.faulty);
  const r = await B.runBrandChecks(ctxFor(t, { odoManual: 98000 }));
  const t1 = r.findings.map(f => f.level + ': ' + f.title).join('\n');
  assert.ok(r.findings.some(f => f.level === 'red' && f.title.startsWith('Kilometri v krmilnikih se ne ujemajo')), t1);
  assert.ok(r.findings.some(f => f.level === 'yellow' && /saj/.test(f.title)), t1);
  assert.ok(r.findings.some(f => f.level === 'red' && /pepel/i.test(f.title)), t1);
  assert.ok(r.findings.some(f => /ABS/.test(f.title)), t1);
  assert.equal(r.findings[0].level, 'red');
  checkSafeAndRestored(t.sent);
});

test('E2E BMW: registracija akumulatorja in kilometri', async () => {
  const t = fakeTransport(B.SIM_BY_HEADER.bmw);
  const r = await B.runBrandChecks(ctxFor(t, { make: 'BMW', vin: 'WBA8E9C50GK123456', diesel: null }));
  assert.equal(r.data.profile, 'BMW');
  assert.equal(r.data.odometers.engine.value, 123456);
  assert.equal(r.data.battery.installKm, 110000);
  assert.ok(r.findings.some(f => f.level === 'info' && /akumulator/i.test(f.title) && /110\.000 km/.test(f.title)));
  assert.ok(!r.findings.some(f => f.level === 'red'));
  assert.ok(t.sent.includes('ATCEA12') && t.sent.includes('ATCEA'));
  assert.ok(t.sent.includes('ATFCSD12300000'));
  checkSafeAndRestored(t.sent);
});

test('druge znamke, ne-CAN, preklic', async () => {
  let t = fakeTransport({});
  let r = await B.runBrandChecks(ctxFor(t, { make: 'Renault' }));
  assert.deepEqual(r.data, {});
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].level, 'info');
  assert.equal(r.findings[0].title, 'Globlji podatki za to znamko še niso podprti');
  assert.equal(t.sent.length, 0);

  t = fakeTransport({});
  r = await B.runBrandChecks(ctxFor(t, { isCan: false, protocol: '3' }));
  assert.equal(t.sent.length, 0);
  assert.equal(r.findings[0].level, 'info');

  t = fakeTransport(B.SIM_BY_HEADER.healthy);
  let n = 0;
  r = await B.runBrandChecks(ctxFor(t, { cancelled: () => ++n > 3 }));
  assert.ok(t.sent.filter(c => c.startsWith('22')).length <= 3);
  checkSafeAndRestored(t.sent);
});

test('vozilo ne odgovarja: brez napak, opomba', async () => {
  const t = fakeTransport({});
  const r = await B.runBrandChecks(ctxFor(t));
  assert.ok(r.findings.every(f => f.level === 'info'));
  assert.ok(r.findings.some(f => /niso odgovorili/.test(f.title)));
  checkSafeAndRestored(t.sent);
});

test('transport, ki vrže napako, ne podre preverjanja', async () => {
  const r = await B.runBrandChecks(ctxFor({ send: async () => { throw new Error('timeout'); } }));
  assert.ok(Array.isArray(r.findings));
});

test('simTransport: tovarna za simulator', async () => {
  const s = B.simTransport('faulty');
  await s.send('ATSH714');
  assert.match(await s.send('22 22 03'), /^622203/);
  await s.send('ATSH7E0');
  assert.match(await s.send('222203'), /NO DATA/);
});
