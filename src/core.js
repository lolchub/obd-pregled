// Jedro: branje odgovorov ELM327 / OBD-II, ocena vozila in potek pregleda.
// Deluje v brskalniku (window.OBD) in v Node (module.exports) za teste.
(function (root) {
  'use strict';

  // ---------- Branje odgovorov ----------

  // Razdeli surov odgovor na vrstice heks znakov brez presledkov; zavrže sporočila adapterja.
  function lines(raw) {
    if (raw == null) return [];
    return String(raw)
      .split(/[\r\n]+/)
      .map(l => l.replace(/>/g, '').trim())
      .filter(l => l && !/SEARCHING|NO DATA|UNABLE|ERROR|STOPPED|BUS INIT|CAN ERROR|\?|ELM|OK$/i.test(l))
      .map(l => l.replace(/\s+/g, '').toUpperCase())
      .filter(l => /^[0-9A-F:]+$/.test(l));
  }

  function bytesOf(hex) {
    const out = [];
    for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
  }

  // Združi vrstice v en niz bajtov (podpira CAN okvirje "0:", "1:" in glavo dolžine).
  function payload(raw) {
    const ls = lines(raw);
    const framed = ls.some(l => /^[0-9A-F]:/.test(l));
    if (!framed) return ls.map(bytesOf);
    const data = ls.filter(l => /^[0-9A-F]:/.test(l)).map(l => l.split(':')[1]).join('');
    return [bytesOf(data)];
  }

  // Poišče bajte A,B,C,D za odgovor modu 01 na dani PID.
  function pidBytes(raw, p) {
    for (const b of payload(raw)) {
      for (let i = 0; i + 1 < b.length; i++) {
        if (b[i] === 0x41 && b[i + 1] === p) return b.slice(i + 2);
      }
    }
    return null;
  }

  const r1 = x => Math.round(x * 10) / 10;
  const sl = x => String(x).replace('.', ','); // slovenski zapis decimalk
  const trim = A => r1((A - 128) * 100 / 128);

  const FORMULAS = {
    0x04: b => r1(b[0] * 100 / 255),          // obremenitev motorja %
    0x05: b => b[0] - 40,                     // hladilna tekočina °C
    0x06: b => trim(b[0]), 0x07: b => trim(b[0]),
    0x08: b => trim(b[0]), 0x09: b => trim(b[0]),
    0x0C: b => (b[0] * 256 + b[1]) / 4,       // obrati
    0x0D: b => b[0],                          // hitrost km/h
    0x0F: b => b[0] - 40,                     // vsesani zrak °C
    0x21: b => b[0] * 256 + b[1],             // km s prižgano lučko
    0x30: b => b[0],                          // ogrevanja od brisanja
    0x31: b => b[0] * 256 + b[1],             // km od brisanja
    0x42: b => r1((b[0] * 256 + b[1]) / 1000),// napetost modula V
    0x46: b => b[0] - 40,                     // zunanja temperatura °C
    0x4D: b => b[0] * 256 + b[1],             // min s prižgano lučko
    0x4E: b => b[0] * 256 + b[1],             // min od brisanja
    0x5C: b => b[0] - 40,                     // olje °C
    0xA6: b => r1(((b[0] << 24 >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]) / 10), // števec km
  };

  function pid(raw, p) {
    const b = pidBytes(raw, p);
    if (!b || !FORMULAS[p]) return null;
    const need = { 0x0C: 2, 0x21: 2, 0x31: 2, 0x42: 2, 0x4D: 2, 0x4E: 2, 0xA6: 4 }[p] || 1;
    if (b.length < need) return null;
    return FORMULAS[p](b);
  }

  // Napetost z ukazom ATRV, npr. "12.4V".
  function voltage(raw) {
    const m = String(raw || '').match(/(\d{1,2}\.\d)\s*V/i);
    return m ? parseFloat(m[1]) : null;
  }

  // Bitna maska podprtih PID-ov (0100, 0120, 0140 ...).
  function supported(raws, base) {
    const set = new Set();
    for (const raw of [].concat(raws)) {
      const b = pidBytes(raw, base);
      if (!b || b.length < 4) continue;
      for (let i = 0; i < 32; i++) {
        if (b[i >> 3] & (0x80 >> (i & 7))) set.add(base + i + 1);
      }
    }
    return set;
  }

  // ---------- Kode napak ----------

  function dtcCode(a, b) {
    const letter = 'PCBU'[a >> 6];
    const hex = n => n.toString(16).toUpperCase();
    return letter + ((a >> 4) & 3) + hex(a & 15) + hex(b >> 4) + hex(b & 15);
  }

  // mode: '43' shranjene, '47' čakajoče, '4A' trajne. CAN: prvi bajt je število kod.
  function dtcs(raw, mode, isCan) {
    const m = parseInt(mode, 16);
    const codes = [];
    for (const b of payload(raw)) {
      let i = b.indexOf(m);
      if (i < 0) continue;
      i++;
      if (isCan) i++; // preskoči število kod
      for (; i + 1 < b.length; i += 2) {
        if (b[i] === 0 && b[i + 1] === 0) continue;
        codes.push(dtcCode(b[i], b[i + 1]));
      }
    }
    return [...new Set(codes)];
  }

  // ---------- Monitorji pripravljenosti ----------

  const SPARK = ['catalyst', 'heatedCatalyst', 'evap', 'secondaryAir', null, 'o2Sensor', 'o2Heater', 'egr'];
  const DIESEL = ['nmhcCatalyst', 'noxScr', null, 'boost', null, 'exhaustSensor', 'dpf', 'egr'];
  const BASIC = ['misfire', 'fuelSystem', 'components'];
  const MON_NAMES = {
    misfire: 'Izpadi vžiga', fuelSystem: 'Sistem goriva', components: 'Komponente',
    catalyst: 'Katalizator', heatedCatalyst: 'Grejan katalizator', evap: 'Hlapi goriva (EVAP)',
    secondaryAir: 'Sekundarni zrak', o2Sensor: 'Lambda sonde', o2Heater: 'Grelec lambda sonde',
    egr: 'EGR ventil', nmhcCatalyst: 'Katalizator NMHC', noxScr: 'NOx / AdBlue (SCR)',
    boost: 'Tlak polnjenja (turbo)', exhaustSensor: 'Senzor izpušnih plinov', dpf: 'Filter delcev (DPF)',
  };

  function readiness(raw) {
    const b = pidBytes(raw, 0x01);
    if (!b || b.length < 4) return null;
    const [A, B, Cb, D] = b;
    const diesel = !!(B & 0x08);
    const monitors = [];
    BASIC.forEach((id, i) => monitors.push({
      id, name: MON_NAMES[id], supported: !!(B & (1 << i)), complete: !(B & (1 << (i + 4))),
    }));
    (diesel ? DIESEL : SPARK).forEach((id, i) => {
      if (!id) return;
      monitors.push({ id, name: MON_NAMES[id], supported: !!(Cb & (1 << i)), complete: !(D & (1 << i)) });
    });
    const sup = monitors.filter(m => m.supported);
    return {
      mil: !!(A & 0x80), dtcCount: A & 0x7F, diesel, monitors: sup,
      incomplete: sup.filter(m => !m.complete).length,
    };
  }

  // ---------- VIN ----------

  function vin(raw) {
    const ls = lines(raw);
    if (!ls.length) return null;
    let bytes = [];
    const framed = ls.some(l => /^[0-9A-F]:/.test(l));
    if (!framed && ls.length > 1 && ls.every(l => l.startsWith('4902'))) {
      ls.forEach(l => { bytes = bytes.concat(bytesOf(l).slice(3)); });
    } else {
      const b = payload(raw)[0] || [];
      const i = b.findIndex((x, k) => x === 0x49 && b[k + 1] === 0x02);
      if (i < 0) return null;
      bytes = b.slice(i + 3);
    }
    const s = bytes.filter(x => x >= 0x30 && x <= 0x5A).map(x => String.fromCharCode(x)).join('');
    return s.length >= 17 ? s.slice(-17) : null;
  }

  const WMI = {
    WVW: 'Volkswagen', WV1: 'Volkswagen', WV2: 'Volkswagen', WAU: 'Audi', WUA: 'Audi', TRU: 'Audi',
    TMB: 'Škoda', VSS: 'Seat', WBA: 'BMW', WBS: 'BMW', WBY: 'BMW', WMW: 'Mini',
    WDD: 'Mercedes-Benz', WDB: 'Mercedes-Benz', W1K: 'Mercedes-Benz', W1N: 'Mercedes-Benz', WDC: 'Mercedes-Benz',
    VF1: 'Renault', UU1: 'Dacia', VF3: 'Peugeot', VR3: 'Peugeot', VF7: 'Citroën', VR7: 'Citroën',
    ZFA: 'Fiat', ZAR: 'Alfa Romeo', W0L: 'Opel', W0V: 'Opel', WF0: 'Ford', WP0: 'Porsche', WP1: 'Porsche',
    JTD: 'Toyota', JTE: 'Toyota', SB1: 'Toyota', VNK: 'Toyota', NMT: 'Toyota', JN1: 'Nissan', SJN: 'Nissan',
    VSK: 'Nissan', KNA: 'Kia', KNE: 'Kia', U5Y: 'Kia', KMH: 'Hyundai', TMA: 'Hyundai', NLH: 'Hyundai',
    YV1: 'Volvo', SAL: 'Land Rover', SAJ: 'Jaguar', JMZ: 'Mazda', JM1: 'Mazda', JHM: 'Honda', SHH: 'Honda',
    TSM: 'Suzuki', JS2: 'Suzuki', JMB: 'Mitsubishi', JF1: 'Subaru', VWV: 'Volkswagen', LRW: 'Tesla', '5YJ': 'Tesla',
    XW8: 'Volkswagen', YS3: 'Saab', VSE: 'Suzuki',
  };
  const YEAR_CODES = 'ABCDEFGHJKLMNPRSTVWXY123456789';

  function vinInfo(v, currentYear) {
    const now = currentYear || new Date().getFullYear();
    const ok = typeof v === 'string' && /^[A-HJ-NPR-Z0-9]{17}$/.test(v);
    if (!ok) return { valid: false };
    const idx = YEAR_CODES.indexOf(v[9]);
    let year = null;
    if (idx >= 0) {
      year = 1980 + idx;
      while (year + 30 <= now + 1) year += 30;
    }
    return { valid: true, make: WMI[v.slice(0, 3)] || WMI[v.slice(0, 2)] || 'Neznana znamka', year };
  }

  // ---------- Opisi kod ----------

  const DTC_TEXT = {
    P0100: 'Merilnik zračnega pretoka (MAF) – napaka v tokokrogu', P0101: 'Merilnik zračnega pretoka (MAF) – izven območja',
    P0102: 'MAF – prenizek signal', P0106: 'Senzor tlaka v sesalnem kolektorju (MAP)', P0110: 'Senzor temperature vsesanega zraka',
    P0115: 'Senzor temperature hladilne tekočine', P0116: 'Senzor temperature hladilne tekočine – izven območja',
    P0128: 'Motor se ne segreje dovolj (termostat)', P0130: 'Lambda sonda 1 – tokokrog', P0133: 'Lambda sonda 1 – počasen odziv',
    P0171: 'Mešanica prerevna (puščanje zraka, MAF, črpalka goriva)', P0172: 'Mešanica prebogata (injektorji, MAF)',
    P0174: 'Mešanica prerevna, vrsta 2', P0175: 'Mešanica prebogata, vrsta 2', P0201: 'Injektor valja 1 – tokokrog',
    P0234: 'Prevelik tlak turbo polnilnika', P0299: 'Premajhen tlak turbo polnilnika',
    P0300: 'Naključni izpadi vžiga v več valjih', P0301: 'Izpad vžiga – valj 1', P0302: 'Izpad vžiga – valj 2',
    P0303: 'Izpad vžiga – valj 3', P0304: 'Izpad vžiga – valj 4', P0305: 'Izpad vžiga – valj 5', P0306: 'Izpad vžiga – valj 6',
    P0325: 'Senzor detonacij', P0335: 'Senzor položaja ročične gredi', P0340: 'Senzor položaja odmične gredi',
    P0380: 'Žarilne svečke – tokokrog', P0400: 'Recirkulacija izpušnih plinov (EGR)', P0401: 'EGR – premajhen pretok',
    P0402: 'EGR – prevelik pretok', P0403: 'EGR – krmiljenje ventila', P0420: 'Izkoristek katalizatorja pod mejo',
    P0430: 'Izkoristek katalizatorja pod mejo, vrsta 2', P0440: 'Sistem hlapov goriva (EVAP)', P0442: 'EVAP – majhno puščanje',
    P0455: 'EVAP – veliko puščanje', P0456: 'EVAP – zelo majhno puščanje', P0470: 'Senzor tlaka izpušnih plinov',
    P0500: 'Senzor hitrosti vozila', P0505: 'Krmiljenje prostega teka', P0562: 'Prenizka napetost sistema',
    P0563: 'Previsoka napetost sistema', P0571: 'Stikalo zavorne luči', P0600: 'Komunikacija krmilne enote',
    P0700: 'Napaka menjalnika (podrobnosti v krmilniku menjalnika)', P0715: 'Senzor hitrosti vhodne gredi menjalnika',
    P0730: 'Napačno prestavno razmerje (menjalnik)', P0741: 'Pretvornik navora – zaklep',
    P2002: 'Filter delcev (DPF) – izkoristek pod mejo', P2463: 'Filter delcev (DPF) – preveč saj',
    P242F: 'Filter delcev (DPF) – zamašen s pepelom', P2BAD: 'NOx previsok (AdBlue/SCR)', P20EE: 'Katalizator SCR – izkoristek pod mejo',
    U0100: 'Ni komunikacije s krmilnikom motorja', U0101: 'Ni komunikacije s krmilnikom menjalnika',
    U0121: 'Ni komunikacije z ABS', U0155: 'Ni komunikacije s armaturno ploščo',
  };
  const GROUP_TEXT = {
    P00: 'Dovod zraka in goriva', P01: 'Dovod zraka in goriva', P02: 'Gorivo in injektorji', P03: 'Vžig in izpadi vžiga',
    P04: 'Nadzor izpušnih plinov', P05: 'Hitrost, prosti tek', P06: 'Krmilna enota in izhodi',
    P07: 'Menjalnik', P08: 'Menjalnik', P09: 'Menjalnik', P0A: 'Hibridni pogon', P2: 'Motor / izpuh (splošno)',
    P1: 'Proizvajalčeva koda motorja', C: 'Podvozje (ABS, ESP, vzmetenje)', B: 'Karoserija (airbag, klima, udobje)',
    U: 'Komunikacija med krmilniki',
  };
  function dtcText(code) {
    if (DTC_TEXT[code]) return DTC_TEXT[code];
    return GROUP_TEXT[code.slice(0, 3)] || GROUP_TEXT[code.slice(0, 2)] || GROUP_TEXT[code[0]] || 'Neznana koda';
  }

  // ---------- Ocena ----------

  const WEIGHT = { red: 25, yellow: 8, info: 0, green: 0 };

  function evaluate(d) {
    const f = [];
    const add = (level, title, detail) => f.push({ level, title, detail });
    const rd = d.readiness;

    if (rd && rd.mil) add('red', 'Lučka za motor (MIL) je prižgana', 'Krmilnik motorja javlja aktivno napako.');
    (d.stored || []).forEach(c => add('red', 'Shranjena napaka ' + c, dtcText(c)));
    (d.permanent || []).forEach(c => add('red', 'Trajna napaka ' + c,
      dtcText(c) + '. Trajne kode se ne dajo pobrisati s čitalcem: napaka obstaja, tudi če je bila koda pobrisana.'));
    (d.pending || []).forEach(c => add('yellow', 'Čakajoča napaka ' + c,
      dtcText(c) + '. Krmilnik je napako zaznal enkrat; če se ponovi, se prižge lučka.'));

    const km = d.kmSinceClear;
    if (km == null) add('info', 'Ni podatka o km od brisanja napak', 'Avto ne podpira PID 0x31.');
    else if (km < 100) add('red', 'Napake pobrisane pred ' + km + ' km', 'Nekdo je pred kratkim brisal kode ali odklopil akumulator. Zahtevaj pojasnilo in naredi daljšo testno vožnjo.');
    else if (km < 500) add('yellow', 'Napake pobrisane pred ' + km + ' km', 'Relativno nedavno brisanje kod ali odklop akumulatorja.');

    if (d.warmupsSinceClear != null && d.warmupsSinceClear < 10 && (km == null || km >= 100)) {
      add('yellow', 'Samo ' + d.warmupsSinceClear + ' ogrevanj od brisanja napak', 'Kode so bile pobrisane pred kratkim.');
    }

    if (rd) {
      const inc = rd.monitors.filter(m => !m.complete);
      if (inc.length >= 2) add('yellow', inc.length + ' monitorjev ni končanih', 'Nekončani: ' + inc.map(m => m.name).join(', ') + '. Tipično po brisanju kod.' + (rd.diesel ? ' Pri dizlih je kak monitor (npr. NMHC) lahko nekončan tudi običajno.' : ''));
      else if (inc.length === 1) add('info', 'Monitor ni končan: ' + inc[0].name, 'En nekončan monitor je pogosto normalen.');
    } else add('info', 'Ni podatka o monitorjih pripravljenosti', '');

    const vo = d.voltageOff;
    if (vo != null) {
      if (vo < 11.8) add('red', 'Akumulator prazen ali iztrošen (' + sl(vo) + ' V)', 'Napetost z ugasnjenim motorjem bi morala biti vsaj 12,4 V.');
      else if (vo < 12.2) add('yellow', 'Šibek akumulator (' + sl(vo) + ' V)', 'Napetost z ugasnjenim motorjem bi morala biti vsaj 12,4 V.');
    }
    const vr = d.voltageRun;
    if (vr != null) {
      if (vr > 15) add('red', 'Previsoka napetost polnjenja (' + sl(vr) + ' V)', 'Regulator alternatorja je verjetno okvarjen.');
      else if (vr < 13.2) add('yellow', 'Prenizka napetost polnjenja (' + sl(vr) + ' V)', 'Alternator morda ne polni dovolj (normalno 13,5–14,8 V).');
    }

    if (d.odometer != null && d.odoManual != null && Math.abs(d.odometer - d.odoManual) > 1000) {
      add('red', 'Kilometri se ne ujemajo', 'Krmilnik motorja hrani ' + sl(d.odometer) + ' km, na števcu je vpisano ' + sl(d.odoManual) + ' km. Možno previjanje kilometrov.');
    }

    const idle = d.idle || {};
    if (idle.ltft != null) {
      const a = Math.abs(idle.ltft);
      const dir = idle.ltft > 0 ? 'motor dodaja gorivo (prerevna mešanica: puščanje zraka, MAF)' : 'motor odvzema gorivo (prebogata mešanica: injektorji, MAF)';
      if (a > 20) add('red', 'Dolgoročni popravek goriva ' + sl(idle.ltft) + ' %', 'Zelo velik popravek: ' + dir + '.');
      else if (a > 10) add('yellow', 'Dolgoročni popravek goriva ' + sl(idle.ltft) + ' %', 'Povečan popravek: ' + dir + '.');
      else if (idle.stft != null && Math.abs(idle.ltft + idle.stft) > 15) add('yellow', 'Skupni popravek goriva ' + sl(r1(idle.ltft + idle.stft)) + ' %', 'Kratkoročni in dolgoročni popravek skupaj sta velika.');
    }
    if (idle.coolantMax != null) {
      if (idle.coolantMax > 108) add('red', 'Pregrevanje motorja (' + idle.coolantMax + ' °C)', 'Preveri hladilni sistem, ventilator in tesnilo glave.');
      else if (idle.coolantMax < 70) add('info', 'Motor še ni ogret (' + idle.coolantMax + ' °C)', 'Popravki goriva so na hladnem motorju manj zanesljivi. Za najboljši rezultat ponovi pregled na ogretem motorju.');
    }

    const limited = !rd && d.kmSinceClear == null;
    return Object.assign(summarize(f), { limited });
  }


  // ---------- Združevanje in primerjave z zgodovino ----------

  const ORDER = { red: 0, yellow: 1, info: 2, green: 3 };
  function summarize(findings) {
    const f = findings.slice().sort((a, b) => ORDER[a.level] - ORDER[b.level]);
    const score = Math.max(0, 100 - f.reduce((s, x) => s + (WEIGHT[x.level] || 0), 0));
    const overall = f.some(x => x.level === 'red') ? 'red' : f.some(x => x.level === 'yellow') ? 'yellow' : 'green';
    return { overall, score, findings: f };
  }

  // Doda najdbe razširitev; kode motorja, ki jih osnovni pregled že pozna, se ne štejejo dvakrat.
  function combine(base, extra, data) {
    const known = new Set([...(data.stored || []), ...(data.pending || []), ...(data.permanent || [])]);
    const add = (extra || []).filter(x => !(x.code && (x.module === 'Motor' || !x.module) && known.has(x.code) && x.level !== 'info'));
    return Object.assign({}, base, summarize(base.findings.concat(add)));
  }

  function modelKey(r) {
    if (!r || !r.vin || !r.vinInfo || !r.vinInfo.valid) return null;
    return r.vinInfo.make + '|' + r.vinInfo.year + '|' + r.vin.slice(3, 8);
  }

  const METRICS = [
    { name: 'Dolgoročni popravek goriva', get: r => r.data && r.data.idle && r.data.idle.ltft, worse: (a, b) => Math.abs(a) > Math.abs(b) },
    { name: 'Napetost akumulatorja', get: r => r.data && r.data.voltageOff, worse: (a, b) => a < b },
    { name: 'Napetost ob zagonu', get: r => r.extra && r.extra.crank && r.extra.crank.minV, worse: (a, b) => a < b },
  ];

  function compareWithSameModel(r, history) {
    const key = modelKey(r);
    if (!key) return [];
    const others = (history || []).filter(h => h.id !== r.id && h.vin !== r.vin && modelKey(h) === key);
    const out = [];
    for (const m of METRICS) {
      const cur = m.get(r);
      if (cur == null) continue;
      const vals = others.map(m.get).filter(v => v != null);
      if (vals.length < 3) continue;
      const n = vals.filter(v => m.worse(cur, v)).length;
      if (n / vals.length >= 0.8) {
        out.push({ level: 'info', title: m.name + ' slabši kot pri ' + n + ' od ' + vals.length + ' istih modelov (' + Math.round(100 * n / vals.length) + ' %)',
          detail: 'Primerjava z avti istega modela in letnika, ki si jih že pregledal. Ta avto: ' + sl(cur) + '.' });
      }
    }
    return out;
  }

  function compareWithPrevious(r, prev) {
    if (!prev) return [];
    const d = r.data, p = prev.data, out = [];
    const date = new Date(prev.at).toLocaleDateString('sl-SI');
    if (d.kmSinceClear != null && p.kmSinceClear != null && d.kmSinceClear < p.kmSinceClear) {
      out.push({ level: 'red', title: 'Napake pobrisane od zadnjega pregleda (' + date + ')', detail: 'Ob zadnjem pregledu je bilo od brisanja ' + sl(p.kmSinceClear) + ' km, zdaj ' + sl(d.kmSinceClear) + ' km. Nekdo je vmes brisal kode ali odklopil akumulator.' });
    }
    const before = new Set([...(p.stored || []), ...(p.pending || []), ...(p.permanent || [])]);
    [...new Set([...(d.stored || []), ...(d.pending || []), ...(d.permanent || [])])].filter(c => !before.has(c))
      .forEach(c => out.push({ level: 'yellow', title: 'Nova napaka od zadnjega pregleda: ' + c, detail: dtcText(c) + '. Ob pregledu ' + date + ' je še ni bilo.' }));
    if (d.voltageOff != null && p.voltageOff != null && p.voltageOff - d.voltageOff >= 0.3) {
      out.push({ level: 'yellow', title: 'Akumulator se prazni med stanjem (' + sl(p.voltageOff) + ' → ' + sl(d.voltageOff) + ' V)', detail: 'Od pregleda ' + date + ' je napetost padla. Možen porabnik, ki prazni akumulator, ali iztrošen akumulator. Pred prodajo ga napolni ali preveri.' });
    }
    out.push({ level: 'info', title: 'Prejšnji pregled: ' + date + ', ocena ' + prev.result.score + ' / 100', detail: 'Ta avto je bil že pregledan.' });
    return out;
  }

  // ---------- Potek pregleda ----------
  // transport.send(cmd) -> Promise<string>. opts: idleSeconds, sampleMs, onStep(text, pct), prompt(text), year

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function runInspection(t, opts = {}) {
    const step = opts.onStep || (() => {});
    const log = [];
    const send = async cmd => {
      let res;
      try { res = await t.send(cmd); } catch (e) { res = 'ERROR ' + (e && e.message); }
      log.push([cmd, String(res).replace(/[\r\n]+/g, ' | ').replace(/>/g, '').trim()]);
      return res;
    };

    step('Inicializacija adapterja', 2);
    await send('ATZ');
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0']) await send(c);
    const r0 = await send('0100');
    const proto = String(await send('ATDPN')).replace(/[^0-9A-F]/gi, '').slice(-1);
    const isCan = /[6-9AB]/i.test(proto);
    const sAll = supported(r0, 0x00);
    for (const base of [0x20, 0x40, 0x60, 0x80, 0xA0]) {
      if (!sAll.has(base)) break; // naslednja maska obstaja samo, če je ta PID podprt
      supported(await send('01' + base.toString(16).toUpperCase()), base).forEach(x => sAll.add(x));
    }
    const has = p => sAll.has(p);
    const q = async p => (has(p) ? pid(await send('01' + p.toString(16).toUpperCase().padStart(2, '0')), p) : null);

    step('Branje VIN', 10);
    const v = vin(await send('0902'));

    step('Branje kod napak', 20);
    const rd = has(0x01) ? readiness(await send('0101')) : null;
    const stored = dtcs(await send('03'), '43', isCan);
    const pending = dtcs(await send('07'), '47', isCan);
    const permanent = dtcs(await send('0A'), '4A', isCan);

    step('Zgodovina brisanja napak', 35);
    const kmSinceClear = await q(0x31);
    const warmupsSinceClear = await q(0x30);
    const minSinceClear = await q(0x4E);
    const kmWithMil = await q(0x21);
    const odometer = await q(0xA6);

    step('Napetost akumulatorja', 45);
    let rpm = await q(0x0C);
    const v1 = voltage(await send('ATRV')) ?? (await q(0x42));
    let voltageOff = null, voltageRun = null;
    const coolantStart = await q(0x05);
    if (rpm != null && rpm > 400) voltageRun = v1; else voltageOff = v1;

    const extra = {}, extraFindings = [];
    const vi = v ? vinInfo(v, opts.year) : { valid: false };
    const ctx = {
      send, isCan, protocol: proto, vin: v, make: vi.make || null, year: vi.year || null,
      diesel: !!(rd && rd.diesel), odoManual: opts.odoManual ?? null,
      prompt: opts.prompt || (async () => {}), onStep: t2 => step(t2), cancelled: opts.cancelled || (() => false),
    };
    const stage = async (name, fn) => {
      if (!fn || ctx.cancelled()) return null;
      try { const r = await fn(ctx); if (r) { extra[name] = r.data; extraFindings.push(...(r.findings || [])); } return r; }
      catch (e) { extraFindings.push({ level: 'info', title: 'Del pregleda ni uspel', detail: name + ': ' + (e && e.message || e) }); return null; }
    };
    await stage('deep', opts.engineOffStage);

    if (!(rpm > 400)) {
      step('Zagon motorja', 50);
      if (opts.startStage) await stage('crank', opts.startStage);
      else if (opts.prompt) await opts.prompt('Prižgi motor in ga pusti v prostem teku. Nato pritisni Naprej.');
      if (t.startEngine) t.startEngine();
      await sleep(opts.sampleMs ?? 1000);
    }

    step('Meritve v prostem teku', 55);
    const n = Math.max(1, opts.idleSeconds ?? 60);
    const acc = { rpm: [], cool: [], ltft: [], stft: [], volt: [], load: [] };
    for (let i = 0; i < n; i++) {
      const r = await q(0x0C); if (r != null) acc.rpm.push(r);
      const c = await q(0x05); if (c != null) acc.cool.push(c);
      const l = await q(0x07); if (l != null) acc.ltft.push(l);
      const s = await q(0x06); if (s != null) acc.stft.push(s);
      const ld = await q(0x04); if (ld != null) acc.load.push(ld);
      if (i % 5 === 0) { const vv = voltage(await send('ATRV')) ?? (await q(0x42)); if (vv != null) acc.volt.push(vv); }
      step('Meritve v prostem teku (' + (i + 1) + '/' + n + ')', 55 + Math.round(40 * (i + 1) / n));
      if (opts.sampleMs !== 0) await sleep(opts.sampleMs ?? 1000);
      if (opts.cancelled && opts.cancelled()) break;
    }
    const avg = a => (a.length ? r1(a.reduce((x, y) => x + y, 0) / a.length) : null);
    if (acc.volt.length && acc.rpm.length && avg(acc.rpm) > 400) voltageRun = avg(acc.volt);
    const outsideTemp = await q(0x46);
    const oilTemp = await q(0x5C);

    const data = {
      readiness: rd, stored, pending, permanent,
      kmSinceClear, warmupsSinceClear, minSinceClear, kmWithMil, odometer,
      voltageOff, voltageRun, outsideTemp, oilTemp, odoManual: opts.odoManual ?? null,
      idle: {
        rpmAvg: avg(acc.rpm), coolantMax: acc.cool.length ? Math.max(...acc.cool) : null,
        coolantStart, warmStart: coolantStart != null && coolantStart >= 70,
        ltft: avg(acc.ltft), stft: avg(acc.stft), load: avg(acc.load), samples: acc.rpm.length,
      },
    };
    await stage('running', opts.runningStage);
    step('Končano', 100);
    const base = evaluate(data);
    return {
      vin: v, vinInfo: vi, protocol: proto, isCan, data, extra,
      result: extraFindings.length ? combine(base, extraFindings, data) : base,
      log, at: new Date().toISOString(),
    };
  }

  const api = { combine, modelKey, compareWithSameModel, compareWithPrevious, summarize, lines, payload, pid, voltage, supported, dtcCode, dtcs, readiness, vin, vinInfo, dtcText, evaluate, runInspection, MON_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OBD = api;
})(typeof window !== 'undefined' ? window : globalThis);
