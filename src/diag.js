// Globinska diagnostika (samo branje): kode napak iz vseh modulov (UDS 0x19 0x02),
// rezultati testov monitorjev (mode 06), zamrznjeni posnetek (mode 02) in
// identifikacija programa krmilnika (mode 09 CALID / CVN / ime krmilnika).
// Deluje v brskalniku (window.OBDDiag) in v Node (module.exports) za teste.
//
// POZOR: nič od tega še ni bilo preizkušeno na pravem avtu.
// Vsi ukazi so bralni: 19 02 (ReadDTCInformation), 02, 06, 09 in AT ukazi, ki se ne shranijo.
(function (root) {
  'use strict';

  const OBD = (typeof module !== 'undefined' && module.exports) ? require('./core.js') : root.OBD;

  const hex = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
  const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
  const sl = x => String(x).replace('.', ',');
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function bytesOf(h) {
    const out = [];
    for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
    return out;
  }

  // ---------- Okvirji ISO-TP (glave izklopljene, ATH0, ATCAF1) ----------
  // ELM327 pri več okvirjih izpiše vrstico z dolžino (npr. "013"), nato "0:", "1:", ... (po F spet 0).
  // Prvi okvir ima 6 podatkovnih bajtov, nadaljnji po 7. Vrne seznam sporočil (seznam bajtov).
  // source: https://www.scantool.net/scantool/downloads/103/elm327dsh.pdf (CAF1 multi-frame format) · confidence: high
  function frames(raw) {
    const out = [];
    let cur = null, pendLen = null;
    for (const l of OBD.lines(raw)) {
      const m = /^([0-9A-F]):([0-9A-F]*)$/.exec(l);
      if (m) {
        const idx = parseInt(m[1], 16);
        const cont = cur && pendLen == null && idx === (cur.next & 15) &&
          (cur.len == null || cur.hex.length < cur.len * 2);
        if (!cont) { cur = { len: pendLen, hex: '', next: 0 }; out.push(cur); pendLen = null; }
        cur.hex += m[2];
        cur.next = idx + 1;
        continue;
      }
      if (/^[0-9A-F]{1,3}$/.test(l)) { pendLen = parseInt(l, 16); cur = null; continue; }
      cur = null;
      out.push({ len: null, hex: l });
    }
    return out.map(x => { const b = bytesOf(x.hex); return x.len != null ? b.slice(0, x.len) : b; });
  }

  // ---------- UDS ReadDTCInformation 0x19 / 0x02 (reportDTCByStatusMask) ----------
  // Zahteva: 19 02 <maska>. Odgovor: 59 02 <availabilityMask> { DTC_hi DTC_mid DTC_lo(FTB) status }*
  // Negativno: 7F 19 <NRC>; NRC 0x78 = responsePending (pravi odgovor pride kasneje).
  // source: https://uds-simulation.vercel.app/docs/sid_0x19 ; ISO 14229-1 · confidence: high
  const UDS_MASK = 'FF'; // vse bite; ECU sam upošteva samo podprte (availability mask)

  // Statusni biti DTC (ISO 14229-1 D.2).
  // source: https://pyudskit.readthedocs.io/en/latest/reference/dtc-status-bits/ · confidence: high
  function dtcStatus(s) {
    const st = {
      testFailed: !!(s & 0x01), testFailedThisOperationCycle: !!(s & 0x02), pendingDTC: !!(s & 0x04),
      confirmedDTC: !!(s & 0x08), testNotCompletedSinceLastClear: !!(s & 0x10),
      testFailedSinceLastClear: !!(s & 0x20), testNotCompletedThisOperationCycle: !!(s & 0x40),
      warningIndicatorRequested: !!(s & 0x80),
    };
    st.state = st.testFailed ? 'aktivna'
      : (st.confirmedDTC || st.testFailedSinceLastClear) ? 'shranjena'
        : st.pendingDTC ? 'čakajoča' : null; // samo "test ni končan" ni napaka
    return st;
  }

  // Prva dva bajta = koda po SAE J2012 (kot v modu 03), tretji = failure type byte (FTB).
  // source: ISO 14229-1 DTCFormatIdentifier ISO15031-6 / SAE J2012-DA (https://saemobilus.sae.org/content/J2012DA_201612) · confidence: medium
  function udsDtc(a, b, c) {
    const code = OBD.dtcCode(a, b);
    return { code, ftb: c, full: code + '-' + hex(c) };
  }

  function parseUds(msgs) {
    let pending = false, nrc = null;
    for (const b of msgs || []) {
      if (b[0] === 0x7F && b[1] === 0x19) {
        if (b[2] === 0x78) pending = true; else nrc = b[2];
      } else if (b[0] === 0x59 && b[1] === 0x02) {
        const dtcs = [];
        for (let i = 3; i + 3 < b.length; i += 4) {
          const st = dtcStatus(b[i + 3]);
          if (!st.state) continue;
          if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 0) continue;
          dtcs.push(Object.assign(udsDtc(b[i], b[i + 1], b[i + 2]),
            { status: b[i + 3], state: st.state, mil: st.warningIndicatorRequested }));
        }
        return { ok: true, avail: b[2] ?? null, dtcs };
      }
    }
    if (nrc != null) return { ok: false, nrc };
    if (pending) return { ok: false, pending: true };
    return { ok: false, noAnswer: true };
  }

  const NRC_TEXT = {
    0x10: 'splošna zavrnitev', 0x11: 'storitev ni podprta', 0x12: 'podfunkcija ni podprta',
    0x13: 'napačna dolžina', 0x22: 'pogoji niso izpolnjeni', 0x31: 'zahteva izven območja',
    0x7E: 'ni podprto v tej seji', 0x7F: 'storitev ni podprta v tej seji',
  }; // source: ISO 14229-1 Annex A NRC list (https://www.wikipedia.org/wiki/Unified_Diagnostic_Services) · confidence: high

  // ---------- Seznam modulov ----------
  // ISO 15765-4 (11-bit): fizični naslovi OBD 7E0–7E7, odgovor = zahteva + 8 (7E8–7EF).
  // source: https://en.wikipedia.org/wiki/OBD-II_PIDs (CAN 11-bit bus format) · confidence: high
  // 7E0 = motor, 7E1 = menjalnik je običajno (in potrjeno za VAG: LL_TransContrModulUDS 0x7E1/0x7E9).
  function stdModules() {
    const out = [];
    for (let r = 0x7E0; r <= 0x7E7; r++) {
      const label = r === 0x7E0 ? 'Motor' : r === 0x7E1 ? 'Menjalnik' : 'Neznan modul 0x' + hex(r, 3);
      out.push({ req: r, resp: r + 8, label });
    }
    return out;
  }

  // Koncern VW (VW, Audi, Škoda, Seat, Cupra), UDS naslovi, odgovor = zahteva + 0x6A.
  // source: https://github.com/ConnorHowell/vag-uds-ids (LL_Brake1UDS 713/77D, LL_AirbaUDS 715/77F,
  //   LL_DashBoardUDS 714/77E, LL_AirCondiUDS 746/7B0, LL_CentrElectUDS 70E/778) · confidence: medium
  //   (velja za novejše UDS platforme, npr. MQB; starejši VW s TP2.0 ne odgovorijo -> "ni odgovora")
  const VAG = [
    { req: 0x713, resp: 0x77D, label: 'ABS/ESP' },
    { req: 0x715, resp: 0x77F, label: 'Airbag' },
    { req: 0x714, resp: 0x77E, label: 'Armatura' },
    { req: 0x746, resp: 0x7B0, label: 'Klima' },
    { req: 0x70E, resp: 0x778, label: 'Karoserija' },
  ];
  // Ford HS-CAN: ABS 760, IPC 720, RCM 737; BCM 726 (pri starejših je na MS-CAN in ne odgovori).
  // source: https://themustangsource.com/forums/f726/can-bus-how-our-cars-modules-communicate-529879-printthread ;
  //   https://docs.google.com/spreadsheets/d/1uDSQ1Z5a2Wt8-kjrSiVSlDFGFHnfeuhb3RTMVz95730 · confidence: medium
  // Odgovor = zahteva + 8 (Fordov običaj, isti kot ISO 15765-4) · confidence: medium
  const FORD = [
    { req: 0x760, resp: 0x768, label: 'ABS/ESP' },
    { req: 0x737, resp: 0x73F, label: 'Airbag' },
    { req: 0x720, resp: 0x728, label: 'Armatura' },
    { req: 0x726, resp: 0x72E, label: 'Karoserija' },
  ];
  const VAG_MAKES = ['Volkswagen', 'Audi', 'Škoda', 'Seat', 'Cupra'];

  function modules(make) {
    const extra = VAG_MAKES.includes(make) ? VAG : make === 'Ford' ? FORD : [];
    return stdModules().concat(extra.map(m => Object.assign({}, m)));
  }
  const brandCovered = make => VAG_MAKES.includes(make) || make === 'Ford';

  const SAFETY = { Motor: 1, Menjalnik: 1, 'ABS/ESP': 1, Airbag: 1 };
  function dtcLevel(label, state) {
    if (state === 'čakajoča') return 'yellow';
    return SAFETY[label] ? 'red' : 'yellow';
  }
  const MODULE_TEXT = {
    Airbag: 'Varnostni sistem (zračne blazine, zategovalniki pasov) javlja napako. Lučka airbag je lahko prižgana; lahko pomeni tudi, da so bile blazine po nesreči zamenjane ali izklopljene. Pred prodajo obvezno popravi.',
    'ABS/ESP': 'Zavorni oz. stabilizacijski sistem javlja napako (npr. senzor hitrosti kolesa, črpalka ABS). Varnostno pomembno.',
    Menjalnik: 'Krmilnik menjalnika javlja napako. Popravila menjalnika so pogosto draga – preveri na testni vožnji.',
    Motor: 'Napako javlja krmilnik motorja (ista koda je lahko tudi v osnovnem pregledu).',
    Armatura: 'Napaka v armaturni plošči (instrumentih). Običajno cenejše popravilo, a preveri delovanje.',
    Klima: 'Napaka v krmilniku klime. Preveri, ali klima hladi in grelec greje.',
    Karoserija: 'Napaka v krmilniku karoserije (luči, ključavnice, okna). Preveri delovanje.',
  };
  const STATE_TEXT = {
    aktivna: 'Napaka je prisotna zdaj.',
    shranjena: 'Napaka trenutno ni prisotna, a je bila potrjena in je zapisana v spominu (zgodovinska).',
    'čakajoča': 'Napaka je bila zaznana, a še ni potrjena.',
  };

  // ---------- Mode 06 ----------
  // CAN format: 46 { MID TID UASID valHi valLo minHi minLo maxHi maxLo }* (MID se ponovi pri vsakem zapisu).
  // source: https://github.com/secdev/scapy/blob/master/scapy/contrib/automotive/obd/mid/mids.py (OBD_MIDXX) · confidence: high
  // Tabela Unit and Scaling ID (J1979 Appendix E): [faktor, enota, odmik]. ID >= 0x80 so predznačeni (int16).
  // source: https://github.com/secdev/scapy/blob/master/scapy/contrib/automotive/obd/mid/mids.py (_unit_and_scaling_fields) · confidence: high
  const UAS = {
    0x01: [1, ''], 0x02: [0.1, ''], 0x03: [0.01, ''], 0x04: [0.001, ''], 0x05: [0.0000305, ''], 0x06: [0.000305, ''],
    0x07: [0.25, 'vrt/min'], 0x08: [0.01, 'km/h'], 0x09: [1, 'km/h'], 0x0A: [0.122, 'mV'], 0x0B: [0.001, 'V'],
    0x0C: [0.01, 'V'], 0x0D: [0.00390625, 'mA'], 0x0E: [0.001, 'A'], 0x0F: [0.01, 'A'], 0x10: [1, 'ms'],
    0x11: [100, 'ms'], 0x12: [1, 's'], 0x13: [1, 'mΩ'], 0x14: [1, 'Ω'], 0x15: [1, 'kΩ'], 0x16: [0.1, '°C', -40],
    0x17: [0.01, 'kPa'], 0x18: [0.0117, 'kPa'], 0x19: [0.079, 'kPa'], 0x1A: [1, 'kPa'], 0x1B: [10, 'kPa'],
    0x1C: [0.01, '°'], 0x1D: [0.5, '°'], 0x1E: [0.0000305, ''], 0x1F: [0.05, ''], 0x20: [0.0039062, ''],
    0x22: [1, 'Hz'], 0x24: [1, ''], 0x25: [1, 'km'], 0x26: [0.1, 'mV/ms'], 0x27: [0.01, 'g/s'], 0x28: [1, 'g/s'],
    0x2F: [0.01, '%'], 0x30: [0.001526, '%'], 0x31: [0.001, 'L'], 0x34: [1, 'min'], 0x35: [10, 'ms'],
    0x81: [1, ''], 0x82: [0.1, ''], 0x83: [0.01, ''], 0x84: [0.001, ''], 0x85: [0.0000305, ''], 0x86: [0.000305, ''],
    0x8A: [0.122, 'mV'], 0x8B: [0.001, 'V'], 0x8C: [0.01, 'V'], 0x8D: [0.00390625, 'mA'], 0x8E: [0.001, 'A'],
    0x90: [1, 'ms'], 0x96: [0.1, '°C'], 0x9C: [0.01, '°'], 0x9D: [0.5, '°'], 0xA8: [1, 'g/s'], 0xA9: [0.25, 'Pa/s'],
    0xAF: [0.01, '%'], 0xB0: [0.003052, '%'], 0xB1: [2, 'mV/s'], 0xFD: [0.001, 'kPa'], 0xFE: [0.25, 'Pa'],
  };

  function scale(uas, raw) {
    const signed = uas >= 0x80;
    const v = signed && raw >= 0x8000 ? raw - 0x10000 : raw;
    const s = UAS[uas];
    if (!s) return { value: v, unit: '?' };
    return { value: round(v * s[0] + (s[2] || 0), 4), unit: s[1] };
  }

  function parseMode06(b) {
    if (!b || b[0] !== 0x46) return [];
    const out = [];
    for (let i = 1; i + 8 < b.length; i += 9) {
      const [mid, tid, uas] = [b[i], b[i + 1], b[i + 2]];
      if (mid % 0x20 === 0) break; // zapis maske podprtih MID-ov, ne testa
      const w = k => b[i + k] * 256 + b[i + k + 1];
      const v = scale(uas, w(3)), mn = scale(uas, w(5)), mx = scale(uas, w(7));
      out.push({ mid, tid, uas, value: v.value, min: mn.value, max: mx.value, unit: v.unit,
        pass: v.value >= mn.value && v.value <= mx.value });
    }
    return out;
  }

  // 46 <base> <4 bajti maske> -> množica podprtih MID-ov (base+1 .. base+32).
  function mode06Supported(b) {
    const set = new Set();
    if (!b || b[0] !== 0x46 || b.length < 6 || b[1] % 0x20) return set;
    const base = b[1];
    for (let i = 0; i < 32; i++) if (b[2 + (i >> 3)] & (0x80 >> (i & 7))) set.add(base + i + 1);
    return set;
  }

  // Imena MID (J1979 Appendix D). source: scapy mids.py on_board_monitoring_ids · confidence: high
  function midName(mid) {
    if (mid >= 0x01 && mid <= 0x10) return 'Lambda sonda vrsta ' + (((mid - 1) >> 2) + 1) + ', senzor ' + (((mid - 1) & 3) + 1);
    if (mid >= 0x21 && mid <= 0x24) return 'Katalizator vrsta ' + (mid - 0x20);
    if (mid >= 0x31 && mid <= 0x34) return 'EGR vrsta ' + (mid - 0x30);
    if (mid >= 0x35 && mid <= 0x38) return 'Variabilno krmiljenje ventilov vrsta ' + (mid - 0x34);
    if (mid >= 0x39 && mid <= 0x3D) return 'Hlapi goriva (EVAP)';
    if (mid >= 0x41 && mid <= 0x50) return 'Grelec lambda sonde vrsta ' + (((mid - 0x41) >> 2) + 1) + ', senzor ' + (((mid - 0x41) & 3) + 1);
    if (mid >= 0x61 && mid <= 0x64) return 'Grejan katalizator vrsta ' + (mid - 0x60);
    if (mid >= 0x71 && mid <= 0x74) return 'Sekundarni zrak ' + (mid - 0x70);
    if (mid >= 0x81 && mid <= 0x84) return 'Sistem goriva vrsta ' + (mid - 0x80);
    if (mid === 0x85 || mid === 0x86) return 'Tlak polnjenja (turbo) vrsta ' + (mid - 0x84);
    if (mid === 0x90 || mid === 0x91) return 'NOx adsorber vrsta ' + (mid - 0x8F);
    if (mid === 0x98 || mid === 0x99) return 'NOx katalizator (SCR) vrsta ' + (mid - 0x97);
    if (mid === 0xA1) return 'Izpadi vžiga – skupno';
    if (mid >= 0xA2 && mid <= 0xAD) return 'Izpadi vžiga valj ' + (mid - 0xA1);
    if (mid === 0xB0 || mid === 0xB1) return 'Filter delcev (DPF) vrsta ' + (mid - 0xAF);
    return 'Monitor 0x' + hex(mid);
  }
  // Standardni TID 01–0A za lambda sonde (J1979). source: scapy mids.py standardized_test_ids · confidence: high
  const TID_O2 = {
    1: 'prag napetosti bogato→revno', 2: 'prag napetosti revno→bogato', 3: 'nizka napetost za čas preklopa',
    4: 'visoka napetost za čas preklopa', 5: 'čas preklopa bogato→revno', 6: 'čas preklopa revno→bogato',
    7: 'najnižja napetost', 8: 'najvišja napetost', 9: 'čas med preklopi', 10: 'perioda senzorja',
  };
  const tidName = (mid, tid) => (mid <= 0x10 && TID_O2[tid]) ? TID_O2[tid] : 'test 0x' + hex(tid);

  // Izpadi vžiga: MID A2–AD = valj 1–12; TID 0B = EWMA števila izpadov zadnjih 10 voženj, 0C = zadnja/trenutna vožnja.
  // source: https://www.fordservicecontent.com/Ford_Content/catalog/motorcraft/OBD-Operations-Summary-Gasoline-2020-2023.pdf
  //   ("A2 – AD $0B EWMA misfire counts for last 10 driving cycles", "$0C Misfire counts for last/current driving cycle") · confidence: high
  function misfire(records) {
    const by = {};
    for (const r of records) {
      if (r.mid < 0xA2 || r.mid > 0xAD || (r.tid !== 0x0B && r.tid !== 0x0C)) continue;
      const cyl = r.mid - 0xA1;
      by[cyl] = by[cyl] || { cyl, ewma: null, last: null };
      by[cyl][r.tid === 0x0B ? 'ewma' : 'last'] = r.value;
    }
    return Object.values(by).sort((a, b) => a.cyl - b.cyl);
  }

  // Meje za izpade vžiga (lastna ocena, confidence: low):
  // 4-taktni motor: na 1000 vrtljajev vsak valj vžge 500-krat. OBD sproži kodo P030x tipično pri ~1–2 %
  // izpadov v oknu 1000 vrtljajev (4-valjnik: 2000 vžigov -> 20–40 izpadov). Zdrav motor ima tu 0 (redko 1–2
  // zaradi slabe ceste). Zato: >= 20 izpadov na vožnjo v povprečju (ali >= 50 v zadnji vožnji) je velikostni red,
  // pri katerem bi krmilnik kmalu prižgal lučko -> rdeče; >= 5 povprečno ali >= 10 v zadnji vožnji -> rumeno.
  // source (meja 1–2 %): https://arb.ca.gov/regact/hdobd05/fro.pdf (misfire detection thresholds) · confidence: low
  const MIS_RED_EWMA = 20, MIS_RED_LAST = 50, MIS_Y_EWMA = 5, MIS_Y_LAST = 10;
  function misfireLevel(m) {
    const e = m.ewma || 0, l = m.last || 0;
    if (e >= MIS_RED_EWMA || l >= MIS_RED_LAST) return 'red';
    if (e >= MIS_Y_EWMA || l >= MIS_Y_LAST) return 'yellow';
    return null;
  }

  // ---------- Mode 02 (zamrznjeni posnetek, okvir 0) ----------
  // Zahteva 02 <PID> <okvir>; odgovor 42 <PID> <okvir> <podatki>. PID 02 = koda, ki je posnetek sprožila (0000 = ni posnetka).
  // source: https://en.wikipedia.org/wiki/OBD-II_PIDs (Service 02) · confidence: high
  // Formule (enake kot mode 01): 04 A*100/255 %, 05 A-40 °C, 0C (256A+B)/4 vrt/min, 0D A km/h.
  // source: https://en.wikipedia.org/wiki/OBD-II_PIDs · confidence: high
  const FF = { '04': [1, b => Math.round(b[0] * 1000 / 255) / 10], '05': [1, b => b[0] - 40], '0C': [2, b => (b[0] * 256 + b[1]) / 4], '0D': [1, b => b[0]] };

  function ffBytes(raw, p) {
    for (const b of frames(raw)) {
      for (let i = 0; i + 2 < b.length; i++) if (b[i] === 0x42 && b[i + 1] === p && b[i + 2] === 0) return b.slice(i + 3);
    }
    return null;
  }
  function parseFreeze(map) {
    const d = ffBytes(map['0202'], 0x02);
    if (!d || d.length < 2 || (d[0] === 0 && d[1] === 0)) return null;
    const val = k => { const b = ffBytes(map['02' + k], parseInt(k, 16)); return b && b.length >= FF[k][0] ? FF[k][1](b) : null; };
    return { dtc: OBD.dtcCode(d[0], d[1]), rpm: val('0C'), speed: val('0D'), coolant: val('05'), load: val('04') };
  }
  function freezeText(f) {
    const p = [];
    if (f.rpm != null) p.push(sl(f.rpm) + ' vrt/min');
    if (f.speed != null) p.push(f.speed + ' km/h');
    if (f.coolant != null) p.push(f.coolant + ' °C');
    if (f.load != null) p.push('obremenitev motorja ' + sl(f.load) + ' %');
    return p.length ? 'napaka se je zgodila pri ' + p.join(', ') : 'ni dodatnih podatkov o trenutku napake';
  }

  // ---------- Mode 09 ----------
  // CAN: 49 <InfoType> <število zapisov> + podatki. 04 CALID: 16 ASCII znakov na zapis (dopolnjeno z 0x00);
  // 06 CVN: 4 bajti na zapis (izpis hex); 0A ime krmilnika: 20 ASCII znakov.
  // source: https://en.wikipedia.org/wiki/OBD-II_PIDs (Service 09) ; scapy iids.py OBD_IID04/06/0A · confidence: high
  const SIZE09 = { 0x04: 16, 0x06: 4, 0x0A: 20 };
  const asciiOf = arr => arr.filter(x => x >= 0x20 && x < 0x7F).map(x => String.fromCharCode(x)).join('').trim();

  function split09(data, pid, count) {
    const n = SIZE09[pid];
    const out = [];
    for (let i = 0; i < data.length && (count == null || out.length < count); i += n) {
      const chunk = data.slice(i, i + n);
      const v = pid === 0x06 ? (chunk.length === 4 ? chunk.map(x => hex(x)).join('') : '') : asciiOf(chunk);
      if (v) out.push(v);
    }
    return out;
  }
  function parse09(b, pid) {
    if (!b || b[0] !== 0x49 || b[1] !== pid || !SIZE09[pid]) return [];
    return split09(b.slice(3), pid, b[2] || null);
  }
  // Ne-CAN (ISO 9141 / KWP): več vrstic "49 <pid> <zap. št.> + 4 bajti" (kot VIN v core.js) · confidence: medium
  function read09(raw, pid, isCan) {
    const ms = frames(raw).filter(b => b[0] === 0x49 && b[1] === pid);
    if (!ms.length) return [];
    if (isCan || ms.length === 1 && ms[0].length > 7) return [...new Set(ms.flatMap(b => parse09(b, pid)))];
    const data = ms.sort((a, b) => a[2] - b[2]).flatMap(b => b.slice(3));
    return split09(data, pid, null);
  }

  // ---------- Primerjava programa krmilnika z drugimi istimi modeli ----------
  const calOf = x => !x ? null : x.ecus ? x : (x.data && x.data.deep && x.data.deep.calibration) || x.calibration || null;
  const engineEcu = cal => cal && cal.ecus && cal.ecus.length ? (cal.ecus.find(e => e.id === '7E0') || cal.ecus[0]) : null;
  function mostCommon(list) {
    const cnt = new Map();
    list.forEach(v => cnt.set(v, (cnt.get(v) || 0) + 1));
    let best = null, n = 0;
    cnt.forEach((c, v) => { if (c > n) { best = v; n = c; } });
    return { value: best, count: n };
  }

  function compareCalibration(current, previousInspectionsOfSameModel) {
    const e = engineEcu(calOf(current));
    if (!e) return null;
    const cur = { calid: (e.calids || []).join(' + '), cvn: (e.cvns || []).join(' + ') };
    const prev = (previousInspectionsOfSameModel || []).map(p => engineEcu(calOf(p))).filter(Boolean)
      .map(p => ({ calid: (p.calids || []).join(' + '), cvn: (p.cvns || []).join(' + ') }));
    const diffs = [];
    for (const k of ['calid', 'cvn']) {
      if (!cur[k]) continue;
      const vals = prev.map(p => p[k]).filter(Boolean);
      if (vals.length < 2) continue;
      const m = mostCommon(vals);
      if (m.count >= 2 && m.value !== cur[k]) diffs.push({ k, cur: cur[k], common: m.value, n: m.count, of: vals.length });
    }
    if (!diffs.length) return null;
    const name = { calid: 'oznaka programa (CALID)', cvn: 'kontrolna vsota programa (CVN)' };
    return {
      level: 'yellow',
      title: 'Program krmilnika se razlikuje od drugih istih modelov – možna predelava (chiptuning)',
      detail: diffs.map(d => name[d.k] + ' je ' + d.cur + ', pri ' + d.n + ' od ' + d.of + ' prejšnjih pregledov istega modela pa ' + d.common).join('; ') +
        '. Razlika je lahko tudi običajna tovarniška posodobitev programa (npr. na servisu), drugačna izvedba motorja ali letnik. Preveri servisno knjižico in vprašaj prodajalca.',
    };
  }

  // ---------- Potek ----------

  async function runDeepDiag(ctx) {
    const findings = [];
    const add = (level, title, detail, extra) => findings.push(Object.assign({ level, title, detail }, extra || {}));
    const step = t => { try { ctx.onStep && ctx.onStep(t); } catch (e) { /* ignoriraj */ } };
    const stop = () => { try { return !!(ctx.cancelled && ctx.cancelled()); } catch (e) { return false; } };
    const log = [];
    const send = async cmd => {
      let r;
      try { r = String(await ctx.send(cmd)); } catch (e) { r = 'ERROR ' + (e && e.message); }
      log.push([cmd, r.replace(/[\r\n]+/g, ' | ').replace(/>/g, '').trim()]);
      return r;
    };
    const isCan = !!ctx.isCan;
    const data = { modules: [], mode06: { supported: [], tests: [] }, misfire: [], freezeFrame: null, calibration: { ecus: [] }, log };

    const target = async (req, resp) => {
      await send('ATSH' + hex(req, 3));
      await send('ATCRA' + hex(resp, 3));
      await send('ATFCSH' + hex(req, 3));
    };

    let changed = false;
    try {
      if (!isCan) {
        add('info', 'Napake ostalih modulov niso prebrane', 'Avto ne uporablja vodila CAN (protokol ' + (ctx.protocol || '?') + '). Branje ABS, airbag in drugih modulov ter testi monitorjev (mode 06) so podprti samo na CAN.');
      } else if (!stop()) {
        // Nadzor pretoka ročno na naslov modula: pri VW se odgovor (npr. 77D) ne razlikuje od zahteve za 8.
        // source: https://www.scantool.net/scantool/downloads/103/elm327dsh.pdf (FC SH / FC SD / FC SM) · confidence: medium
        changed = true;
        await send('ATH0');
        await send('ATFCSH7E0');
        await send('ATFCSD300000');
        await send('ATFCSM1');

        // 1) Kode iz vseh modulov
        for (const m of modules(ctx.make)) {
          if (stop()) break;
          step('Branje napak: ' + m.label);
          await target(m.req, m.resp);
          let res = parseUds(frames(await send('1902' + UDS_MASK)));
          for (let i = 0; i < 2 && res.pending; i++) { await sleep(300); res = parseUds(frames(await send('1902' + UDS_MASK))); }
          const rec = { label: m.label, req: hex(m.req, 3), resp: hex(m.resp, 3), answered: res.ok, nrc: res.nrc ?? null, dtcs: res.ok ? res.dtcs : [] };
          data.modules.push(rec);
          for (const d of rec.dtcs) {
            add(dtcLevel(m.label, d.state), m.label + ': napaka ' + d.code + ' (' + d.state + ')',
              (MODULE_TEXT[m.label] || 'Napaka v modulu ' + m.label + '.') + ' ' + STATE_TEXT[d.state] +
              ' Opis kode: ' + OBD.dtcText(d.code) + (d.code[1] !== '0' ? ' (koda proizvajalca – opis je samo splošen, točen pomen pove servisni čitalec znamke)' : '') + '. Podtip napake: 0x' + hex(d.ftb) + '.',
              { module: m.label, code: d.code });
          }
        }
        const ans = data.modules.filter(m => m.answered);
        if (data.modules.length) {
          if (!ans.length) add('info', 'Noben modul ni odgovoril na branje napak', 'Avto morda ne podpira UDS na teh naslovih ali pa je prehod (gateway) zaklenjen. Napake motorja so v osnovnem pregledu.');
          else add('info', 'Prebranih modulov: ' + ans.length + ' od ' + data.modules.length,
            'Odgovorili: ' + ans.map(m => m.label).join(', ') + '.' + (data.modules.some(m => m.nrc != null) ? ' Branje zavrnili: ' + data.modules.filter(m => m.nrc != null).map(m => m.label + ' (' + (NRC_TEXT[m.nrc] || '0x' + hex(m.nrc)) + ')').join(', ') + '.' : ''));
        }
        if (!brandCovered(ctx.make)) add('info', 'Za znamko ' + (ctx.make || 'neznano') + ' prebrani samo standardni moduli',
          'Prebrani so samo krmilniki na standardnih naslovih OBD (motor, menjalnik ...). ABS, airbag in drugi moduli te znamke potrebujejo posebne naslove, ki jih še nimamo.');

        // 2) Mode 06 na krmilniku motorja
        if (!stop()) {
          step('Rezultati testov monitorjev');
          await target(0x7E0, 0x7E8);
          const sup = new Set();
          for (const base of [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0]) {
            frames(await send('06' + hex(base))).forEach(b => mode06Supported(b).forEach(x => sup.add(x)));
          }
          const mids = [...sup].filter(x => x % 0x20).sort((a, b) => a - b).slice(0, 64);
          data.mode06.supported = mids.map(x => hex(x));
          for (const mid of mids) {
            if (stop()) break;
            for (const b of frames(await send('06' + hex(mid)))) data.mode06.tests.push(...parseMode06(b).filter(r => r.mid === mid));
          }
          data.misfire = misfire(data.mode06.tests);
          for (const mf of data.misfire) {
            const lv = misfireLevel(mf);
            if (!lv) continue;
            add(lv, 'Izpadi vžiga – valj ' + mf.cyl + ': ' + sl(mf.ewma ?? 0) + ' na vožnjo (povprečje)',
              'Krmilnik je v zadnjih ~10 vožnjah povprečno naštel ' + sl(mf.ewma ?? 0) + ' izpadov vžiga na tem valju' +
              (mf.last != null ? ', v zadnji vožnji ' + sl(mf.last) : '') + '. Zdrav motor ima tu 0. Možni vzroki: svečka, vžigalna tuljava, injektor ali slaba kompresija. Preveri pred nakupom.');
          }
          const lowMis = data.misfire.filter(m => !misfireLevel(m) && ((m.ewma || 0) > 0 || (m.last || 0) > 0));
          if (lowMis.length) add('info', 'Občasni posamezni izpadi vžiga (' + lowMis.length + ' valj/i)',
            lowMis.map(m => 'valj ' + m.cyl + ': ' + sl(m.ewma ?? 0) + ' povpr., ' + sl(m.last ?? 0) + ' zadnja vožnja').join('; ') + '. Tako majhne vrednosti so običajno nepomembne.');
          for (const t of data.mode06.tests) {
            if (t.pass) continue;
            if (t.mid >= 0xA1 && t.mid <= 0xAD && data.misfire.some(m => m.cyl === t.mid - 0xA1 && misfireLevel(m))) continue;
            add('yellow', midName(t.mid) + ': test izven meje (' + sl(t.value) + (t.unit && t.unit !== '?' ? ' ' + t.unit : '') + ')',
              'Krmilnik je izmeril ' + sl(t.value) + (t.unit && t.unit !== '?' ? ' ' + t.unit : '') + ', dovoljeno je ' + sl(t.min) + '–' + sl(t.max) + ' (' + tidName(t.mid, t.tid) + '). ' +
              'Komponenta je na meji okvare ali že okvarjena, čeprav lučka še ne sveti.');
          }
        }
      }

      // 3) Mode 02 – zamrznjeni posnetek (na CAN fizično na 7E0, sicer privzeta glava)
      if (!stop()) {
        step('Zamrznjeni posnetek napake');
        if (isCan) await target(0x7E0, 0x7E8);
        const map = { '0202': await send('020200') };
        if (frames(map['0202']).some(b => b[0] === 0x42)) {
          for (const k of ['0C', '0D', '05', '04']) map['02' + k] = await send('02' + k + '00');
        }
        data.freezeFrame = parseFreeze(map);
        if (data.freezeFrame) add('info', 'Zamrznjeni posnetek napake ' + data.freezeFrame.dtc,
          OBD.dtcText(data.freezeFrame.dtc) + ': ' + freezeText(data.freezeFrame) + '.', { code: data.freezeFrame.dtc });
      }

      // 4) Mode 09 – identifikacija programa
      const ecuList = isCan ? [{ req: 0x7E0, resp: 0x7E8, label: 'Motor' }, { req: 0x7E1, resp: 0x7E9, label: 'Menjalnik' }] : [{ label: 'Motor' }];
      for (const e of ecuList) {
        if (stop()) break;
        step('Program krmilnika: ' + e.label);
        if (isCan) await target(e.req, e.resp);
        const calids = read09(await send('0904'), 0x04, isCan);
        if (!calids.length && e.label !== 'Motor') continue;
        const cvns = calids.length ? read09(await send('0906'), 0x06, isCan) : [];
        const names = calids.length ? read09(await send('090A'), 0x0A, isCan) : [];
        if (!calids.length) continue;
        const rec = { id: e.req ? hex(e.req, 3) : null, module: e.label, calids, cvns, ecuName: names[0] || null };
        data.calibration.ecus.push(rec);
        add('info', 'Program krmilnika (' + e.label + '): ' + calids.join(', '),
          'CVN (kontrolna vsota): ' + (cvns.join(', ') || 'ni podatka') + (rec.ecuName ? '. Ime krmilnika: ' + rec.ecuName : '') +
          '. Shrani za primerjavo z drugimi istimi modeli (razlika lahko pomeni predelavo ali posodobitev).');
      }
    } finally {
      if (changed) for (const c of ['ATFCSM0', 'ATCRA', 'ATAR', 'ATSH7DF', 'ATH0']) await send(c);
    }
    return { data, findings };
  }

  // ---------- Simulator ----------
  // Ključi: "GLAVA|UKAZ" (npr. "715|1902FF") za odgovore, ki so odvisni od ATSH; ali samo "UKAZ".
  // Simulator mora slediti zadnjemu ATSH (privzeto 7DF) – glej simTransport().
  function isoTp(body) {
    const b = body.match(/../g);
    if (b.length <= 7) return body;
    const out = [hex(b.length, 3)];
    for (let i = 0, f = 0; i < b.length; f++) {
      const n = f === 0 ? 6 : 7;
      out.push(hex(f & 15, 1) + ':' + b.slice(i, i + n).join('').padEnd(n * 2, '0'));
      i += n;
    }
    return out.join('\r');
  }
  const str = (s, n) => [...s].map(c => hex(c.charCodeAt(0))).join('').padEnd(n * 2, '0');
  const rec06 = (mid, tid, uas, v, mn, mx) => hex(mid) + hex(tid) + hex(uas) + hex(v, 4) + hex(mn, 4) + hex(mx, 4);
  const mask06 = (base, mids) => {
    const b = [0, 0, 0, 0];
    mids.forEach(p => { const i = p - base - 1; if (i >= 0 && i < 32) b[i >> 3] |= 0x80 >> (i & 7); });
    return '46' + hex(base) + b.map(x => hex(x)).join('');
  };
  const udsResp = list => isoTp('5902FF' + list.map(([c, ftb, st]) => {
    const l = 'PCBU'.indexOf(c[0]);
    return hex((l << 6) | (parseInt(c[1], 16) << 4) | parseInt(c[2], 16)) + c.slice(3) + hex(ftb) + hex(st);
  }).join(''));

  function buildSim(o) {
    const s = {};
    const mods = stdModules().slice(0, 2).concat(VAG);
    mods.forEach(m => { s[hex(m.req, 3) + '|1902FF'] = udsResp(o.dtcs[m.label] || []); });
    Object.assign(s, o.rawUds || {});
    const E = '7E0|';
    s[E + '0600'] = mask06(0x00, [0x01, 0x02, 0x20]);
    s[E + '0620'] = mask06(0x20, [0x21, 0x40]);
    s[E + '0640'] = mask06(0x40, [0x60]);
    s[E + '0660'] = mask06(0x60, [0x80]);
    s[E + '0680'] = mask06(0x80, [0xA0]);
    s[E + '06A0'] = mask06(0xA0, [0xA1, 0xA2, 0xA3, 0xA4, 0xA5]);
    s[E + '0601'] = isoTp('46' + rec06(0x01, 0x05, 0x10, 72, 0, 300) + rec06(0x01, 0x06, 0x10, 80, 0, 300));
    s[E + '0602'] = isoTp('46' + rec06(0x02, 0x01, 0x0A, 3689, 2459, 7377));
    s[E + '0621'] = isoTp('46' + rec06(0x21, 0x91, 0x01, o.cat, 0x0020, 0xFFFF));
    const tot = o.mis.reduce((a, m) => [a[0] + m[0], a[1] + m[1]], [0, 0]);
    s[E + '06A1'] = isoTp('46' + rec06(0xA1, 0x0B, 0x24, tot[0], 0, 0xFFFF) + rec06(0xA1, 0x0C, 0x24, tot[1], 0, 0xFFFF));
    o.mis.forEach(([e, l], i) => { s[E + '06' + hex(0xA2 + i)] = isoTp('46' + rec06(0xA2 + i, 0x0B, 0x24, e, 0, 0xFFFF) + rec06(0xA2 + i, 0x0C, 0x24, l, 0, 0xFFFF)); });
    Object.assign(s, o.freeze);
    s[E + '0904'] = isoTp('490401' + str(o.calid, 16));
    s[E + '0906'] = isoTp('490601' + o.cvn);
    s[E + '090A'] = isoTp('490A01' + str('ECM\0-EngineControl', 20));
    s['7E1|0904'] = isoTp('490401' + str(o.tcmCalid, 16));
    s['7E1|0906'] = isoTp('490601' + o.tcmCvn);
    return s;
  }

  const SIM = {
    healthy: buildSim({
      dtcs: {}, cat: 0x0050, mis: [[0, 0], [0, 0], [0, 0], [0, 0]],
      freeze: { '7E0|020200': '4202000000' },
      calid: '04E906027JT', cvn: '9C1E22F0', tcmCalid: '0CW300040H', tcmCvn: '5A11C3D2',
    }),
    faulty: buildSim({
      dtcs: {
        Motor: [['P0303', 0x00, 0x09]],
        Airbag: [['B1234', 0x13, 0x28]],
        'ABS/ESP': [['C0035', 0x00, 0x09], ['C0036', 0x00, 0x08]],
        Klima: [['B1050', 0x13, 0x08]],
      },
      rawUds: { '714|1902FF': '7F1978\r5902FF', '70E|1902FF': '7F1911' },
      cat: 0x0010, mis: [[0, 1], [1, 0], [35, 48], [0, 0]],
      freeze: {
        '7E0|020200': '4202000303', '7E0|020C00': '420C003200', '7E0|020D00': '420D006E',
        '7E0|020500': '42050084', '7E0|020400': '42040073',
      },
      calid: '04E906027HE', cvn: '1A2B3C4D', tcmCalid: '0CW300040H', tcmCvn: '5A11C3D2',
    }),
  };

  // Simulirani adapter, ki sledi ATSH in odgovarja iz SIM[scenario].
  function simTransport(scenario) {
    const map = SIM[scenario] || SIM.healthy;
    let hdr = '7DF';
    return {
      async send(cmd) {
        const c = String(cmd).replace(/\s+/g, '').toUpperCase();
        if (c.startsWith('ATSH')) { hdr = c.slice(4); return 'OK\r\r>'; }
        if (c.startsWith('AT')) return 'OK\r\r>';
        const r = map[hdr + '|' + c] ?? map[c];
        return (r == null ? 'NO DATA' : r) + '\r\r>';
      },
    };
  }

  const api = {
    runDeepDiag, compareCalibration, frames, dtcStatus, udsDtc, parseUds, modules, scale, parseMode06,
    mode06Supported, misfire, misfireLevel, midName, parseFreeze, freezeText, parse09, read09, SIM, simTransport,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OBDDiag = api;
})(typeof window !== 'undefined' ? window : globalThis);
