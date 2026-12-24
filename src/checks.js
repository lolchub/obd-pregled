// Vodeni testi pri stoječem avtu (zagon, alternator pod obremenitvijo, 2500 obratov, prosti tek).
// Uporabnika vodijo slovenska navodila prek ctx.prompt. Samo BRANJE: uporablja le ATRV in mod 01.
// Deluje v brskalniku (window.OBDChecks) in v Node (module.exports) za teste.
// POZOR: nič od tega še ni bilo preizkušeno na pravem avtu – pragovi so iz strokovne literature (glej "source").
(function (root) {
  'use strict';

  const OBD = (typeof module !== 'undefined' && module.exports) ? require('./core.js') : root.OBD;

  // ---------- Pomožne ----------

  const r1 = x => Math.round(x * 10) / 10;
  const r2 = x => Math.round(x * 100) / 100;
  const fmt = (x, d = 1) => (x == null || !isFinite(x)) ? '?' : Number(x).toFixed(d).replace('.', ',');
  const sgn = (x, d = 0) => (x > 0 ? '+' : '') + fmt(x, d);
  const avg = a => { const v = (a || []).filter(x => x != null && isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const F = (level, title, detail) => ({ level, title, detail });

  const DEFAULT_TIMING = {
    restReads: 3,          // branj napetosti v mirovanju pred zagonom
    crankTimeoutMs: 10000, // koliko čakamo na zagon po "Naprej"
    afterStartMs: 10000,   // napetost merimo 10 s po zagonu
    chargeMeasureMs: 3000, // povprečenje napetosti polnjenja
    loadSettleMs: 10000,   // čakanje po vklopu porabnikov
    idleTrimMs: 5000,      // korekcije goriva v prostem teku
    rpmHoldMs: 30000,      // koliko časa v pasu 2200–2800 obratov
    rpmHoldMaxMs: 60000,   // največ skupaj za test 2500
    idleMs: 20000,         // vzorčenje prostega teka
    settleMs: 3000,        // umiritev po spustu plina
    pollMs: 0,             // premor med cikli branja (adapter sam omeji hitrost)
  };

  function env(ctx) {
    const timing = Object.assign({}, DEFAULT_TIMING, ctx.timing || {});
    const now = ctx.now || (() => Date.now());
    const sleep = ctx.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const cancelled = () => !!(ctx.cancelled && ctx.cancelled());
    const step = (t, p) => { try { ctx.onStep && ctx.onStep(t, p); } catch (e) { /* UI napaka ne sme ustaviti testa */ } };
    const prompt = t => ctx.prompt ? ctx.prompt(t) : Promise.resolve();
    async function send(cmd) {
      try { return String(await ctx.send(cmd)); } catch (e) { return 'NO DATA'; }
    }
    return { timing, now, sleep, cancelled, step, prompt, send };
  }

  // Bajti odgovora 41 <pid> ... (enako kot v core.js, ki te funkcije ne izvaža).
  function pidBytes(raw, p) {
    for (const b of OBD.payload(raw)) {
      for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0x41 && b[i + 1] === p) return b.slice(i + 2);
    }
    return null;
  }

  // Dekodiranje PID-ov, ki jih core.js nima (03, 10, 14–1B); ostale prepusti OBD.pid.
  // source: https://en.wikipedia.org/wiki/OBD-II_PIDs#Service_01 · confidence: high
  function decodePid(raw, p) {
    if (p === 0x03) { const b = pidBytes(raw, p); return b && b.length >= 1 ? b[0] : null; } // 1 open loop, 2 closed loop ...
    if (p === 0x10) { const b = pidBytes(raw, p); return b && b.length >= 2 ? r2((b[0] * 256 + b[1]) / 100) : null; } // MAF g/s
    if (p >= 0x14 && p <= 0x1B) { // ozkopasovna lambda sonda: A/200 V, B = STFT (FF = ne uporablja se za trim)
      const b = pidBytes(raw, p);
      if (!b || b.length < 2) return null;
      return { volts: r2(b[0] / 200), trim: b[1] === 0xFF ? null : r1((b[1] - 128) * 100 / 128) };
    }
    return OBD.pid(raw, p);
  }

  const hex2 = p => p.toString(16).toUpperCase().padStart(2, '0');
  async function readPid(E, p) { return decodePid(await E.send('01' + hex2(p)), p); }
  async function readVolt(E) { return OBD.voltage(await E.send('ATRV')); }

  // Podprti PID-i 01–20 (null, če adapter ne odgovori – takrat poskusimo vse).
  async function supportedSet(E) {
    const raw = await E.send('0100');
    const s = OBD.supported(raw, 0x00);
    return s.size ? s : null;
  }
  const has = (sup, p) => sup == null || sup.has(p);

  // Ali motor teče: true / false / null (ni podatka).
  async function engineRunning(E) {
    const rpm = await readPid(E, 0x0C);
    if (rpm == null) return { running: null, rpm: null };
    return { running: rpm > 400, rpm };
  }

  // ---------- Čiste analize (testirane posebej) ----------

  function rpmStats(samples) {
    const v = (samples || []).map(s => (s && typeof s === 'object') ? s.rpm : s).filter(x => x != null && isFinite(x));
    if (!v.length) return null;
    const mean = avg(v);
    const std = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / v.length);
    return {
      n: v.length, mean: Math.round(mean), std: r1(std),
      maxDev: Math.round(Math.max(...v.map(x => Math.abs(x - mean)))),
      min: Math.round(Math.min(...v)), max: Math.round(Math.max(...v)),
    };
  }

  // Skrajša krivuljo na največ n točk, a ohrani najnižjo napetost.
  function downsample(pts, n = 300) {
    if (!pts || pts.length <= n) return (pts || []).slice();
    const step = pts.length / n;
    const out = [];
    let minI = 0;
    pts.forEach((p, i) => { if (p.v < pts[minI].v) minI = i; });
    for (let k = 0; k < n; k++) out.push(Math.floor(k * step));
    if (!out.includes(minI)) {
      let best = 0;
      out.forEach((idx, j) => { if (Math.abs(idx - minI) < Math.abs(out[best] - minI)) best = j; });
      out[best] = minI;
    }
    return [...new Set(out)].sort((a, b) => a - b).map(i => pts[i]);
  }

  // Analiza zagona. in: { restV, volts:[{t,v}], rpms:[{t,rpm}], afterStartMs }
  // - padec = najnižja točka; začetek zaganjanja = zadnja točka pred minimumom nad sredino med mirovanjem in minimumom
  //   (tako predgretje svečk pri dizlu ali vklop črpalke ne podaljša izmerjenega časa).
  // - zagon = prvi RPM > 400 po začetku; če RPM ni na voljo, napetost > mirovanje + 0,5 V (alternator polni).
  function analyseCrank(input) {
    const inp = input || {};
    const volts = (inp.volts || []).filter(p => p && p.v != null).sort((a, b) => a.t - b.t);
    const rpms = (inp.rpms || []).filter(p => p && p.rpm != null).sort((a, b) => a.t - b.t);
    const afterStartMs = inp.afterStartMs == null ? DEFAULT_TIMING.afterStartMs : inp.afterStartMs;
    const out = { restV: null, minV: null, minT: null, crankStartT: null, startT: null, crankMs: null,
      started: false, crankDetected: false, afterV: null, rpmSupported: rpms.length > 0 };
    let restV = inp.restV != null ? inp.restV : (volts.length ? volts[0].v : null);
    out.restV = restV;
    if (!volts.length) {
      const st = rpms.find(p => p.rpm > 400);
      if (st) { out.started = true; out.startT = st.t; }
      return out;
    }
    let mi = 0;
    volts.forEach((p, i) => { if (p.v < volts[mi].v) mi = i; });
    out.minV = volts[mi].v; out.minT = volts[mi].t;
    if (restV - out.minV < 0.8) {
      // ni opaznega padca: morda se je zagnal (zelo močen akumulator) ali pa sploh ni bilo zaganjanja
      const st = rpms.find(p => p.rpm > 400);
      if (st) { out.started = true; out.startT = st.t; }
      return out;
    }
    out.crankDetected = true;
    const mid = (restV + out.minV) / 2;
    let si = mi;
    while (si > 0 && volts[si - 1].v < mid) si--;
    out.crankStartT = volts[si].t;
    let st = rpms.find(p => p.t >= out.crankStartT && p.rpm > 400);
    if (!st && !rpms.some(p => p.t >= out.crankStartT)) {
      const vs = volts.find(p => p.t > out.minT && p.v > restV + 0.5);
      if (vs) st = { t: vs.t };
    }
    if (st) {
      out.started = true; out.startT = st.t; out.crankMs = st.t - out.crankStartT;
      const target = st.t + afterStartMs;
      const tail = volts.filter(p => p.t >= target - 1000 && p.t <= target + 500).map(p => p.v);
      const last = volts.filter(p => p.t > st.t);
      out.afterV = tail.length ? r1(avg(tail)) : (last.length && last[last.length - 1].t - st.t >= afterStartMs * 0.5 ? last[last.length - 1].v : null);
    }
    return out;
  }

  // source: https://www.boschautoparts.com/documents/647135/1488079/Starting%20Systems.pdf (min 9,6 V pri zaganjanju; 12,6 V = 100 %, 12,4 V = 75 %) · confidence: high
  // Prag 12,2 V (~50 % napolnjenosti) in rumeno območje 9,6–10,0 V ter 2,5 s sta iz naloge / splošne prakse · confidence: medium
  // Opomba: ATRV meri adapter na pinu 16 z ločljivostjo 0,1 V; poceni kloni lahko odstopajo za ±0,2 V.
  function crankFindings(a) {
    const f = [];
    if (!a) return f;
    if (a.restV != null && a.restV < 12.2) {
      f.push(F('yellow', `Akumulator v mirovanju ${fmt(a.restV)} V`,
        'Napolnjen akumulator ima okoli 12,6 V. Pod 12,2 V je napolnjen le približno do polovice – akumulator je star, izpraznjen ali kaj prazni baterijo, ko avto stoji.'));
    }
    if (a.minV == null) {
      f.push(F('info', 'Napetosti pri zagonu ni bilo mogoče izmeriti', 'Adapter ni javljal napetosti (ATRV). Test zagona ni ocenjen.'));
      return f;
    }
    if (a.crankDetected || a.started) {
      if (a.minV < 9.6) f.push(F('red', `Napetost pri zagonu ${fmt(a.minV)} V`,
        'Med zaganjanjem napetost pade pod 9,6 V – akumulator je šibak (ali slab stik / kabli). Pozimi avto morda ne bo vžgal; računaj na nov akumulator.'));
      else if (a.minV < 10.0) f.push(F('yellow', `Napetost pri zagonu ${fmt(a.minV)} V`,
        'Napetost med zaganjanjem je na meji (9,6–10 V). Akumulator je verjetno že izrabljen – preveri ga s testerjem.'));
    }
    if (!a.started) {
      f.push(F('info', 'Motor se ni zagnal v 10 s', a.crankDetected
        ? `Zaganjalnik je vrtel (najnižja napetost ${fmt(a.minV)} V), motor pa se ni zagnal. Ponovi test; če se ponovi, gre za težavo z gorivom, vžigom ali imobilizatorjem.`
        : 'Ni bilo zaznati zaganjanja. Ponovi test in zaženi motor takoj po navodilu.'));
      return f;
    }
    if (a.crankMs != null && a.crankMs > 2500) {
      f.push(F('yellow', `Zaganjanje traja ${fmt(a.crankMs / 1000)} s`,
        'Zdrav motor vžge v 1–2 sekundah. Dolgo zaganjanje pomeni šibak akumulator ali zaganjalnik ali težavo z dovodom goriva (črpalka, vbrizg, pri dizlu svečke).'));
    }
    return f;
  }

  // Polnjenje. base/loaded: { volts:[V], rpms:[rpm] }
  function analyseLoad(base, loaded) {
    const bv = avg(base && base.volts), lv = avg(loaded && loaded.volts);
    const br = avg(base && base.rpms), lr = avg(loaded && loaded.rpms);
    return {
      baseV: bv == null ? null : r2(bv), loadV: lv == null ? null : r2(lv),
      dropV: bv != null && lv != null ? r2(bv - lv) : null,
      baseRpm: br == null ? null : Math.round(br), loadRpm: lr == null ? null : Math.round(lr),
      rpmDrop: br != null && lr != null ? Math.round(br - lr) : null,
    };
  }

  // source: https://www.autozone.com/diy/alternator/how-to-test-the-alternator-and-charging-system (13,5–14,5 V delovno; test z lučmi, ventilatorjem, gretjem stekla) · confidence: medium
  // source: https://aa1car.com/library/charging_checks.htm (preverjanje pod obremenitvijo) · confidence: medium
  // Pragovi 13,2 / 15,0 / padec 0,5 V / 13,0 V so iz naloge. Pozor: "pametni" alternatorji (VW, BMW, Mercedes, Ford …)
  // namenoma polnijo z ~12,5–13 V, ko je akumulator poln – zato je spodnja meja le rumena in z opombo.
  function loadFindings(a) {
    const f = [];
    if (!a || a.baseV == null) {
      f.push(F('info', 'Napetosti polnjenja ni bilo mogoče izmeriti', 'Adapter ni javljal napetosti (ATRV).'));
      return f;
    }
    if (a.baseV > 15.0) f.push(F('red', `Napetost polnjenja ${fmt(a.baseV)} V`,
      'Alternator polni previsoko (nad 15 V). Okvarjen regulator lahko uniči akumulator in elektroniko – popravilo pred prodajo.'));
    else if (a.baseV < 13.2) f.push(F('yellow', `Napetost polnjenja ${fmt(a.baseV)} V`,
      'Pri prižganem motorju bi morala biti napetost okoli 13,5–14,5 V. Nižja pomeni šibko polnjenje. Pri novejših avtih s "pametnim" polnjenjem je lahko normalno – preveri v servisu.'));
    if (a.loadV != null && (a.dropV > 0.5 || a.loadV < 13.0)) {
      f.push(F('yellow', `Pod obremenitvijo ${fmt(a.loadV)} V – alternator morda šibak`,
        `Z vklopljenimi lučmi, ventilatorjem, gretjem stekla in klimo je napetost padla s ${fmt(a.baseV)} V na ${fmt(a.loadV)} V. ` +
        'Zdrav alternator drži nad 13 V. Preveri alternator, jermen in kable.'));
    }
    if (a.loadRpm != null && a.baseRpm != null && (a.rpmDrop > 150 || a.loadRpm < 600)) {
      f.push(F('yellow', `Obrati pod obremenitvijo ${Math.round(a.loadRpm)} vrt/min`,
        `Ob vklopu porabnikov so obrati padli z ${a.baseRpm} na ${a.loadRpm}/min. Motor bi moral obrate zadržati – možna je umazana dušilna loputa, puščanje zraka ali šibak alternator.`));
    }
    if (a.loadV == null) f.push(F('info', 'Meritve pod obremenitvijo ni bilo', 'Napetosti z vklopljenimi porabniki ni bilo mogoče prebrati.'));
    return f;
  }

  // Povprečje korekcij goriva iz vzorcev [{stft,ltft,stft2,ltft2}].
  function avgTrims(samples) {
    const s = samples || [];
    const k = key => { const v = avg(s.map(x => x && x[key])); return v == null ? null : r1(v); };
    return { stft: k('stft'), ltft: k('ltft'), stft2: k('stft2'), ltft2: k('ltft2') };
  }

  // Interpretacija korekcij goriva v prostem teku in pri 2500/min.
  // source: https://www.vehicleservicepros.com/industry-news/article/53089875/fuel-trim-finding-a-vacuum-leak-and-performance-issues-using-fuel-trim-data-2018-02-15
  //   (puščanje vakuuma: pozitivno v prostem teku, pri večjem pretoku skoraj normalno; ±10 % starejše pravilo, ±5 % strožje) · confidence: medium
  // source: https://www.brakeandfrontend.com/fuel-trim-diagnosis-and-o2-sensor-performance/ · confidence: medium
  // Uporabljamo ±10 % (manj lažnih alarmov za laika); rdeče pri |skupaj| > 20 % (blizu meje, ko ECU javi P0171/P0172) · confidence: low
  const TRIM_LIMIT = 10, TRIM_RED = 20, TRIM_NORMAL = 5;
  function analyseTrims(idle, high) {
    const tot = (t, a, b) => (t && t[a] != null && t[b] != null) ? r1(t[a] + t[b]) : (t && (t[a] != null || t[b] != null) ? r1((t[a] || 0) + (t[b] || 0)) : null);
    const banks = [1, 2].map(n => {
      const a = n === 1 ? 'stft' : 'stft2', b = n === 1 ? 'ltft' : 'ltft2';
      return { bank: n, idle: tot(idle, a, b), high: tot(high, a, b) };
    }).filter(x => x.idle != null || x.high != null);
    if (!banks.length) return { pattern: 'unsupported', bank: null, idleTotal: null, highTotal: null, idle, high };
    const classify = b => {
      const i = b.idle, h = b.high;
      if ((i != null && i < -TRIM_LIMIT) || (h != null && h < -TRIM_LIMIT)) return 'rich';
      if (i != null && i > TRIM_LIMIT && h != null && h <= TRIM_NORMAL) return 'vacuumLeak';
      if (i != null && i > TRIM_LIMIT && h != null && h > TRIM_LIMIT) return 'leanBoth';
      if (i != null && i > TRIM_LIMIT && h == null) return 'leanIdle';
      if (i != null && i > TRIM_LIMIT) return 'leanIdle'; // h med 5 in 10: delno izboljšanje
      if (h != null && h > TRIM_LIMIT) return 'leanHigh';
      return 'ok';
    };
    const sev = b => Math.max(Math.abs(b.idle || 0), Math.abs(b.high || 0));
    const scored = banks.map(b => ({ ...b, pattern: classify(b) }));
    scored.sort((x, y) => (y.pattern !== 'ok') - (x.pattern !== 'ok') || sev(y) - sev(x));
    const w = scored[0];
    return { pattern: w.pattern, bank: w.bank, idleTotal: w.idle, highTotal: w.high, banks: scored, idle, high };
  }

  function trimFindings(a, cold) {
    const f = [];
    if (!a || a.pattern === 'unsupported') {
      f.push(F('info', 'Korekcije goriva niso na voljo', 'Avto ne javlja korekcij goriva (pogosto pri dizlih). Test mešanice ni ocenjen.'));
      return f;
    }
    const bank = a.banks && a.banks.length > 1 ? ` (vrsta valjev ${a.bank})` : '';
    const I = sgn(a.idleTotal), H = sgn(a.highTotal);
    const big = Math.max(Math.abs(a.idleTotal || 0), Math.abs(a.highTotal || 0)) > TRIM_RED;
    const coldNote = cold ? ' Motor je še hladen, zato je rezultat manj zanesljiv – ponovi na toplem motorju.' : '';
    switch (a.pattern) {
      case 'vacuumLeak':
        f.push(F('yellow', `Korekcija goriva ${I} % v prostem teku${bank} – možen vdor zraka`,
          `V prostem teku motor dodaja ${I} % goriva, pri 2500/min pa le ${H} %. Tak vzorec navadno pomeni, da motor vleče "tuj" zrak mimo merilnika (počena cev, tesnilo sesalnega kolektorja, odzračevanje ohišja motorja, pokrovček olja).` + coldNote));
        break;
      case 'leanBoth':
        f.push(F(big ? 'red' : 'yellow', `Korekcija goriva ${I} % / ${H} %${bank} – motor dobi premalo goriva`,
          `Korekcija je visoko pozitivna v prostem teku in pri 2500/min. Možni vzroki: šibka črpalka ali filter goriva, regulator tlaka, umazane šobe ali napačen merilnik zraka (MAF).` + coldNote));
        break;
      case 'leanIdle':
        f.push(F(big ? 'red' : 'yellow', `Korekcija goriva ${I} % v prostem teku${bank}`,
          'Motor dodaja precej goriva – mešanica je pusta. Možen vdor zraka ali težava z dovodom goriva.' + (a.highTotal == null ? ' Meritve pri 2500/min ni bilo, zato vzroka ni mogoče ločiti.' : '') + coldNote));
        break;
      case 'leanHigh':
        f.push(F(big ? 'red' : 'yellow', `Korekcija goriva ${H} % pri 2500/min${bank}`,
          'Pri višjih obratih motor dobi premalo goriva – pogosto šibka črpalka goriva, zamašen filter ali merilnik zraka (MAF).' + coldNote));
        break;
      case 'rich':
        f.push(F(big ? 'red' : 'yellow', `Korekcija goriva ${I} % / ${H} %${bank} – mešanica prebogata`,
          'Motor odvzema gorivo – dobiva ga preveč. Možni vzroki: puščajoče šobe (vbrizgalke), previsok tlak goriva, napačen merilnik zraka (MAF) ali olje v gorivu/hlapih.' + coldNote));
        break;
      default:
        f.push(F('info', `Korekcije goriva v redu (${I} % / ${H} %)`, 'Mešanica goriva in zraka je v normalnih mejah.'));
    }
    return f;
  }

  // MAF v prostem teku: pravilo "g/s ≈ prostornina motorja v litrih ±20 %" (toplo, brez porabnikov).
  // source: https://www.motor.com/magazine-summary/driveability-corner-august-2010/ · confidence: medium
  // Velja za bencinske atmosferske motorje; pri dizlu (brez dušilne lopute) ne velja, zato tam ne sodimo.
  function mafFindings(maf, displacementL, diesel) {
    if (maf == null) return [];
    if (!displacementL || diesel) {
      return [F('info', `Pretok zraka v prostem teku ${fmt(maf, 1)} g/s`, diesel ? 'Pri dizlu tega ne primerjamo s pravilom za bencinske motorje.' : 'Brez podatka o prostornini motorja pretoka ne ocenjujemo.')];
    }
    const lo = displacementL * 0.8;
    if (maf < lo) {
      return [F('yellow', `Pretok zraka ${fmt(maf, 1)} g/s – merilnik zraka (MAF) morda umazan`,
        `Za motor ${fmt(displacementL, 1)} l pričakujemo v prostem teku okoli ${fmt(displacementL, 1)} g/s (±20 %). Nizka vrednost pomeni umazan ali okvarjen merilnik zraka ali vdor zraka mimo njega.`)];
    }
    return [F('info', `Pretok zraka v prostem teku ${fmt(maf, 1)} g/s`, `Pričakovano za ${fmt(displacementL, 1)} l motor.`)];
  }

  // Preklopi ozkopasovne lambda sonde. Histereza 0,3 V / 0,6 V, da šum okoli 0,45 V ne šteje.
  // Vrzeli > 1 s (izven pasu obratov) se ne štejejo v trajanje.
  // source: https://www.aa1car.com/library/o2sensor.htm (bogato ~0,9 V, pusto ≤0,2 V; pri 2500/min večtočkovni vbrizg 5–7 preklopov/s) · confidence: medium
  const O2_LO = 0.3, O2_HI = 0.6, O2_MIN_PER_10S = 3, O2_MIN_MS = 5000;
  function countO2Switches(samples) {
    const s = (samples || []).filter(p => p && p.v != null).sort((a, b) => a.t - b.t);
    let state = null, switches = 0, durationMs = 0, minV = null, maxV = null;
    for (let i = 0; i < s.length; i++) {
      const v = s[i].v;
      minV = minV == null ? v : Math.min(minV, v); maxV = maxV == null ? v : Math.max(maxV, v);
      if (i > 0) { const dt = s[i].t - s[i - 1].t; if (dt > 0 && dt <= 1000) durationMs += dt; }
      const st = v >= O2_HI ? 'rich' : v <= O2_LO ? 'lean' : null;
      if (st && state && st !== state) switches++;
      if (st) state = st;
    }
    return { switches, durationMs, per10s: durationMs > 0 ? r1(switches * 10000 / durationMs) : null,
      n: s.length, minV, maxV };
  }

  // N = 3 preklope na 10 s: zdrava sonda preklopi 5–7× na sekundo (aa1car), a adapter vzorči le ~3–10 Hz, zato
  // je štetje podcenjeno (aliasing). Mrtva/lena sonda ostane na eni strani in da ~0. Prag 3/10 s je namenoma nizek,
  // da ne dobimo lažnih alarmov · confidence: low
  function o2Findings(o2, cold) {
    if (!o2) return [];
    if (o2.durationMs < O2_MIN_MS || o2.n < 10) {
      return [F('info', 'Lambda sonda ni ocenjena', 'Pri 2500/min je bilo premalo meritev lambda sonde.')];
    }
    if (o2.per10s < O2_MIN_PER_10S) {
      return [F(cold ? 'info' : 'yellow', `Lambda sonda preklaplja ${fmt(o2.per10s, 0)}× / 10 s`,
        `Prednja lambda sonda pri 2500/min skoraj ne preklaplja (napetost ${fmt(o2.minV, 2)}–${fmt(o2.maxV, 2)} V). Zdrava sonda niha med ~0,1 in ~0,9 V večkrat na sekundo. Sonda je verjetno lena ali okvarjena.` +
        (cold ? ' Motor je še hladen – ponovi na toplem motorju.' : ''))];
    }
    return [F('info', `Lambda sonda preklaplja (${fmt(o2.per10s, 0)}× / 10 s)`, 'Prednja lambda sonda se normalno odziva.')];
  }

  // Prosti tek: std > 25/min ali največji odmik > 100/min -> rumeno (pragovi iz naloge · confidence: low).
  function idleFindings({ stats, coolant }) {
    if (!stats) return [F('info', 'Prostega teka ni bilo mogoče izmeriti', 'Avto ne javlja obratov.')];
    const f = [];
    const cold = coolant != null && coolant < 70;
    if (cold) f.push(F('info', `Motor je še hladen (${coolant} °C)`, 'Hladen motor ima višje in manj mirne obrate. Ocene prostega teka niso zanesljive – ponovi, ko hladilna tekočina doseže vsaj 70–80 °C.'));
    if (stats.std > 25 || stats.maxDev > 100) {
      f.push(F(cold ? 'info' : 'yellow', `Prosti tek nemiren (±${fmt(stats.std, 0)}/min, odmik do ${stats.maxDev}/min)`,
        `Povprečno ${stats.mean}/min, nihanje ${stats.min}–${stats.max}/min. Prosti tek je nemiren (vžig, nosilci motorja, dušilna loputa).` +
        (cold ? ' Motor je še hladen, zato je to lahko normalno.' : '')));
    } else {
      f.push(F('info', `Prosti tek miren (${stats.mean}/min, ±${fmt(stats.std, 0)})`, 'Obrati v prostem teku so stabilni.'));
    }
    return f;
  }

  // ---------- Testi ----------

  async function crankTest(ctx) {
    const E = env(ctx), T = E.timing;
    const findings = [];
    const pre = await engineRunning(E);
    if (pre.running) {
      findings.push(F('info', 'Test zagona preskočen – motor že teče', `Obrati ${pre.rpm}/min. Za test zagona ugasni motor in ponovi.`));
      return { data: { skipped: 'running', rpm: pre.rpm }, findings };
    }
    const rest = [];
    for (let i = 0; i < T.restReads && !E.cancelled(); i++) { const v = await readVolt(E); if (v != null) rest.push(v); }
    const restV = rest.length ? r1(avg(rest)) : null;

    const volts = [], rpms = [];
    const t0 = E.now();
    let promptDoneT = null, startT = null, minSeen = restV, rpmSupported = pre.rpm != null, cancelled = false;
    let stop = false;
    E.step('Zaženi motor – merim napetost …', 10);

    const loop = (async () => {
      while (!stop) {
        if (E.cancelled()) { cancelled = true; break; }
        const v = await readVolt(E);
        const tv = E.now() - t0;
        if (v != null) { volts.push({ t: tv, v }); if (minSeen == null || v < minSeen) minSeen = v; }
        const raw = await E.send('010C');
        const rpm = decodePid(raw, 0x0C);
        const tr = E.now() - t0;
        if (rpm != null) { rpms.push({ t: tr, rpm }); rpmSupported = true; }
        if (startT == null) {
          const dropped = restV != null && minSeen != null && restV - minSeen >= 0.8;
          if (rpm != null && rpm > 400) startT = tr;
          else if (!rpmSupported && dropped && v != null && v > restV + 0.5) startT = tv;
          // spomin: dokler čakamo, obdrži le zadnjih ~5 s pred padcem
          if (!dropped && volts.length > 400) { volts.splice(0, volts.length - 200); rpms.splice(0, Math.max(0, rpms.length - 200)); }
        }
        const t = E.now() - t0;
        if (startT != null && t - startT >= T.afterStartMs) break;
        if (startT == null && promptDoneT != null && t - promptDoneT > T.crankTimeoutMs) break;
        if (T.pollMs) await E.sleep(T.pollMs);
      }
    })();

    await E.prompt('Zaženi motor zdaj. Ko se motor prižge (ali če se ne), tapni Naprej. Ne pritiskaj plina in ne vklapljaj porabnikov.');
    promptDoneT = E.now() - t0;
    await loop;
    stop = true;

    const a = analyseCrank({ restV, volts, rpms, afterStartMs: T.afterStartMs });
    const data = Object.assign({}, a, {
      curve: downsample(volts, 300).map(p => ({ t: Math.round(p.t), v: p.v })),
      rpmCurve: downsample(rpms.map(p => ({ t: Math.round(p.t), v: p.rpm })), 100).map(p => ({ t: p.t, rpm: p.v })),
      samples: volts.length,
    });
    if (cancelled) { data.cancelled = true; return { data, findings }; }
    findings.push(...crankFindings(a));
    if (a.started && !findings.some(f => f.level !== 'info')) {
      findings.push(F('info', `Zagon v redu (${fmt(a.minV)} V, ${fmt((a.crankMs || 0) / 1000)} s)`, 'Akumulator in zaganjalnik delujeta normalno.'));
    }
    E.step('Test zagona končan', 100);
    return { data, findings };
  }

  // Zbira ATRV + 010C za ms milisekund.
  async function collect(E, ms, label) {
    const volts = [], rpms = [];
    const t0 = E.now();
    while (E.now() - t0 < ms) {
      if (E.cancelled()) return { volts, rpms, cancelled: true };
      const v = await readVolt(E); if (v != null) volts.push(v);
      const r = await readPid(E, 0x0C); if (r != null) rpms.push(r);
      if (label) E.step(`${label}: ${v == null ? '?' : fmt(v)} V, ${r == null ? "?" : Math.round(r)} vrt/min`);
      if (E.timing.pollMs) await E.sleep(E.timing.pollMs);
      if (!volts.length && !rpms.length && E.now() - t0 < 1) await E.sleep(50); // zaščita pred mrtvo zanko
    }
    return { volts, rpms };
  }

  async function notRunning(E, name) {
    const st = await engineRunning(E);
    if (st.running === false) return { data: { skipped: 'engineOff', rpm: st.rpm }, findings: [F('info', `${name} preskočen – motor ne teče`, 'Za ta test mora motor teči v prostem teku.')] };
    return null;
  }

  async function loadTest(ctx) {
    const E = env(ctx), T = E.timing;
    const skip = await notRunning(E, 'Test alternatorja'); if (skip) return skip;
    E.step('Merim napetost polnjenja …', 10);
    const base = await collect(E, T.chargeMeasureMs, 'Polnjenje');
    if (base.cancelled) return { data: { cancelled: true }, findings: [] };
    await E.prompt('Vklopi porabnike: dolge luči, ventilator gretja na največ, gretje zadnjega stekla in klimo. Nato tapni Naprej.');
    const t1 = E.now();
    while (E.now() - t1 < T.loadSettleMs) {
      if (E.cancelled()) return { data: { cancelled: true }, findings: [] };
      const v = await readVolt(E);
      E.step(`Čakam, da se napetost ustali … ${v == null ? '?' : fmt(v)} V`, 50);
      if (v == null) await E.sleep(Math.min(500, T.loadSettleMs));
      else if (T.pollMs) await E.sleep(T.pollMs);
    }
    const loaded = await collect(E, T.chargeMeasureMs, 'Pod obremenitvijo');
    await E.prompt('Izklopi vse porabnike (luči, ventilator, gretje stekla, klimo). Nato tapni Naprej.');
    if (loaded.cancelled) return { data: { cancelled: true }, findings: [] };
    const a = analyseLoad(base, loaded);
    const findings = loadFindings(a);
    if (!findings.some(f => f.level !== 'info')) findings.push(F('info', `Polnjenje v redu (${fmt(a.baseV)} V, pod obremenitvijo ${fmt(a.loadV)} V)`, 'Alternator drži napetost tudi z vklopljenimi porabniki.'));
    E.step('Test alternatorja končan', 100);
    return { data: a, findings };
  }

  async function readTrims(E, sup) {
    const o = {};
    if (has(sup, 0x06)) o.stft = await readPid(E, 0x06);
    if (has(sup, 0x07)) o.ltft = await readPid(E, 0x07);
    if (sup && sup.has(0x08)) o.stft2 = await readPid(E, 0x08);
    if (sup && sup.has(0x09)) o.ltft2 = await readPid(E, 0x09);
    return o;
  }

  async function rpm2500Test(ctx) {
    const E = env(ctx), T = E.timing;
    const st = await engineRunning(E);
    if (st.running === false) return { data: { skipped: 'engineOff' }, findings: [F('info', 'Test 2500/min preskočen – motor ne teče', 'Za ta test mora motor teči.')] };
    if (st.rpm == null) return { data: { skipped: 'noRpm' }, findings: [F('info', 'Test 2500/min preskočen', 'Avto ne javlja obratov, zato test ni mogoč.')] };
    const sup = await supportedSet(E);
    const coolant = await readPid(E, 0x05);
    const fuelSys = has(sup, 0x03) ? await readPid(E, 0x03) : null;
    const cold = coolant != null && coolant < 70;

    // 1) prosti tek: korekcije + MAF
    E.step('Merim mešanico v prostem teku …', 5);
    const idleS = [], mafS = [];
    const t0 = E.now();
    while (E.now() - t0 < T.idleTrimMs) {
      if (E.cancelled()) return { data: { cancelled: true }, findings: [] };
      const tr = await readTrims(E, sup);
      idleS.push(tr);
      if (has(sup, 0x10)) { const m = await readPid(E, 0x10); if (m != null) mafS.push(m); }
      if (!Object.values(tr).some(x => x != null) && !mafS.length) await E.sleep(250);
      else if (T.pollMs) await E.sleep(T.pollMs);
    }
    const idle = avgTrims(idleS);
    const mafIdle = mafS.length ? r2(avg(mafS)) : null;

    // 2) 2500/min
    const doO2 = !ctx.diesel && sup != null && sup.has(0x14);
    await E.prompt('Drži plin, da bodo obrati okoli 2500, 30 sekund. Tapni Naprej in pritisni plin – na zaslonu vidiš obrate.');
    const highS = [], o2S = [];
    let inBandMs = 0, lastT = null, lastIn = false, i = 0;
    const t1 = E.now();
    let rpmNow = null;
    while (inBandMs < T.rpmHoldMs && E.now() - t1 < T.rpmHoldMaxMs) {
      if (E.cancelled()) return { data: { cancelled: true }, findings: [] };
      rpmNow = await readPid(E, 0x0C);
      const t = E.now();
      const inBand = rpmNow != null && rpmNow >= 2200 && rpmNow <= 2800;
      if (inBand && lastIn && lastT != null && t - lastT <= 1000) inBandMs += t - lastT;
      lastT = t; lastIn = inBand;
      const hint = rpmNow == null ? '' : rpmNow < 2200 ? ' – več plina' : rpmNow > 2800 ? ' – manj plina' : ' – drži';
      E.step(`Obrati: ${rpmNow == null ? '?' : Math.round(rpmNow)}${hint}`, Math.min(100, Math.round(inBandMs * 100 / T.rpmHoldMs)));
      if (inBand) {
        if (doO2) { const o = await readPid(E, 0x14); if (o) o2S.push({ t: E.now() - t1, v: o.volts }); }
        // korekcije po ena na cikel, da lambda sonda ostane hitro vzorčena
        const keys = ['stft', 'ltft'].concat(sup && sup.has(0x08) ? ['stft2'] : [], sup && sup.has(0x09) ? ['ltft2'] : []);
        const k = keys[i++ % keys.length];
        const p = { stft: 0x06, ltft: 0x07, stft2: 0x08, ltft2: 0x09 }[k];
        if (has(sup, p)) { const v = await readPid(E, p); if (v != null) highS.push({ [k]: v }); }
      }
      if (rpmNow == null) await E.sleep(250);
      else if (T.pollMs) await E.sleep(T.pollMs);
    }
    await E.prompt('Spusti plin in pusti motor v prostem teku. Tapni Naprej.');
    const high = highS.length ? avgTrims(highS) : null;
    const trims = analyseTrims(idle, high);

    const findings = [];
    if (inBandMs < T.rpmHoldMs * 0.5) {
      findings.push(F('info', `Obrati 2500/min držani le ${fmt(inBandMs / 1000, 0)} s`, 'Za zanesljiv rezultat drži obrate med 2200 in 2800 vsaj 30 sekund. Ponovi test.'));
    }
    if (cold) findings.push(F('info', `Motor je še hladen (${coolant} °C)`, 'Mešanica in lambda sonda delujeta pravilno šele na toplem motorju – rezultati so okvirni.'));
    findings.push(...trimFindings(trims, cold).map(f => cold && f.level === 'yellow' ? Object.assign(f, { level: 'info' }) : f));
    findings.push(...mafFindings(mafIdle, ctx.displacementL, ctx.diesel));
    let o2;
    if (ctx.diesel) o2 = { skipped: 'diesel' };
    else if (!doO2) o2 = { skipped: 'unsupported' }; // npr. širokopasovna sonda (PID 24+) – ni ocenjeno
    else { o2 = countO2Switches(o2S); findings.push(...o2Findings(o2, cold)); }

    E.step('Test 2500/min končan', 100);
    return { data: { coolant, fuelSystem: fuelSys, closedLoop: fuelSys == null ? null : fuelSys === 2, idle, high, trims,
      mafIdle, displacementL: ctx.displacementL || null, inBandMs, o2 }, findings };
  }

  async function idleStabilityTest(ctx) {
    const E = env(ctx), T = E.timing;
    const st = await engineRunning(E);
    if (st.running === false) return { data: { skipped: 'engineOff' }, findings: [F('info', 'Test prostega teka preskočen – motor ne teče', 'Za ta test mora motor teči v prostem teku.')] };
    if (st.rpm == null) return { data: { skipped: 'noRpm' }, findings: [F('info', 'Prostega teka ni bilo mogoče izmeriti', 'Avto ne javlja obratov.')] };
    const coolant = await readPid(E, 0x05);
    // počakaj, da obrati padejo na prosti tek
    const ts = E.now();
    while (E.now() - ts < T.settleMs) {
      if (E.cancelled()) return { data: { cancelled: true }, findings: [] };
      await readPid(E, 0x0C);
      if (T.pollMs) await E.sleep(T.pollMs);
    }
    const samples = [];
    const t0 = E.now();
    while (E.now() - t0 < T.idleMs) {
      if (E.cancelled()) return { data: { cancelled: true }, findings: [] };
      const r = await readPid(E, 0x0C);
      if (r != null) samples.push({ t: E.now() - t0, rpm: r });
      else await E.sleep(250);
      E.step(`Prosti tek: ${r == null ? "?" : Math.round(r)} vrt/min`, Math.round((E.now() - t0) * 100 / T.idleMs));
      if (T.pollMs) await E.sleep(T.pollMs);
    }
    const stats = rpmStats(samples);
    return { data: { coolant, stats, samples: samples.slice(0, 400) }, findings: idleFindings({ stats, coolant }) };
  }

  // Zaporedje: zagon (motor ugasnjen) -> alternator -> 2500/min (najprej prosti tek) -> prosti tek (najtoplejši motor).
  async function runAllChecks(ctx) {
    const E = env(ctx);
    const data = {}, findings = [];
    const tests = [['crankTest', crankTest], ['loadTest', loadTest], ['rpm2500Test', rpm2500Test], ['idleStabilityTest', idleStabilityTest]];
    for (const [name, fn] of tests) {
      if (E.cancelled()) { data.cancelled = true; break; }
      let r;
      try { r = await fn(ctx); } catch (e) { r = { data: { error: String(e && e.message || e) }, findings: [F('info', 'Test ni uspel', `${name}: ${e && e.message || e}`)] }; }
      data[name] = r.data; findings.push(...r.findings);
      if (r.data && r.data.cancelled) { data.cancelled = true; break; }
      if (name === 'crankTest' && r.data && r.data.skipped !== 'running' && r.data.started === false && r.data.minV != null) break; // ni zagona
    }
    if (E.cancelled()) data.cancelled = true;
    return { data, findings };
  }

  // ---------- Simulator s časovnim potekom ----------
  // Navidezna ura: vsak ukaz premakne čas za 30–50 ms, sleep() ga premakne takoj -> testi tečejo v trenutku.
  // prompt(text) simulira uporabnika: "Zaženi" -> zaganjanje, "Vklopi porabnike" -> obremenitev, "2500" -> plin, "Spusti" -> prosti tek.
  const SIM_SCEN = {
    healthy: { rest: 12.6, crankMin: 10.4, crankPlat: 10.8, crankMs: 1000, run: 14.2, loadRun: 14.0, idle: 790, idleJit: 8, idleDip: 0, loadRpm: -20,
      stftIdle: 0.8, ltftIdle: 2.3, stftHigh: -0.5, ltftHigh: 2.0, maf: 1.6, cool: 88, o2Healthy: true, starts: true },
    faulty: { rest: 12.3, crankMin: 9.2, crankPlat: 9.6, crankMs: 3000, run: 14.0, loadRun: 12.8, idle: 780, idleJit: 35, idleDip: 160, loadRpm: -30,
      stftIdle: 4, ltftIdle: 10, stftHigh: -8, ltftHigh: 10, maf: 1.5, cool: 88, o2Healthy: true, starts: true },
    noStart: { rest: 12.5, crankMin: 10.2, crankPlat: 10.7, crankMs: 4000, run: 14.2, loadRun: 14.0, idle: 790, idleJit: 8, idleDip: 0, loadRpm: 0,
      stftIdle: 0, ltftIdle: 0, stftHigh: 0, ltftHigh: 0, maf: 1.6, cool: 20, o2Healthy: true, starts: false },
  };
  const SIM_PIDS = [0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0C, 0x0D, 0x0F, 0x10, 0x13, 0x14, 0x20];

  function simTransport(scenario = 'healthy') {
    const s = SIM_SCEN[scenario] || SIM_SCEN.healthy;
    const h = (n, w = 2) => Math.max(0, Math.round(n)).toString(16).toUpperCase().padStart(w, '0');
    let t = 0, k = 0, crankAt = null, runAt = null, crankEnd = null, load = false, throttle = false, running = false;
    const log = [];
    function phase() {
      if (running) return 'run';
      if (crankAt != null && t >= crankAt) {
        if (s.starts && t >= crankAt + s.crankMs) { running = true; runAt = crankAt + s.crankMs; return 'run'; }
        if (!s.starts && t >= crankEnd) return 'off';
        return 'crank';
      }
      return 'off';
    }
    function volts() {
      const p = phase();
      if (p === 'off') return crankEnd != null && t >= crankEnd ? s.rest - 0.2 : s.rest;
      if (p === 'crank') return t - crankAt < 150 ? s.crankMin : s.crankPlat;
      const since = t - (runAt || 0);
      const target = load ? s.loadRun : s.run;
      return since < 1500 ? 13.4 + (target - 13.4) * since / 1500 : target;
    }
    function rpm() {
      const p = phase();
      if (p === 'off') return 0;
      if (p === 'crank') return 220;
      if (throttle) return 2500 + 60 * Math.sin(k * 0.7);
      const since = t - (runAt || 0);
      if (since < 2000) return s.idle + 400 * (1 - since / 2000); // nadvrtanje ob zagonu
      let r = s.idle + s.idleJit * Math.sin(k * 0.9) + (load ? s.loadRpm : 0);
      if (s.idleDip && k % 15 === 0) r -= s.idleDip;
      return r;
    }
    const trimB = v => h(v * 128 / 100 + 128);
    function answer(c) {
      if (c === 'ATRV') return volts().toFixed(1) + 'V';
      if (c.startsWith('AT')) return 'OK';
      const m = /^01([0-9A-F]{2})$/.exec(c);
      if (!m) return '?';
      const p = parseInt(m[1], 16);
      const ph = phase();
      if (p === 0x00) {
        const b = [0, 0, 0, 0];
        SIM_PIDS.forEach(x => { b[(x - 1) >> 3] |= 0x80 >> ((x - 1) & 7); });
        return '4100' + b.map(x => h(x)).join('');
      }
      if (!SIM_PIDS.includes(p)) return 'NO DATA';
      if (ph === 'crank' && scenario === 'faulty' && t - crankAt < 400) return 'NO DATA'; // ECU se resetira med zaganjanjem
      const run = ph === 'run';
      switch (p) {
        case 0x03: return '4103' + (run ? '02' : '00') + '00';
        case 0x05: return '4105' + h(s.cool + 40);
        case 0x06: return '4106' + trimB(run ? (throttle ? s.stftHigh : s.stftIdle) + 0.5 * Math.sin(k) : 0);
        case 0x07: return '4107' + trimB(run ? (throttle ? s.ltftHigh : s.ltftIdle) : s.ltftIdle);
        case 0x0C: return '410C' + h(rpm() * 4, 4);
        case 0x10: return '4110' + h((run ? (throttle ? 9.5 : s.maf) : 0) * 100, 4);
        case 0x13: return '411303';
        case 0x14: { const v = run ? (Math.floor(k / 2) % 2 ? 0.78 : 0.15) : 0.45; return '4114' + h(v * 200) + '80'; }
        case 0x01: return '41010007E500';
        case 0x04: return '4104' + h(run ? 55 : 0);
        case 0x0D: return '410D00';
        case 0x0F: return '410F' + h(20 + 40);
        case 0x20: return '412000000000';
        default: return 'NO DATA';
      }
    }
    return {
      log,
      now: () => t,
      sleep: async ms => { t += ms; },
      setRunning(v) { running = !!v; runAt = t - 60000; },
      prompt(text) {
        if (/Zaženi/.test(text)) { crankAt = t + 500; crankEnd = crankAt + s.crankMs; }
        else if (/Vklopi porabnike/.test(text)) load = true;
        else if (/Izklopi/.test(text)) load = false;
        else if (/2500/.test(text)) throttle = true;
        else if (/Spusti/.test(text)) throttle = false;
        t += 300; // uporabnik tapne Naprej
        return Promise.resolve();
      },
      async send(cmd) {
        const c = String(cmd).replace(/\s+/g, '').toUpperCase();
        log.push(c);
        t += c === 'ATRV' ? 30 : 50;
        k++;
        return answer(c) + '\r\r>';
      },
    };
  }

  const api = {
    crankTest, loadTest, rpm2500Test, idleStabilityTest, runAllChecks,
    analyseCrank, crankFindings, analyseLoad, loadFindings, avgTrims, analyseTrims, trimFindings,
    mafFindings, countO2Switches, o2Findings, rpmStats, idleFindings, downsample, decodePid,
    simTransport, DEFAULT_TIMING,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OBDChecks = api;
})(typeof window !== 'undefined' ? window : globalThis);
