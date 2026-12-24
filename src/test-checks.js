// Testi za checks.js (vodeni testi pri stoječem avtu). Zagon: node --test test-checks.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./checks.js');

const levels = fs => fs.map(f => f.level);
const hasLevel = (fs, lvl, re) => fs.some(f => f.level === lvl && (!re || re.test(f.title + ' ' + f.detail)));
const noRedYellow = fs => fs.filter(f => f.level === 'red' || f.level === 'yellow');

// ---------- dekodiranje ----------
test('decodePid: MAF, O2, fuel system status, rpm, NO DATA', () => {
  assert.equal(C.decodePid('41100190\r\r>', 0x10), 4);          // 0x0190/100 = 4,00 g/s
  assert.deepEqual(C.decodePid('4114 5A 80\r>', 0x14), { volts: 0.45, trim: 0 });
  assert.deepEqual(C.decodePid('41145AFF', 0x14), { volts: 0.45, trim: null }); // FF = senzor ne vpliva na trim
  assert.equal(C.decodePid('41030200', 0x03), 2);
  assert.equal(C.decodePid('410C0C80', 0x0C), 800);
  assert.equal(C.decodePid('NO DATA\r\r>', 0x10), null);
  assert.equal(C.decodePid('?\r>', 0x0C), null);
  assert.equal(C.decodePid('', 0x14), null);
  assert.equal(C.decodePid('411001', 0x10), null);               // prekratek odgovor
  assert.equal(C.decodePid('SEARCHING...\r410C1F40\r>', 0x0C), 2000);
  // odgovor dveh ECU-jev (motor + menjalnik): vzame prvega z ustreznim PID-om
  assert.equal(C.decodePid('410C0C80\r410C0000\r>', 0x0C), 800);
});

// ---------- rpmStats ----------
test('rpmStats: empty, single, normal', () => {
  assert.equal(C.rpmStats([]), null);
  assert.equal(C.rpmStats(null), null);
  assert.equal(C.rpmStats([null, undefined]), null);
  const one = C.rpmStats([800]);
  assert.equal(one.n, 1); assert.equal(one.mean, 800); assert.equal(one.std, 0); assert.equal(one.maxDev, 0);
  const s = C.rpmStats([780, 800, 820, 800]);
  assert.equal(s.mean, 800); assert.equal(s.min, 780); assert.equal(s.max, 820); assert.equal(s.maxDev, 20);
  assert.ok(Math.abs(s.std - 14.1) < 0.1);
  // sprejme tudi {t, rpm}
  assert.equal(C.rpmStats([{ t: 0, rpm: 700 }, { t: 1, rpm: 900 }]).mean, 800);
});

test('idleFindings: steady ok, nervous yellow, cold softened to info, no data info', () => {
  assert.deepEqual(noRedYellow(C.idleFindings({ stats: C.rpmStats([800, 805, 795, 800]), coolant: 88 })), []);
  const nerv = C.idleFindings({ stats: C.rpmStats([800, 850, 760, 640, 820, 790]), coolant: 88 });
  assert.ok(hasLevel(nerv, 'yellow', /nemiren/));
  const cold = C.idleFindings({ stats: C.rpmStats([800, 850, 760, 640, 820, 790]), coolant: 40 });
  assert.deepEqual(noRedYellow(cold), []);
  assert.ok(hasLevel(cold, 'info', /hlad/i));
  assert.ok(hasLevel(C.idleFindings({ stats: null, coolant: null }), 'info'));
});

// ---------- analyseCrank ----------
function crankSamples({ rest = 12.6, min = 10.4, plateau = 10.8, crankMs = 1000, run = 14.2, dt = 100, startDelay = 500, noStart = false, rpmSupported = true }) {
  const volts = [], rpms = [];
  const crankAt = startDelay, runAt = crankAt + crankMs;
  for (let t = 0; t <= runAt + 11000; t += dt) {
    let v, r;
    if (t < crankAt) { v = rest; r = 0; }
    else if (noStart || t < runAt) { v = t < crankAt + dt * 1.5 ? min : plateau; r = 200; }
    else { v = run; r = 850; }
    volts.push({ t, v });
    if (rpmSupported) rpms.push({ t: t + 50, rpm: r });
    if (noStart && t > crankAt + 3000) { // nehal vrteti zaganjalnik
      volts.push({ t: t + 1, v: rest - 0.2 }); break;
    }
  }
  return { restV: rest, volts, rpms };
}

test('analyseCrank: empty samples', () => {
  const a = C.analyseCrank({ volts: [], rpms: [] });
  assert.equal(a.started, false); assert.equal(a.minV, null); assert.equal(a.crankMs, null);
  const b = C.analyseCrank({});
  assert.equal(b.started, false);
});

test('analyseCrank: healthy start', () => {
  const a = C.analyseCrank(crankSamples({}));
  assert.equal(a.started, true);
  assert.equal(a.restV, 12.6);
  assert.equal(a.minV, 10.4);
  assert.ok(a.crankMs >= 900 && a.crankMs <= 1200, 'crankMs ' + a.crankMs);
  assert.equal(a.afterV, 14.2);
  assert.deepEqual(noRedYellow(C.crankFindings(a)), []);
});

test('analyseCrank: weak battery & long crank', () => {
  const a = C.analyseCrank(crankSamples({ rest: 12.3, min: 9.2, plateau: 9.6, crankMs: 3000, run: 14.0 }));
  assert.equal(a.minV, 9.2);
  assert.ok(a.crankMs >= 2900 && a.crankMs <= 3200);
  const f = C.crankFindings(a);
  assert.ok(hasLevel(f, 'red', /9,2 V/));
  assert.ok(hasLevel(f, 'yellow', /3,\d s/));
});

test('crankFindings thresholds: 9,8 V yellow, resting 12,0 yellow', () => {
  const f = C.crankFindings({ started: true, restV: 12.0, minV: 9.8, crankMs: 800, afterV: 14 });
  assert.ok(hasLevel(f, 'yellow', /9,8 V/));
  assert.ok(hasLevel(f, 'yellow', /12,0 V/));
  assert.ok(!hasLevel(f, 'red'));
  assert.deepEqual(noRedYellow(C.crankFindings({ started: true, restV: 12.5, minV: 10.0, crankMs: 2500, afterV: 14 })), []);
});

test('analyseCrank: no start', () => {
  const a = C.analyseCrank(crankSamples({ noStart: true }));
  assert.equal(a.started, false);
  assert.ok(a.crankDetected);
  const f = C.crankFindings(a);
  assert.ok(hasLevel(f, 'info', /ni zagnal/));
});

test('analyseCrank: RPM unsupported -> start detected from charging voltage', () => {
  const a = C.analyseCrank(crankSamples({ rpmSupported: false }));
  assert.equal(a.started, true);
  assert.equal(a.rpmSupported, false);
  assert.ok(a.crankMs >= 900 && a.crankMs <= 1300, 'crankMs ' + a.crankMs);
});

test('analyseCrank: diesel glow-plug pre-load does not count as cranking', () => {
  const s = crankSamples({ min: 10.2, plateau: 10.6, crankMs: 1200, startDelay: 3000 });
  // svečke za predgretje: 12,0 V od 500 ms do začetka zaganjanja
  s.volts.forEach(p => { if (p.t >= 500 && p.t < 3000) p.v = 12.0; });
  const a = C.analyseCrank(s);
  assert.ok(a.crankMs >= 1100 && a.crankMs <= 1400, 'crankMs ' + a.crankMs);
});

test('downsample keeps the minimum and caps length', () => {
  const pts = Array.from({ length: 1000 }, (_, i) => ({ t: i * 10, v: i === 637 ? 9.1 : 12 }));
  const d = C.downsample(pts, 200);
  assert.ok(d.length <= 200);
  assert.ok(d.some(p => p.v === 9.1));
  assert.deepEqual(C.downsample([], 200), []);
});

// ---------- obremenitev / alternator ----------
test('loadFindings', () => {
  assert.deepEqual(noRedYellow(C.loadFindings(C.analyseLoad({ volts: [14.2, 14.2], rpms: [790, 800] }, { volts: [14.0], rpms: [770] }))), []);
  const weak = C.loadFindings(C.analyseLoad({ volts: [14.0], rpms: [790] }, { volts: [12.8], rpms: [780] }));
  assert.ok(hasLevel(weak, 'yellow', /alternator morda šibak/));
  assert.ok(hasLevel(C.loadFindings(C.analyseLoad({ volts: [15.3], rpms: [800] }, { volts: [15.2], rpms: [800] })), 'red', /15,3 V/));
  assert.ok(hasLevel(C.loadFindings(C.analyseLoad({ volts: [13.0], rpms: [800] }, { volts: [13.0], rpms: [800] })), 'yellow', /13,0 V/));
  const rpmDrop = C.loadFindings(C.analyseLoad({ volts: [14.1], rpms: [800] }, { volts: [14.0], rpms: [620] }));
  assert.ok(hasLevel(rpmDrop, 'yellow', /obrati/i));
  assert.ok(hasLevel(C.loadFindings(C.analyseLoad({ volts: [14.1], rpms: [650] }, { volts: [14.0], rpms: [580] })), 'yellow', /580/));
  // brez podatkov: ne vrže napake
  const empty = C.analyseLoad({ volts: [], rpms: [] }, { volts: [], rpms: [] });
  assert.ok(hasLevel(C.loadFindings(empty), 'info'));
});

// ---------- korekcije goriva ----------
const T = (stft, ltft, stft2 = null, ltft2 = null) => ({ stft, ltft, stft2, ltft2 });

test('analyseTrims: normal', () => {
  const a = C.analyseTrims(T(1, 2), T(0, 1.5));
  assert.equal(a.pattern, 'ok');
  assert.deepEqual(noRedYellow(C.trimFindings(a)), []);
});

test('analyseTrims: vacuum leak (high at idle, normal at 2500)', () => {
  const a = C.analyseTrims(T(4, 10), T(-8, 10));
  assert.equal(a.pattern, 'vacuumLeak');
  assert.equal(a.idleTotal, 14);
  assert.ok(hasLevel(C.trimFindings(a), 'yellow', /zrak/i));
});

test('analyseTrims: lean at both -> fuel delivery / MAF, red when large', () => {
  assert.equal(C.analyseTrims(T(5, 9), T(4, 9)).pattern, 'leanBoth');
  assert.ok(hasLevel(C.trimFindings(C.analyseTrims(T(5, 9), T(4, 9))), 'yellow'));
  assert.ok(hasLevel(C.trimFindings(C.analyseTrims(T(8, 16), T(8, 17))), 'red', /\+2\d/));
});

test('analyseTrims: rich (negative)', () => {
  const a = C.analyseTrims(T(-5, -9), T(-4, -8));
  assert.equal(a.pattern, 'rich');
  assert.ok(hasLevel(C.trimFindings(a), 'yellow', /bogat|vbrizg/i));
  assert.ok(hasLevel(C.trimFindings(C.analyseTrims(T(-10, -15), T(-9, -12))), 'red'));
});

test('analyseTrims: bank 2 is the worse bank', () => {
  const a = C.analyseTrims(T(0, 1, 5, 10), T(0, 1, -6, 9));
  assert.equal(a.pattern, 'vacuumLeak');
  assert.equal(a.bank, 2);
});

test('analyseTrims: unsupported / missing 2500 data', () => {
  const none = C.analyseTrims(T(null, null), T(null, null));
  assert.equal(none.pattern, 'unsupported');
  assert.ok(hasLevel(C.trimFindings(none), 'info'));
  const idleOnly = C.analyseTrims(T(4, 10), null);
  assert.equal(idleOnly.pattern, 'leanIdle');
  assert.ok(hasLevel(C.trimFindings(idleOnly), 'yellow'));
  assert.equal(C.analyseTrims(null, null).pattern, 'unsupported');
});

test('avgTrims', () => {
  assert.deepEqual(C.avgTrims([{ stft: 1, ltft: 2 }, { stft: 3, ltft: 2 }]), { stft: 2, ltft: 2, stft2: null, ltft2: null });
  assert.deepEqual(C.avgTrims([]), { stft: null, ltft: null, stft2: null, ltft2: null });
});

// ---------- MAF ----------
test('mafFindings', () => {
  assert.deepEqual(C.mafFindings(2.1, 2.0, false).filter(f => f.level !== 'info'), []);
  assert.ok(hasLevel(C.mafFindings(1.2, 2.0, false), 'yellow', /MAF/));
  assert.deepEqual(C.mafFindings(1.2, null, false).filter(f => f.level !== 'info'), []); // brez prostornine ne sodimo
  assert.deepEqual(C.mafFindings(1.2, 2.0, true).filter(f => f.level !== 'info'), []);   // dizel: ne velja
  assert.deepEqual(C.mafFindings(null, 2.0, false), []);
});

// ---------- lambda sonda ----------
test('countO2Switches: empty, flat, switching, hysteresis', () => {
  assert.equal(C.countO2Switches([]).switches, 0);
  assert.equal(C.countO2Switches([]).durationMs, 0);
  const flat = Array.from({ length: 50 }, (_, i) => ({ t: i * 200, v: 0.1 }));
  assert.equal(C.countO2Switches(flat).switches, 0);
  const sw = Array.from({ length: 50 }, (_, i) => ({ t: i * 200, v: i % 4 < 2 ? 0.15 : 0.8 }));
  const r = C.countO2Switches(sw);
  assert.equal(r.switches, 24);
  assert.ok(Math.abs(r.durationMs - 9800) < 1);
  assert.ok(r.per10s > 20);
  // šum okoli 0,45 V ne šteje kot preklop
  const noise = Array.from({ length: 50 }, (_, i) => ({ t: i * 200, v: i % 2 ? 0.43 : 0.5 }));
  assert.equal(C.countO2Switches(noise).switches, 0);
  // vrzeli > 1 s se ne štejejo v trajanje
  const gap = [{ t: 0, v: 0.1 }, { t: 200, v: 0.8 }, { t: 5000, v: 0.1 }, { t: 5200, v: 0.8 }];
  assert.equal(C.countO2Switches(gap).durationMs, 400);
});

test('o2Findings', () => {
  const lazy = C.countO2Switches(Array.from({ length: 60 }, (_, i) => ({ t: i * 200, v: i < 30 ? 0.7 : 0.75 })));
  assert.ok(hasLevel(C.o2Findings(lazy), 'yellow', /lambda/i));
  const good = C.countO2Switches(Array.from({ length: 60 }, (_, i) => ({ t: i * 200, v: i % 4 < 2 ? 0.15 : 0.8 })));
  assert.deepEqual(noRedYellow(C.o2Findings(good)), []);
  const short = C.countO2Switches([{ t: 0, v: 0.7 }, { t: 200, v: 0.7 }]);
  assert.ok(hasLevel(C.o2Findings(short), 'info'));
});

// ---------- celotni potek s simulatorjem ----------
const FAST = { crankTimeoutMs: 10000, afterStartMs: 10000, chargeMeasureMs: 3000, loadSettleMs: 10000, idleTrimMs: 5000, rpmHoldMs: 30000, rpmHoldMaxMs: 60000, idleMs: 20000, settleMs: 3000, pollMs: 0 };

function ctxFor(scenario, extra = {}) {
  const sim = C.simTransport(scenario);
  const prompts = [], steps = [];
  return {
    sim, prompts, steps,
    ctx: Object.assign({
      send: sim.send, now: sim.now, sleep: sim.sleep, isCan: true, protocol: '6', diesel: false, make: 'Volkswagen',
      displacementL: 1.4, timing: FAST,
      prompt: async t => { prompts.push(t); sim.prompt(t); },
      onStep: t => steps.push(t), cancelled: () => false,
    }, extra),
  };
}

test('e2e healthy: no red/yellow, all four tests ran', async () => {
  const { ctx, prompts, steps, sim } = ctxFor('healthy');
  const t0 = Date.now();
  const r = await C.runAllChecks(ctx);
  assert.ok(Date.now() - t0 < 3000, 'runs fast with virtual clock');
  assert.deepEqual(noRedYellow(r.findings), [], JSON.stringify(r.findings, null, 1));
  for (const k of ['crankTest', 'loadTest', 'rpm2500Test', 'idleStabilityTest']) assert.ok(r.data[k], k);
  assert.equal(r.data.crankTest.started, true);
  assert.ok(r.data.crankTest.curve.length > 10 && r.data.crankTest.curve.length <= 300);
  assert.ok(prompts.some(p => /Zaženi motor zdaj/.test(p)));
  assert.ok(prompts.some(p => /2500/.test(p)));
  assert.ok(steps.some(s => /^Obrati: \d+ – drži/.test(s)));
  assert.ok(r.data.rpm2500Test.o2.switches >= 3);
  assert.ok(r.data.rpm2500Test.inBandMs >= 30000);
  // nikoli ne pošlje ukazov za pisanje / brisanje
  assert.ok(!sim.log.some(c => /^04$|^14|^2E|^31|^11|^27|^28|^85|^ATPP/.test(c)), sim.log.filter(c => !/^01|^ATRV/.test(c)).join(','));
});

test('e2e faulty: expected findings', async () => {
  const { ctx } = ctxFor('faulty');
  const r = await C.runAllChecks(ctx);
  const f = r.findings;
  assert.ok(hasLevel(f, 'red', /9,2 V/), JSON.stringify(f, null, 1));
  assert.ok(hasLevel(f, 'yellow', /zagan/i));
  assert.ok(hasLevel(f, 'yellow', /alternator morda šibak/));
  assert.ok(hasLevel(f, 'yellow', /zrak/i));
  assert.ok(hasLevel(f, 'yellow', /nemiren/));
  assert.ok(Math.abs(r.data.rpm2500Test.trims.idleTotal - 14) < 2.5, 'idle total ' + r.data.rpm2500Test.trims.idleTotal);
  assert.equal(r.data.rpm2500Test.trims.pattern, 'vacuumLeak');
});

test('crankTest: engine already running -> skipped with info', async () => {
  const { ctx, sim } = ctxFor('healthy');
  sim.setRunning(true);
  const r = await C.crankTest(ctx);
  assert.equal(r.data.skipped, 'running');
  assert.ok(hasLevel(r.findings, 'info'));
});

test('crankTest: no start within 10 s -> info and runAllChecks stops', async () => {
  const { ctx } = ctxFor('noStart');
  const r = await C.runAllChecks(ctx);
  assert.equal(r.data.crankTest.started, false);
  assert.ok(hasLevel(r.findings, 'info', /ni zagnal/));
  assert.equal(r.data.loadTest, undefined);
});

test('tests on a dead adapter (everything NO DATA) do not throw', async () => {
  const send = async () => 'NO DATA\r\r>';
  let t = 0;
  const ctx = { send, now: () => t, sleep: async ms => { t += ms; }, prompt: async () => { t += 100; }, onStep() {}, cancelled: () => false, timing: FAST };
  const origSend = ctx.send; ctx.send = async c => { t += 50; return origSend(c); };
  for (const fn of [C.crankTest, C.loadTest, C.rpm2500Test, C.idleStabilityTest]) {
    const r = await fn(ctx);
    assert.ok(r && r.data && Array.isArray(r.findings));
    assert.deepEqual(noRedYellow(r.findings), []);
  }
});

test('cancelled stops quickly', async () => {
  const { ctx } = ctxFor('healthy');
  let n = 0;
  ctx.cancelled = () => ++n > 20;
  const r = await C.runAllChecks(ctx);
  assert.equal(r.data.cancelled, true);
});

test('diesel: O2 skipped', async () => {
  const { ctx } = ctxFor('healthy', { diesel: true });
  await C.crankTest(ctx);
  const r = await C.rpm2500Test(ctx);
  assert.equal(r.data.o2.skipped, 'diesel');
});
