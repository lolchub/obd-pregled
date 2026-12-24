// Globlji pregled po znamkah: branje proizvajalčevih podatkov (UDS 0x22 ReadDataByIdentifier).
// SAMO BRANJE. Pošilja izključno ukaze "22xxxx" in nastavitve adapterja (ATSH, ATCRA, ATCEA, ATFC..).
// Nikoli: 0x10 (seja), 0x2E, 0x31, 0x14, 0x11, 0x27, 0x28, 0x85, mod 04.
// Deluje v brskalniku (window.OBDBrands) in v Node (module.exports) za teste.
//
// VSI identifikatorji spodaj so iz skupnostnih virov in NISO bili preizkušeni na pravem avtu.
// Glavni vir je OBDb (https://github.com/OBDb, podatki CC BY-SA 4.0 – navedi vir, če jih distribuiraš).
(function (root) {
  'use strict';

  const OBD = (typeof module !== 'undefined' && module.exports) ? require('./core.js') : root.OBD;

  // ---------- Viri ----------
  const S = {
    golf: 'https://github.com/OBDb/Volkswagen-Golf',
    passat: 'https://github.com/OBDb/Volkswagen-Passat',
    tiguan: 'https://github.com/OBDb/Volkswagen-Tiguan',
    touran: 'https://github.com/OBDb/Volkswagen-Touran',
    transporter: 'https://github.com/OBDb/Volkswagen-Transporter',
    octavia: 'https://github.com/OBDb/Skoda-Octavia',
    leon: 'https://github.com/OBDb/Seat-Leon',
    q3: 'https://github.com/OBDb/Audi-Q3',
    a3: 'https://github.com/OBDb/Audi-A3',
    a4: 'https://github.com/OBDb/Audi-A4',
    a6: 'https://github.com/OBDb/Audi-A6',
    bmw: 'https://github.com/OBDb/BMW',
    bmw1: 'https://github.com/OBDb/BMW-1-Series',
    bmw3: 'https://github.com/OBDb/BMW-3-Series',
    bmw5: 'https://github.com/OBDb/BMW-5-Series',
    x5: 'https://github.com/OBDb/BMW-X5',
    mini: 'https://github.com/OBDb/MINI-Cooper',
    t6: 'https://www.t6forum.com/threads/vw-t6-custom-pid-codes-for-dpf.33964/',
    gtd: 'https://github.com/SaulGoodman1337/Golf7_GTD_Torque_Custom_PIDS',
    wifikit: 'https://github.com/blizniukp/WIFI_kit_32_dpf',
    ashLimits: 'https://community.dieselschrauber.org/en/viewtopic.php?p=143178',
    sootRegen: 'https://www.seatcupra.net/forums/threads/vag-dpf-values-after-clean-forced-regen.478252/',
    injSpec: 'https://community.dieselschrauber.org/en/viewtopic.php?p=247129',
    elm: 'https://www.scantool.net/scantool/downloads/103/elm327dsh.pdf',
    ovms: 'https://lists.openvehicles.com/archives/list/ovmsdev@lists.openvehicles.com/message/IMLSGRPCPG53OQ7I36WI3XIPTD7E6SOH/',
  };
  const src = (...k) => k.map(x => S[x]).join(' ');

  // ---------- Krmilniki ----------
  // VAG: 11-bitni CAN naslovi diagnostike. BMW: 6F1 + razširjeni naslov (ISO-TP extended addressing).
  const MODULES = {
    VAG: {
      engine: { reqId: '7E0', resId: '7E8', sl: 'krmilnik motorja' },
      gearbox: { reqId: '7E1', resId: '7E9', sl: 'krmilnik menjalnika' },
      cluster: { reqId: '714', resId: '77E', sl: 'armaturna plošča' },
      gateway: { reqId: '710', resId: '77A', sl: 'vmesnik (gateway) / upravljanje energije' },
      abs: { reqId: '713', resId: '77D', sl: 'ABS / ESP' },
    },
    BMW: {
      dme: { reqId: '6F1', resId: '612', ext: '12', sl: 'krmilnik motorja (DME/DDE)' },
      kombi: { reqId: '6F1', resId: '660', ext: '60', sl: 'armaturna plošča (KOMBI)' },
      body: { reqId: '6F1', resId: '640', ext: '40', sl: 'karoserijski modul (FEM/BDC)' },
      egs: { reqId: '6F1', resId: '618', ext: '18', sl: 'krmilnik menjalnika (EGS)' },
    },
  };

  // ---------- Tabela identifikatorjev ----------
  // Ena vrstica = en podatek. Več vrstic z istim "key" = nadomestne različice (prva veljavna zmaga).
  // formula: "[u|s]<bitov>[le][@odmik] (op število)*", operacije od leve proti desni.
  // len: točna dolžina podatkov (za DID z več zapisi). diesel: samo pri dizlih.
  const ROWS = [];
  function row(brand, module, did, key, name, slovenianName, formula, unit, source, confidence, extra) {
    const m = MODULES[brand][module];
    ROWS.push(Object.assign({ brand, module, reqId: m.reqId, resId: m.resId, ext: m.ext || null, did, key, name,
      slovenianName, formula, unit, source, confidence }, extra || {}));
  }
  const ODO = { min: 1, max: 2000000 };

  // --- VAG: krmilnik motorja 7E0/7E8 ---
  // source: OBDb Golf/Octavia/Passat/A4/A3/Leon/Tiguan/Touran/Transporter + t6forum (n10n, 00 E1 01 → 57601) · confidence: high
  row('VAG', 'engine', '295A', 'odo.engine', 'Odometer (ECM)', 'Kilometri v krmilniku motorja', 'u24', 'km',
    src('golf', 'octavia', 'passat', 'a4', 'tiguan', 't6'), 'high', Object.assign({ len: 3 }, ODO));
  // source: OBDb Audi-A6 (4-bajtni zapis istega DID) · confidence: low
  row('VAG', 'engine', '295A', 'odo.engine', 'Odometer (ECM, 32-bit)', 'Kilometri v krmilniku motorja', 'u32', 'km',
    src('a6'), 'low', Object.assign({ len: 4 }, ODO));
  // source: OBDb Passat, A4 ("Odometer, high resolution") · confidence: medium
  row('VAG', 'engine', '1160', 'odo.engine', 'Odometer, high resolution', 'Kilometri v krmilniku motorja', 'u32 / 1000', 'km',
    src('passat', 'a4'), 'medium', ODO);

  // DPF, MQB/MLB EDC17 C64 & podobni (2014+). V OBDb brez zahteve po razširjeni seji ("din").
  // source: OBDb Audi-Q3 (dbg), Passat (2014+), A4 (dbg), Tiguan · confidence: medium
  const DPF_MQB = src('q3', 'passat', 'a4', 'tiguan');
  row('VAG', 'engine', '1ABE', 'dpf.sootMeas', 'DPF soot mass measured', 'DPF: izmerjene saje', 's16 / 100', 'g', DPF_MQB, 'medium', { diesel: true, min: -5, max: 300 });
  row('VAG', 'engine', '2609', 'dpf.sootCalc', 'DPF soot mass calculated', 'DPF: izračunane saje', 's16 / 100', 'g', DPF_MQB, 'medium', { diesel: true, min: -5, max: 300 });
  row('VAG', 'engine', '1ABA', 'dpf.kmSinceRegen', 'DPF distance since last regeneration', 'DPF: km od zadnje regeneracije', 'u16 / 10', 'km', DPF_MQB, 'medium', { diesel: true, min: 0, max: 6553 });
  row('VAG', 'engine', '1AC3', 'dpf.hSinceRegen', 'DPF time since last regeneration', 'DPF: ur od zadnje regeneracije', 'u16 * 127.998 / 65535', 'h', DPF_MQB, 'medium', { diesel: true, min: 0, max: 128 });
  row('VAG', 'engine', '1ABD', 'dpf.ash', 'DPF oil ash mass', 'DPF: pepel (iz olja)', 'u32 * 0.0011921 / 10000', 'g', DPF_MQB, 'medium', { diesel: true, min: 0, max: 512 });
  row('VAG', 'engine', '1ABF', 'dpf.ashLimit', 'DPF ash load limit', 'DPF: dovoljena meja pepela', 'u16 * 78.125 / 10000', 'g', DPF_MQB, 'medium', { diesel: true, min: 0, max: 512 });
  row('VAG', 'engine', '1ABB', 'dpf.sootLimitService', 'DPF charge limit for service regeneration while driving', 'DPF: meja saj za servisno regeneracijo', 'u16 * 100 / 10000', 'g', DPF_MQB, 'medium', { diesel: true, min: 0, max: 655 });
  row('VAG', 'engine', '1AC9', 'dpf.interruptedRegens', 'DPF statistics: number of interrupted regenerations', 'DPF: prekinjene regeneracije', 'u8', 'število', DPF_MQB, 'medium', { diesel: true });
  // DPF, EA288 EU6 (npr. T6 CXEB, 2018). Samo kot nadomestek.
  // source: t6forum (n10n, posnet promet, 0BBF→30.07 g), OBDb Tiguan, A6 (dbg) · confidence: medium
  row('VAG', 'engine', '208C', 'dpf.sootMeas', 'DPF soot mass measured (EU6)', 'DPF: izmerjene saje', 's16 / 100', 'g', src('t6', 'tiguan', 'a6'), 'medium', { diesel: true, min: -5, max: 300 });
  // source: t6forum (n10n); OBDb Tiguan navaja isti DID kot GPF brez skale · confidence: low
  row('VAG', 'engine', '208B', 'dpf.sootCalc', 'DPF soot mass calculated (EU6)', 'DPF: izračunane saje', 'u16 / 100', 'g', src('t6'), 'low', { diesel: true, min: 0, max: 300 });
  // source: t6forum (2 bajta, /10) · OBDb Tiguan, A6 (4 bajti, /1000) · confidence: low
  row('VAG', 'engine', '208D', 'dpf.kmSinceRegen', 'DPF distance since regeneration (EU6, 16-bit)', 'DPF: km od zadnje regeneracije', 'u16 / 10', 'km', src('t6'), 'low', { diesel: true, len: 2, min: 0, max: 6553 });
  row('VAG', 'engine', '208D', 'dpf.kmSinceRegen', 'DPF distance since regeneration (EU6, 32-bit)', 'DPF: km od zadnje regeneracije', 'u32 / 1000', 'km', src('tiguan', 'a6'), 'low', { diesel: true, len: 4, min: 0, max: 20000 });
  // source: t6forum (08A0 → 22.08 g), OBDb Tiguan (u16/100) · confidence: low
  row('VAG', 'engine', '406C', 'dpf.ash', 'DPF oil ash mass (EU6)', 'DPF: pepel (iz olja)', 'u16 / 100', 'g', src('t6', 'tiguan'), 'low', { diesel: true, len: 2, min: 0, max: 512 });

  // Odstopanje količine vbrizga po valjih (PQ35/PQ46 CR TDI, EDC17). Za MQB ni najdenega vira.
  // source: OBDb Q3 (≤2018), Passat, A3, A6, Leon, Tiguan, Transporter · confidence: medium
  const INJ = src('q3', 'passat', 'a3', 'leon', 'tiguan', 'transporter');
  [['10FF', 1], ['1105', 2], ['1100', 3], ['1104', 4]].forEach(([did, n]) => {
    row('VAG', 'engine', did, 'inj.cyl' + n, 'Injection amount deviation cylinder ' + n, 'Odstopanje vbrizga, valj ' + n,
      's16 / 100', 'mg/takt', INJ, 'medium', { diesel: true, min: -50, max: 50 });
  });

  // source: OBDb Q3, Passat, A4, Octavia, Leon, Tiguan, Transporter; GTD repo (preizkušeno na Golf 7 GTD) · confidence: high
  row('VAG', 'engine', '11BE', 'temps.engineOil', 'Engine oil temperature', 'Temperatura motornega olja', 'u16 / 10 - 273.1', '°C',
    src('q3', 'passat', 'octavia', 'leon', 'tiguan', 'gtd'), 'high', { min: -40, max: 200 });
  // source: OBDb Leon, Tiguan (7E0 202F) · confidence: medium
  row('VAG', 'engine', '202F', 'temps.engineOil', 'Engine oil temperature (7E0 202F)', 'Temperatura motornega olja', 'u16 / 10 - 273.1', '°C',
    src('leon', 'tiguan'), 'medium', { min: -40, max: 200 });

  // --- VAG: menjalnik 7E1/7E9 ---
  // Vrstni red bajtov je v virih sporen (Q3/Passat/Tiguan: big-endian; A3/Leon/Touran: "blsb").
  // Neverjetna vrednost (>2 mio km) izloči napačen vrstni red.
  // source: OBDb Q3, Passat, Tiguan · confidence: medium
  row('VAG', 'gearbox', '3841', 'odo.gearbox', 'Odometer (TCM)', 'Kilometri v krmilniku menjalnika', 'u32 / 10', 'km', src('q3', 'passat', 'tiguan'), 'medium', ODO);
  // source: OBDb A3, Leon, Touran (little-endian) · confidence: medium
  row('VAG', 'gearbox', '3841', 'odo.gearbox', 'Odometer (TCM, little-endian)', 'Kilometri v krmilniku menjalnika', 'u32le / 10', 'km', src('a3', 'leon', 'touran'), 'medium', ODO);
  // Zapis je sporen: OBDb A3/A6/Leon/Transporter/Passat/A4 "A-40"; t6forum in GTD repo "A"; Q3/Tiguan/Touran 16-bit.
  // source: OBDb A3, A6, Leon, Passat, A4 · confidence: low
  row('VAG', 'gearbox', '2104', 'temps.gearboxOil', 'DSG/ATF oil temperature', 'Temperatura olja menjalnika', 'u8 - 40', '°C',
    src('a3', 'a6', 'leon', 'passat', 'a4'), 'low', { len: 1, min: -40, max: 200 });
  // source: OBDb Q3, Tiguan, Touran (16-bit, blsb) · confidence: low
  row('VAG', 'gearbox', '2104', 'temps.gearboxOil', 'DSG/ATF oil temperature (16-bit)', 'Temperatura olja menjalnika', 's16le', '°C',
    src('q3', 'tiguan', 'touran'), 'low', { len: 2, min: -40, max: 200 });

  // --- VAG: armaturna plošča 714/77E ---
  // source: OBDb Octavia, Q3 (2019+), Leon, Tiguan (2016+), A6; A4 (dbg); Passat zahteva din=03 · confidence: medium
  row('VAG', 'cluster', '2203', 'odo.cluster', 'Odometer (dashboard)', 'Kilometri v armaturni plošči', 'u24', 'km',
    src('octavia', 'q3', 'leon', 'tiguan', 'a6'), 'medium', Object.assign({ len: 3 }, ODO));
  // source: OBDb Q3 (≤2018, PQ35), Tiguan (≤2015), Touran · confidence: medium
  row('VAG', 'cluster', '2203', 'odo.cluster', 'Odometer (dashboard, PQ35, 10 km steps)', 'Kilometri v armaturni plošči', 'u16 * 10', 'km',
    src('q3', 'tiguan', 'touran'), 'medium', Object.assign({ len: 2 }, ODO));
  // source: OBDb Q3, Octavia, Leon, Tiguan · confidence: medium
  row('VAG', 'cluster', '202F', 'temps.engineOilCluster', 'Oil temperature (dashboard)', 'Temperatura olja (armatura)', 'u8 - 58', '°C',
    src('q3', 'octavia', 'leon', 'tiguan'), 'medium', { min: -40, max: 197 });
  // Servisni intervali. source: OBDb Skoda-Octavia (edini vir) · confidence: low
  [
    ['2243', 'oilKmSince', 'Oil change service: distance since last service', 'Servis olja: km od zadnjega', 'u24', 'km'],
    ['2244', 'oilDaysSince', 'Oil change service: days since last service', 'Servis olja: dni od zadnjega', 'u16', 'dni'],
    ['22A0', 'oilKmInterval', 'Oil change service: distance interval', 'Servis olja: interval km', 'u16 * 100', 'km'],
    ['22A1', 'oilDaysInterval', 'Oil change service: interval in days', 'Servis olja: interval dni', 'u16', 'dni'],
    ['22A6', 'inspKmSince', 'Inspection service: distance since last service', 'Pregled: km od zadnjega', 'u16 * 100', 'km'],
    ['22A7', 'inspDaysSince', 'Inspection service: days since last service', 'Pregled: dni od zadnjega', 'u16', 'dni'],
    ['22A4', 'inspKmInterval', 'Inspection service: distance interval', 'Pregled: interval km', 'u16 * 100', 'km'],
    ['22A5', 'inspDaysInterval', 'Inspection service: interval in days', 'Pregled: interval dni', 'u16', 'dni'],
  ].forEach(([did, k, n, sn, f, u]) => row('VAG', 'cluster', did, 'service.' + k, n, sn, f, u, src('octavia'), 'low',
    { min: 0, max: u === 'km' ? 200000 : 3650 }));

  // --- VAG: gateway / upravljanje energije 710/77A ---
  // source: OBDb Q3, A3, Leon, Tiguan, Touran (bajt 0 = temperatura, bajti 1-3 = km); Passat navaja "-40" (verjetno napaka) · confidence: medium
  row('VAG', 'gateway', '2A0A', 'odo.gateway', 'Odometer (gateway)', 'Kilometri v vmesniku (gateway)', 'u24@1', 'km',
    src('q3', 'a3', 'leon', 'tiguan', 'touran'), 'medium', ODO);
  // source: OBDb Golf, Q3, Passat, Octavia, A4, A3, A6, Leon, Tiguan, Touran, Transporter · confidence: medium
  const BAT = src('golf', 'q3', 'passat', 'octavia', 'a4', 'leon', 'tiguan');
  row('VAG', 'gateway', '2A0C', 'battery.soc', 'Battery state of charge', 'Napolnjenost akumulatorja', 'u8', '%', BAT, 'medium', { min: 0, max: 100 });
  row('VAG', 'gateway', '2A07', 'battery.voltage', 'Battery voltage', 'Napetost akumulatorja', 'u16 / 1000 + 4', 'V', BAT, 'medium', { min: 4, max: 20 });
  row('VAG', 'gateway', '2A10', 'battery.restVoltage', 'Battery voltage at rest', 'Napetost akumulatorja v mirovanju', 'u8 / 10 + 9', 'V', BAT, 'medium', { min: 9, max: 20 });
  row('VAG', 'gateway', '2A0B', 'battery.temp', 'Battery temperature', 'Temperatura akumulatorja', 'u8 - 40', '°C', BAT, 'medium', { min: -40, max: 100 });

  // --- VAG: ABS 713/77D: kilometri ob dogodkih (morajo biti ≤ trenutnim km) ---
  // source: OBDb Golf, Q3, Passat, Octavia, A3, Leon, Tiguan, Touran · confidence: medium
  row('VAG', 'abs', '180E', 'odoEvent.absBrakeDry', 'Brake disk drying, odometer at last activation', 'ABS: km ob zadnjem sušenju zavor', 'u24@1', 'km',
    src('golf', 'q3', 'passat', 'octavia', 'leon', 'tiguan'), 'medium', ODO);
  // source: OBDb Golf, Q3, Passat, Octavia, A3, Leon, Tiguan, Touran (večokvirni odgovor) · confidence: medium
  row('VAG', 'abs', '1821', 'odoEvent.tpmsAdapt', 'TPMS odometer reading at last adaptation', 'ABS: km ob zadnji nastavitvi tlaka pnevmatik', 'u32@1', 'km',
    src('golf', 'q3', 'passat', 'octavia', 'leon', 'tiguan'), 'medium', ODO);

  // --- BMW F/G: 6F1 + razširjeni naslov ---
  // source: OBDb BMW-3-Series (2011+), BMW-5-Series (2020+), MINI-Cooper · confidence: medium
  row('BMW', 'dme', '558E', 'odo.engine', 'Odometer, engine computer', 'Kilometri v krmilniku motorja', 'u32', 'km', src('bmw3', 'bmw5', 'mini'), 'medium', ODO);
  // source: OBDb BMW-3-Series (2016+), BMW-5-Series (2017+), BMW-X5 (2019+) · confidence: medium
  row('BMW', 'dme', '59A2', 'battery.installKm', 'Mileage at installation of the current battery', 'Km ob registraciji akumulatorja', 'u16 * 10', 'km',
    src('bmw3', 'bmw5', 'x5'), 'medium', { min: 0, max: 655350 });
  // Enota/izhodišče dneva ni znano – samo surova vrednost. source: OBDb BMW-3-Series, 5-Series, X5 · confidence: low
  row('BMW', 'dme', '59A3', 'battery.lastChangeDayRaw', 'Day of the last battery change (raw)', 'Dan zadnje menjave akumulatorja (surovo)', 'u16', 'surovo',
    src('bmw3', 'bmw5', 'x5'), 'low');
  // source: OBDb BMW-1-Series, 3-Series, 5-Series, MINI-Cooper (IBS) · confidence: medium
  const IBS = src('bmw1', 'bmw3', 'bmw5', 'mini');
  row('BMW', 'dme', '402B', 'battery.ibsTemp', '12V battery temperature', 'Temperatura akumulatorja (IBS)', 's16 / 10', '°C', IBS, 'medium', { min: -40, max: 100 });
  row('BMW', 'dme', '402B', 'battery.ibsVoltage', '12V battery voltage', 'Napetost akumulatorja (IBS)', 'u16@2 / 4000 + 6', 'V', IBS, 'medium', { min: 6, max: 20 });
  row('BMW', 'dme', '402B', 'battery.ibsCurrent', '12V battery current', 'Tok akumulatorja (IBS)', 'u16@4 / 12.5 - 200', 'A', IBS, 'medium', { min: -200, max: 1000 });
  // source: OBDb MINI-Cooper (2015+), drugje dbg · confidence: low
  row('BMW', 'dme', '5916', 'battery.soc', 'Relative state of charge of the low-voltage battery', 'Napolnjenost akumulatorja', 'u8 / 2', '%', src('mini', 'bmw3'), 'low', { min: 0, max: 100 });
  // source: OBDb BMW-1-Series, 3-Series, 5-Series, X5, MINI-Cooper · confidence: medium
  row('BMW', 'kombi', 'D10D', 'odo.cluster', 'Odometer (KOMBI)', 'Kilometri v armaturni plošči', 'u32', 'km', src('bmw1', 'bmw3', 'bmw5', 'x5', 'mini'), 'medium', ODO);
  // source: OBDb BMW-1/3/5-Series, X5, MINI-Cooper · confidence: medium
  row('BMW', 'body', '1700', 'odo.body', 'Odometer variant (FEM/BDC)', 'Kilometri v karoserijskem modulu', 'u32', 'km', src('bmw1', 'bmw3', 'bmw5', 'x5', 'mini'), 'medium', ODO);
  // "low resolution", ×8 km. source: OBDb BMW-1/3/5-Series, X5 · confidence: low
  row('BMW', 'egs', 'DA23', 'odo.gearbox', 'Odometer, low resolution (EGS)', 'Kilometri v krmilniku menjalnika', 'u32 * 8', 'km', src('bmw1', 'bmw3', 'bmw5', 'x5'), 'low', ODO);

  const IDENTIFIERS = ROWS;

  // Najdeno, a NAMERNO ni vključeno (zahteva razširjeno sejo 0x10 0x03 ali sporni zapisi).
  const NOT_IMPLEMENTED = [
    { brand: 'VAG', did: '114E/114F/1156/115E/178C', what: 'DPF saje, km/čas od regeneracije, pepel (starejši PQ35/PQ46 EDC17, ~2008–2014)',
      why: 'zahteva razširjeno diagnostično sejo 0x10 0x03 (OBDb din=03; WIFI_kit_32_dpf pošlje 10 03)', source: src('q3', 'passat', 'tiguan', 'wifikit') },
    { brand: 'VAG', did: '224B', what: 'termična obraba olja (armatura)', why: 'Q3 zahteva din=03, drugje ne; preskočeno', source: src('q3', 'golf') },
    { brand: 'VAG', did: '2089', what: 'DPF čas od regeneracije (EU6)', why: 'viri si nasprotujejo (min vs. h)', source: src('t6', 'tiguan') },
    { brand: 'VAG', did: '2A0E', what: 'notranja upornost akumulatorja', why: 'viri si nasprotujejo glede formule', source: src('golf', 'q3') },
    { brand: 'VAG', did: '-', what: 'skupno število regeneracij DPF', why: 'ni najdenega vira (le prekinjene regeneracije 1AC9)', source: '' },
    { brand: 'VAG', did: '-', what: 'odstopanje vbrizga za MQB (EA288)', why: 'ni najdenega vira', source: '' },
  ];

  // ---------- Formule ----------
  const FORMULA_CACHE = {};
  function parseFormula(str) {
    if (FORMULA_CACHE[str]) return FORMULA_CACHE[str];
    const t = String(str).trim().split(/\s+/);
    const m = /^([us])(8|16|24|32)(le)?(?:@(\d+))?$/.exec(t[0] || '');
    if (!m) throw new Error('Neveljavna formula: ' + str);
    const ops = [];
    for (let i = 1; i < t.length; i += 2) {
      const op = t[i], num = t[i + 1];
      if (!/^[*/+-]$/.test(op) || num == null || !/^-?\d+(\.\d+)?$/.test(num)) throw new Error('Neveljavna formula: ' + str);
      ops.push([op, parseFloat(num)]);
    }
    const spec = { signed: m[1] === 's', bits: +m[2], le: !!m[3], at: +(m[4] || 0), ops };
    FORMULA_CACHE[str] = spec;
    return spec;
  }

  function evalFormula(f, bytes) {
    if (!Array.isArray(bytes)) return null;
    const s = typeof f === 'string' ? parseFormula(f) : f;
    const n = s.bits / 8;
    if (bytes.length < s.at + n) return null;
    let part = bytes.slice(s.at, s.at + n);
    if (s.le) part = part.slice().reverse();
    let v = 0;
    for (const b of part) v = v * 256 + b;
    if (s.signed && v >= Math.pow(2, s.bits - 1)) v -= Math.pow(2, s.bits);
    for (const [op, x] of s.ops) {
      if (op === '*') v *= x; else if (op === '/') v /= x; else if (op === '+') v += x; else v -= x;
    }
    return Math.round(v * 1e6) / 1e6;
  }

  function decodeRow(r, bytes) {
    if (!Array.isArray(bytes)) return null;
    if (r.len != null && bytes.length !== r.len) return null;
    const v = evalFormula(r.formula, bytes);
    if (v == null || !isFinite(v)) return null;
    if (r.min != null && v < r.min) return null;
    if (r.max != null && v > r.max) return null;
    return v;
  }

  // ---------- Odgovori UDS ----------
  const NRC_NAMES = {
    0x10: 'generalReject', 0x11: 'serviceNotSupported', 0x12: 'subFunctionNotSupported',
    0x13: 'incorrectMessageLengthOrInvalidFormat', 0x14: 'responseTooLong', 0x21: 'busyRepeatRequest',
    0x22: 'conditionsNotCorrect', 0x31: 'requestOutOfRange', 0x33: 'securityAccessDenied',
    0x78: 'responsePending', 0x7E: 'subFunctionNotSupportedInActiveSession', 0x7F: 'serviceNotSupportedInActiveSession',
  };

  function bytesOf(hex) {
    const out = [];
    for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.substr(i, 2), 16));
    return out;
  }

  // Prebere odgovor na "22 <did>": {status:'ok'|'nrc'|'nodata'|'invalid', bytes?, nrc?, nrcName?}
  function parseUds(raw, did) {
    const D = String(did).toUpperCase();
    const hi = parseInt(D.slice(0, 2), 16), lo = parseInt(D.slice(2, 4), 16);
    const ls = OBD.lines(raw);
    if (!ls.length) return { status: 'nodata' };
    let msgs;
    const framedRe = /^[0-9A-F]:/;
    if (ls.some(l => framedRe.test(l))) {
      const lenLine = ls.find(l => /^[0-9A-F]{3}$/.test(l));
      let b = bytesOf(ls.filter(l => framedRe.test(l)).map(l => l.split(':')[1]).join(''));
      if (lenLine) b = b.slice(0, parseInt(lenLine, 16));
      msgs = [b];
    } else msgs = ls.map(bytesOf);
    let nrc = null, wrong = false;
    for (const b of msgs) {
      for (let i = 0; i <= 3 && i + 2 < b.length; i++) {
        if (b[i] === 0x62 && b[i + 1] === hi && b[i + 2] === lo) return { status: 'ok', bytes: b.slice(i + 3) };
        if (b[i] === 0x7F && b[i + 1] === 0x22) {
          if (b[i + 2] !== 0x78) nrc = b[i + 2];
          break;
        }
        if (b[i] === 0x62) wrong = true;
      }
    }
    if (nrc != null) return { status: 'nrc', nrc, nrcName: NRC_NAMES[nrc] || ('nrc0x' + nrc.toString(16).toUpperCase()) };
    if (wrong) return { status: 'invalid' };
    return { status: 'nodata' };
  }

  // Ali zavrnitev nakazuje, da bi podatek deloval šele v drugi seji (ki je namerno ne odpiramo).
  const needsOtherSession = p => !!p && p.status === 'nrc' && [0x7E, 0x7F, 0x33].includes(p.nrc);

  // ---------- Branje po tabeli ----------
  // source: ELM327 datasheet (AT SH, AT CRA, AT FC SH/SD/SM, AT CEA) · confidence: high
  // source: OVMS (BMW: ATCEA<ea>, ATFCSH6F1, ATFCSD<ea>30..., ATFCSM1) · confidence: medium
  const isStd = id => /^7E[0-7]$/.test(id);

  async function selectModule(send, r, st) {
    const cmds = ['ATSH' + r.reqId, 'ATCRA' + r.resId];
    if (r.ext) cmds.push('ATCEA' + r.ext); else if (st.ext) cmds.push('ATCEA');
    const needFc = !!r.ext || !isStd(r.reqId);
    if (needFc) cmds.push('ATFCSH' + r.reqId, 'ATFCSD' + (r.ext || '') + '300000', 'ATFCSM1');
    else if (st.fc) cmds.push('ATFCSM0');
    let ok = true;
    for (const c of cmds) {
      const res = await send(c);
      if (/\?|ERROR/i.test(res)) ok = false;
    }
    st.ext = !!r.ext; st.fc = needFc;
    if (r.ext) st.everExt = true;
    return ok;
  }

  async function restore(send, st) {
    const cmds = ['ATFCSM0'];
    if (st.everExt) cmds.push('ATCEA');
    cmds.push('ATCRA', 'ATAR', 'ATSH7DF', 'ATH0');
    for (const c of cmds) await send(c);
  }

  async function readTable(ctx, rows) {
    const cancelled = () => !!(ctx.cancelled && ctx.cancelled());
    const step = ctx.onStep || (() => {});
    const send = async c => {
      let r;
      try { r = await ctx.send(c); } catch (e) { r = 'ERROR ' + (e && e.message); }
      return String(r == null ? '' : r);
    };
    const values = {}, reads = [], missed = [];
    let adapterProblem = false;
    const st = { ext: false, fc: false, everExt: false };
    const mods = [];
    rows.forEach(r => { if (!mods.includes(r.module)) mods.push(r.module); });
    try {
      for (const mod of mods) {
        if (cancelled()) break;
        const mrows = rows.filter(r => r.module === mod);
        const def = MODULES[mrows[0].brand][mod];
        step('Globlji pregled: ' + def.sl);
        if (!(await selectModule(send, mrows[0], st))) {
          adapterProblem = true;
          mrows.forEach(r => missed.push({ key: r.key, module: mod, did: r.did, reason: 'adapter' }));
          continue;
        }
        const dids = [];
        mrows.forEach(r => { if (!dids.includes(r.did)) dids.push(r.did); });
        let misses = 0;
        for (const did of dids) {
          const drows = mrows.filter(r => r.did === did);
          if (drows.every(r => values[r.key] != null)) continue;
          if (cancelled()) break;
          if (misses >= 2) { drows.forEach(r => missed.push({ key: r.key, module: mod, did, reason: 'noResponse' })); continue; }
          const raw = await send('22' + did);
          const p = parseUds(raw, did);
          misses = p.status === 'nodata' ? misses + 1 : 0;
          reads.push({ module: mod, reqId: drows[0].reqId, ext: drows[0].ext, did, status: p.status, nrc: p.nrcName || null,
            raw: raw.replace(/[\r\n]+/g, ' | ').replace(/>/g, '').trim() });
          for (const r of drows) {
            if (values[r.key] != null) continue;
            const v = p.status === 'ok' ? decodeRow(r, p.bytes) : null;
            if (v != null) {
              values[r.key] = { value: v, unit: r.unit, module: mod, did, confidence: r.confidence, name: r.name,
                slovenianName: r.slovenianName, source: r.source };
            } else {
              missed.push({ key: r.key, module: mod, did, reason: p.status === 'nrc' ? p.nrcName : p.status === 'ok' ? 'decode' : p.status,
                otherSession: needsOtherSession(p) });
            }
          }
        }
      }
    } finally {
      await restore(send, st);
    }
    const unavailable = missed.filter((u, i) => values[u.key] == null || u.did !== values[u.key].did)
      .filter((u, i, a) => a.findIndex(x => x.key === u.key && x.did === u.did) === i);
    return { values, reads, unavailable, adapterProblem, cancelled: cancelled() };
  }

  // ---------- Pomožno za besedila ----------
  const r1 = x => Math.round(x * 10) / 10;
  const dec = (x, d) => (Math.round(x * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d).replace('.', ',');
  const fmtKm = n => String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const isNum = x => typeof x === 'number' && isFinite(x);
  const ODO_LABEL = {
    engine: 'motor', cluster: 'armaturna plošča', gearbox: 'menjalnik', gateway: 'gateway', body: 'karoserijski modul',
    manual: 'ročno vpisano', absBrakeDry: 'ABS (sušenje zavor)', tpmsAdapt: 'ABS (nastavitev tlaka pnevmatik)',
  };
  const lbl = k => ODO_LABEL[k] || k;
  const reliable = c => c === 'high' || c === 'medium';

  // ---------- Ocena: kilometri ----------
  function odometerFindings(odos, odoManual, events) {
    const f = [];
    const all = Object.entries(odos || {}).filter(([, o]) => o && isNum(o.value) && o.value > 0);
    const rel = all.filter(([, o]) => reliable(o.confidence)).map(([k, o]) => [k, o.value]);
    if (isNum(odoManual) && odoManual > 0) rel.push(['manual', odoManual]);
    const low = all.filter(([, o]) => !reliable(o.confidence));
    const list = arr => arr.map(([k, v]) => lbl(k) + ' ' + fmtKm(v) + ' km').join(', ');
    if (rel.length >= 2) {
      const vals = rel.map(x => x[1]);
      const spread = Math.max(...vals) - Math.min(...vals);
      if (spread > 1000) {
        f.push({ level: 'red', title: 'Kilometri v krmilnikih se ne ujemajo (razlika ' + fmtKm(spread) + ' km)',
          detail: 'Različni krmilniki hranijo različne kilometre: ' + list(rel) + '. Možno je previjanje kilometrov ' +
            'ali zamenjan krmilnik (npr. rabljena armaturna plošča ali menjalnik). Zahtevaj servisno zgodovino in pojasnilo.' });
      } else {
        f.push({ level: 'info', title: 'Kilometri v krmilnikih se ujemajo (' + fmtKm(Math.max(...vals)) + ' km)', detail: list(rel) + '.' });
      }
    } else if (rel.length === 1) {
      f.push({ level: 'info', title: 'Kilometri (' + lbl(rel[0][0]) + '): ' + fmtKm(rel[0][1]) + ' km',
        detail: 'Iz drugih krmilnikov kilometrov ni bilo mogoče prebrati, zato primerjava ni možna.' });
    }
    if (low.length) {
      const vals = rel.map(x => x[1]).sort((a, b) => a - b);
      const med = vals.length ? vals[Math.floor(vals.length / 2)] : null;
      for (const [k, o] of low) {
        if (med != null && Math.abs(o.value - med) > 1000) {
          f.push({ level: 'yellow', title: 'Kilometri v krmilniku "' + lbl(k) + '" odstopajo (' + fmtKm(o.value) + ' km)',
            detail: 'Drugi krmilniki kažejo okoli ' + fmtKm(med) + ' km. Ta podatek je manj zanesljiv (zapis ni preverjen), ' +
              'zato ga preveri z diagnostiko proizvajalca, preden kaj skleneš.' });
        }
      }
    }
    // Kilometri, zabeleženi ob dogodku, ne morejo biti večji od trenutnih.
    const ref = (odos && odos.cluster && isNum(odos.cluster.value) && odos.cluster.value > 0) ? odos.cluster.value
      : (isNum(odoManual) && odoManual > 0) ? odoManual
      : (rel.length ? Math.min(...rel.map(x => x[1])) : null);
    if (ref != null) {
      const over = Object.entries(events || {})
        .filter(([, o]) => o && isNum(o.value) && o.value > ref + 1000);
      if (over.length) {
        const top = Math.max(...over.map(([, o]) => o.value));
        f.push({ level: 'yellow', title: 'ABS je zabeležil ' + fmtKm(top) + ' km – več kot števec (' + fmtKm(ref) + ' km)',
          detail: 'Ob dogodkih v preteklosti so bili zapisani višji kilometri, kot jih avto kaže zdaj: ' +
            over.map(([k, o]) => lbl(k) + ' ' + fmtKm(o.value) + ' km').join(', ') + '. ' +
            'To je znak previjanja kilometrov ali zamenjanega krmilnika. Podatek ni preverjen na pravem avtu – preveri z diagnostiko proizvajalca.' });
      }
    }
    return f;
  }

  // ---------- Ocena: DPF ----------
  // Saje: regeneracija se pri VAG TDI začne pri ~20–24 g (pri T6 ~30 g), "100 %" je ~40–45 g.
  // source: https://www.seatcupra.net/forums/threads/vag-dpf-values-after-clean-forced-regen.478252/ · confidence: medium
  // source: https://www.t6forum.com/threads/t6_measured-monitoring-dpf-regeneration-dpf-condition-egr-operation.39401 · confidence: medium
  const SOOT_YELLOW = 24, SOOT_RED = 40;
  // Pepel: meja 70 g za 1.6/2.0 CR-TDI (80 g nekateri, 110 g T6, 60 g PD brez aditiva); nad mejo menjava/čiščenje.
  // source: https://community.dieselschrauber.org/en/viewtopic.php?p=143178 · confidence: medium
  const ASH_DEFAULT_LIMIT = 70, ASH_RED = 0.9, ASH_YELLOW = 0.7;

  function dpfFindings(d) {
    d = d || {};
    const f = [];
    const soots = [d.sootCalc, d.sootMeas].filter(isNum);
    const soot = soots.length ? Math.max(...soots) : null;
    const ash = isNum(d.ash) ? d.ash : null;
    if (soot == null && ash == null && !isNum(d.kmSinceRegen)) {
      return [{ level: 'info', title: 'Podatki o filtru delcev (DPF) niso na voljo',
        detail: 'Krmilnik motorja teh podatkov ni dal v osnovni diagnostični seji. Pri starejših TDI (približno 2008–2014) so ' +
          'dostopni le v razširjeni seji, ki je ta aplikacija namerno ne odpira. Stanje DPF preveri s VCDS/OBDeleven.' }];
    }
    if (soot != null) {
      if (soot >= SOOT_RED) {
        f.push({ level: 'red', title: 'Filter delcev (DPF) poln saj (' + dec(soot, 1) + ' g)',
          detail: 'Količina saj je nad mejo, pri kateri je filter praktično poln (~40 g). Grozi zamašitev in prisilna ' +
            'servisna regeneracija ali menjava. Vprašaj, zakaj se regeneracije ne izvajajo (kratke vožnje, okvara senzorja, EGR).' });
      } else if (soot >= SOOT_YELLOW) {
        f.push({ level: 'yellow', title: 'Filter delcev (DPF) skoraj poln saj (' + dec(soot, 1) + ' g)',
          detail: 'Pri tej količini (~24 g) bi moral motor sam začeti regeneracijo. Po daljši vožnji (20+ minut po ' +
            'avtocesti) ponovi meritev: saje bi morale pasti pod ~5 g. Če ne padejo, je z regeneracijo nekaj narobe.' });
      }
    }
    if (ash != null) {
      const lim = isNum(d.ashLimit) && d.ashLimit >= 20 && d.ashLimit <= 500 ? d.ashLimit : ASH_DEFAULT_LIMIT;
      const pct = Math.round(ash / lim * 100);
      const limTxt = isNum(d.ashLimit) && lim === d.ashLimit ? 'meja tega krmilnika je ' + dec(lim, 0) + ' g'
        : 'običajna meja za 1.6/2.0 TDI je ~70 g';
      if (ash >= lim * ASH_RED) {
        f.push({ level: 'red', title: 'Veliko pepela v filtru delcev (' + dec(ash, 1) + ' g)',
          detail: 'Pepel iz olja se ne izžge z regeneracijo; ' + limTxt + ' (zdaj ' + pct + ' %). Filter bo kmalu treba ' +
            'zamenjati ali strojno očistiti – drago popravilo. Upoštevaj pri ceni.' });
      } else if (ash >= lim * ASH_YELLOW) {
        f.push({ level: 'yellow', title: 'Precej pepela v filtru delcev (' + dec(ash, 1) + ' g)',
          detail: 'Pepel iz olja se ne izžge; ' + limTxt + ' (zdaj ' + pct + ' %). Filter se približuje koncu življenjske dobe.' });
      }
    }
    const parts = [];
    if (soot != null) parts.push(dec(soot, 1) + ' g saj');
    if (ash != null) parts.push(dec(ash, 1) + ' g pepela');
    if (isNum(d.kmSinceRegen)) parts.push(fmtKm(d.kmSinceRegen) + ' km od regeneracije');
    const det = [];
    if (isNum(d.sootMeas)) det.push('izmerjene saje ' + dec(d.sootMeas, 1) + ' g');
    if (isNum(d.sootCalc)) det.push('izračunane saje ' + dec(d.sootCalc, 1) + ' g');
    if (isNum(d.ashLimit)) det.push('meja pepela ' + dec(d.ashLimit, 0) + ' g');
    if (isNum(d.hSinceRegen)) det.push(dec(d.hSinceRegen, 1) + ' h od zadnje regeneracije');
    if (isNum(d.interruptedRegens)) det.push('prekinjenih regeneracij: ' + d.interruptedRegens);
    f.push({ level: 'info', title: 'Filter delcev: ' + parts.join(', '), detail: det.join(', ') + (det.length ? '.' : '') });
    return f;
  }

  // ---------- Ocena: injektorji ----------
  // "Vrednosti pod 2 mg so dobre" (odstopanje v prostem teku). source: https://community.dieselschrauber.org/en/viewtopic.php?p=247129 · confidence: low
  const INJ_LIMIT = 2.0;
  function injectorFindings(inj, oilTemp) {
    const f = [];
    const cyl = [1, 2, 3, 4].map(n => [n, inj && inj['cyl' + n]]).filter(([, v]) => isNum(v));
    if (!cyl.length) return f;
    const cold = isNum(oilTemp) && oilTemp < 70;
    const sgn = v => (v > 0 ? '+' : '') + dec(v, 2);
    for (const [n, v] of cyl) {
      if (Math.abs(v) > INJ_LIMIT) {
        f.push({ level: cold ? 'info' : 'yellow', title: 'Odstopanje injektorja valj ' + n + ': ' + sgn(v) + ' mg',
          detail: (cold ? 'Motor še ni ogret (olje ' + dec(oilTemp, 0) + ' °C) – ponovi na ogretem motorju v prostem teku. ' : '') +
            'Vrednosti do ±2 mg so normalne. Večje odstopanje pomeni, da krmilnik popravlja ta injektor (obraba, puščanje, mehanska napaka). ' +
            'Pred nakupom naj injektorje preveri serviser.' });
      }
    }
    f.push({ level: 'info', title: 'Odstopanja injektorjev: ' + cyl.map(([, v]) => sgn(v)).join(' / ') + ' mg',
      detail: 'Merjeno v prostem teku na ogretem motorju je pomembno; normalno do ±2 mg na valj.' });
    return f;
  }

  // ---------- Ocena: servis ----------
  function serviceCompute(s) {
    s = Object.assign({}, s || {});
    if (isNum(s.oilKmInterval) && isNum(s.oilKmSince) && s.oilKmInterval > 0) s.oilKmLeft = s.oilKmInterval - s.oilKmSince;
    if (isNum(s.oilDaysInterval) && isNum(s.oilDaysSince) && s.oilDaysInterval > 0) s.oilDaysLeft = s.oilDaysInterval - s.oilDaysSince;
    if (isNum(s.inspKmInterval) && isNum(s.inspKmSince) && s.inspKmInterval > 0) s.inspKmLeft = s.inspKmInterval - s.inspKmSince;
    if (isNum(s.inspDaysInterval) && isNum(s.inspDaysSince) && s.inspDaysInterval > 0) s.inspDaysLeft = s.inspDaysInterval - s.inspDaysSince;
    return s;
  }

  function serviceFindings(raw) {
    const s = serviceCompute(raw);
    const f = [];
    const one = (name, km, days) => {
      if (!isNum(km) && !isNum(days)) return;
      const left = [isNum(km) ? fmtKm(km) + ' km' : null, isNum(days) ? days + ' dni' : null].filter(Boolean).join(' / ');
      if ((isNum(km) && km < 0) || (isNum(days) && days < 0)) {
        const t = isNum(km) && km < 0 ? fmtKm(-km) + ' km' : (-days) + ' dni';
        f.push({ level: 'yellow', title: name + ' zamuja ' + t,
          detail: 'Po podatkih armaturne plošče je ' + name.toLowerCase() + ' zapadel. Računaj s stroški servisa ali zahtevaj, da ga prodajalec opravi.' });
      } else if ((isNum(km) && km < 1500) || (isNum(days) && days < 30)) {
        f.push({ level: 'info', title: name + ' kmalu (čez ' + left + ')', detail: 'Računaj s stroškom servisa v kratkem.' });
      } else {
        f.push({ level: 'info', title: 'Do ' + (name === 'Servis olja' ? 'servisa olja' : 'pregleda') + ': ' + left, detail: 'Podatek iz armaturne plošče.' });
      }
    };
    one('Servis olja', s.oilKmLeft, s.oilDaysLeft);
    one('Pregled', s.inspKmLeft, s.inspDaysLeft);
    return f;
  }

  // ---------- Ocena: akumulator ----------
  // Prag 50 % je naša ocena (ni iz vira): pod polovico je akumulator izpraznjen ali iztrošen.
  function batteryFindingsVag(b) {
    b = b || {};
    const f = [];
    const det = [];
    if (isNum(b.voltage)) det.push('napetost ' + dec(b.voltage, 1) + ' V');
    if (isNum(b.restVoltage)) det.push('v mirovanju ' + dec(b.restVoltage, 1) + ' V');
    if (isNum(b.temp)) det.push('temperatura ' + dec(b.temp, 0) + ' °C');
    if (isNum(b.soc)) {
      if (b.soc < 50) {
        f.push({ level: 'yellow', title: 'Akumulator napolnjen le ' + dec(b.soc, 0) + ' %',
          detail: 'Upravljanje energije v avtu ocenjuje nizko napolnjenost (' + det.join(', ') + '). Akumulator je izpraznjen ' +
            'ali iztrošen; po daljši vožnji preveri znova ali ga testiraj s testerjem.' });
      } else {
        f.push({ level: 'info', title: 'Akumulator: ' + dec(b.soc, 0) + ' % napolnjen', detail: det.join(', ') + (det.length ? '.' : '') });
      }
    } else if (det.length) {
      f.push({ level: 'info', title: 'Akumulator: ' + det[0], detail: det.join(', ') + '.' });
    }
    return f;
  }

  function batteryFindingsBmw(b, odos) {
    b = b || {};
    const f = [];
    const det = [];
    if (isNum(b.ibsVoltage)) det.push('napetost ' + dec(b.ibsVoltage, 2) + ' V');
    if (isNum(b.ibsCurrent)) det.push('tok ' + dec(b.ibsCurrent, 1) + ' A');
    if (isNum(b.ibsTemp)) det.push('temperatura ' + dec(b.ibsTemp, 0) + ' °C');
    if (isNum(b.soc)) det.push('napolnjenost ' + dec(b.soc, 0) + ' % (nezanesljiv podatek)');
    const o = odos || {};
    const ref = [o.cluster, o.engine].find(x => x && isNum(x.value) && x.value > 0);
    const extra = det.length ? ' Senzor akumulatorja: ' + det.join(', ') + '.' : '';
    if (isNum(b.installKm)) {
      if (b.installKm === 0) {
        f.push({ level: 'info', title: 'Menjava akumulatorja ni registrirana (0 km)',
          detail: 'Krmilnik nima zapisa o registraciji novega akumulatorja: originalen akumulator ali menjava brez registracije.' + extra });
      } else if (ref && b.installKm > ref.value + 1000) {
        f.push({ level: 'yellow', title: 'Registracija akumulatorja pri ' + fmtKm(b.installKm) + ' km je višja od števca (' + fmtKm(ref.value) + ' km)',
          detail: 'Krmilnik je akumulator registriral pri več kilometrih, kot jih avto kaže zdaj. Možno previjanje kilometrov ali zamenjan krmilnik.' + extra });
      } else {
        f.push({ level: 'info', title: 'Akumulator registriran pri ' + fmtKm(b.installKm) + ' km' + (ref ? ' (pred ' + fmtKm(ref.value - b.installKm) + ' km)' : ''),
          detail: 'BMW mora nov akumulator registrirati v krmilniku. Zapis pove, kdaj je bil nazadnje zamenjan.' + extra });
      }
    } else if (det.length) {
      f.push({ level: 'info', title: 'Akumulator (senzor IBS): ' + det[0], detail: det.join(', ') + '.' });
    }
    return f;
  }

  // ---------- Glavni vstop ----------
  const VAG_MAKES = ['Volkswagen', 'Audi', 'Škoda', 'Skoda', 'Seat', 'Cupra'];
  const BMW_MAKES = ['BMW', 'Mini', 'MINI'];
  function profileFor(make) {
    if (VAG_MAKES.includes(make)) return 'VAG';
    if (BMW_MAKES.includes(make)) return 'BMW';
    return null;
  }

  const ORDER = { red: 0, yellow: 1, info: 2 };
  const GROUP = { odo: 'odometers', odoEvent: 'odoEvents', dpf: 'dpf', inj: 'injectors', temps: 'temps', service: 'service', battery: 'battery' };

  async function runBrandChecks(ctx) {
    ctx = ctx || {};
    const profile = profileFor(ctx.make);
    if (!profile) {
      return { data: {}, findings: [{ level: 'info', title: 'Globlji podatki za to znamko še niso podprti',
        detail: 'Za znamko ' + (ctx.make || 'neznano') + ' aplikacija zaenkrat bere samo splošne podatke OBD-II.' }] };
    }
    const proto = ctx.protocol == null ? '' : String(ctx.protocol).replace(/^A/i, '');
    if (ctx.isCan === false || (proto && !/^[68]$/.test(proto))) {
      return { data: { profile, skipped: 'not-can-11bit' }, findings: [{ level: 'info',
        title: 'Globlji podatki niso na voljo (avto ne uporablja vodila CAN)',
        detail: 'Proizvajalčeve podatke beremo samo prek 11-bitnega vodila CAN (večina avtov od ~2008).' }] };
    }

    const rows = IDENTIFIERS.filter(r => r.brand === profile && (!r.diesel || ctx.diesel !== false));
    const res = await readTable(ctx, rows);
    const data = { profile, values: res.values, reads: res.reads, unavailable: res.unavailable, notImplemented: NOT_IMPLEMENTED.filter(n => n.brand === profile) };
    Object.values(GROUP).forEach(g => { data[g] = {}; });
    for (const [key, v] of Object.entries(res.values)) {
      const [grp, sub] = key.split('.');
      const g = GROUP[grp];
      if (!g) continue;
      data[g][sub] = (grp === 'odo' || grp === 'odoEvent') ? { value: v.value, confidence: v.confidence, did: v.did, module: v.module } : v.value;
    }
    data.service = serviceCompute(data.service);
    if (data.temps.engineOil == null && data.temps.engineOilCluster != null) data.temps.engineOil = data.temps.engineOilCluster;
    data.odoManual = isNum(ctx.odoManual) ? ctx.odoManual : null;

    const f = [];
    if (!res.reads.some(x => x.status === 'ok')) {
      f.push({ level: 'info', title: res.adapterProblem ? 'Adapter ne podpira ukazov za globlji pregled' : 'Krmilniki niso odgovorili na proizvajalčeve zahteve',
        detail: res.adapterProblem ? 'Adapter zavrne ukaze za naslavljanje krmilnikov (npr. ATCEA pri BMW). Potreben je novejši adapter (ELM327 v1.4b ali boljši).'
          : 'Ta avto ali krmilnik ne pozna teh identifikatorjev v osnovni seji. To ni napaka avta.' });
    }
    f.push(...odometerFindings(data.odometers, data.odoManual, data.odoEvents));
    if (profile === 'VAG') {
      const hasDpf = Object.keys(data.dpf).length > 0;
      if (ctx.diesel === true || hasDpf) f.push(...dpfFindings(data.dpf));
      const inj = injectorFindings(data.injectors, data.temps.engineOil);
      if (!inj.length && ctx.diesel === true) {
        inj.push({ level: 'info', title: 'Odstopanja injektorjev niso na voljo',
          detail: 'Za ta motor nimamo preverjenega podatka (znan je le za starejše CR TDI).' });
      }
      f.push(...inj);
      f.push(...serviceFindings(data.service));
      f.push(...batteryFindingsVag(data.battery));
      const t = [];
      if (isNum(data.temps.engineOil)) t.push('motorno olje ' + dec(data.temps.engineOil, 0) + ' °C');
      if (isNum(data.temps.gearboxOil)) t.push('olje menjalnika ' + dec(data.temps.gearboxOil, 0) + ' °C (nepreverjen zapis)');
      if (t.length) f.push({ level: 'info', title: 'Temperature: ' + t.join(', '), detail: 'Za meritve injektorjev in DPF naj bo motor ogret (olje nad 70 °C).' });
    } else {
      f.push(...batteryFindingsBmw(data.battery, data.odometers));
    }
    if (res.cancelled) f.push({ level: 'info', title: 'Globlji pregled prekinjen', detail: 'Prebrani so le delni podatki.' });
    f.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
    return { data, findings: f };
  }

  // ---------- Simulator ----------
  const hx = (n, bytes) => Math.round(n).toString(16).toUpperCase().padStart(bytes * 2, '0');
  // ISO-TP prikaz ELM327 (ATH0, ATCAF1): dolžina, okvirji "0:", "1:" ..., polnilo AA.
  function isoTp(hex) {
    const b = hex.match(/../g);
    if (b.length <= 7) return hex;
    const out = [hx(b.length, 2).slice(1)];
    for (let i = 0, fr = 0; i < b.length; fr++) {
      const n = fr === 0 ? 6 : 7;
      const chunk = b.slice(i, i + n);
      while (chunk.length < n) chunk.push('AA');
      out.push((fr & 15).toString(16).toUpperCase() + ':' + chunk.join(''));
      i += n;
    }
    return out.join('\r');
  }
  const tpms = (last, prev) => isoTp('621821' + '00' + hx(last, 4) + hx(prev, 4) + hx(prev - 20000, 4) + hx(prev - 40000, 4) +
    hx(last - 5000, 4) + '00000000'.repeat(3) + '00'.repeat(8));

  function vagSim(o) {
    return {
      '7E0': {
        '22295A': '62295A' + hx(o.odoEngine, 3),
        '221ABE': '621ABE' + hx(o.sootMeas * 100, 2),
        '222609': '622609' + hx(o.sootCalc * 100, 2),
        '221ABA': '621ABA' + hx(o.kmRegen * 10, 2),
        '221ABD': '621ABD' + hx(o.ash * 8388608, 4),
        '221ABF': '621ABF' + hx(70 * 128, 2),
        '221ABB': '621ABB' + hx(2400, 2),
        '221AC3': '7F2231',
        '221AC9': '621AC9' + hx(o.interrupted, 1),
        '2210FF': '6210FF0005', '221105': '621105FFF6', '221100': '621100000C', '221104': '621104FFFB',
        '2211BE': '6211BE' + hx((85 + 273.1) * 10, 2),
      },
      '7E1': {
        '223841': '623841' + hx(o.odoGearbox * 10, 4),
        '222104': '6221046E',
      },
      '714': {
        '222203': '622203' + hx(o.odoCluster, 3),
        '22202F': '62202F93',
        '222243': '622243' + hx(5000, 3), '222244': '6222440078',
        '2222A0': '6222A0' + hx(150, 2), '2222A1': '6222A1' + hx(365, 2),
        '2222A6': '6222A6' + hx(50, 2), '2222A7': '6222A70078',
        '2222A4': '6222A4' + hx(300, 2), '2222A5': '6222A5' + hx(730, 2),
      },
      '710': {
        '222A0A': '622A0A3C' + hx(o.odoGateway, 3),
        '222A07': '622A07' + hx((12.6 - 4) * 1000, 2),
        '222A0C': '622A0C52',
        '222A10': '622A1023',
        '222A0B': '622A0B3A',
      },
      '713': {
        '22180E': '62180E00' + hx(o.absBrakeDry, 3),
        '221821': tpms(o.tpmsLast, o.tpmsLast - 20000),
      },
    };
  }

  const SIM_BY_HEADER = {
    // VW Golf 7 2.0 TDI, 123.456 km, vse v redu
    healthy: vagSim({ odoEngine: 123456, odoCluster: 123456, odoGearbox: 123450, odoGateway: 123455,
      sootMeas: 8.5, sootCalc: 9.2, kmRegen: 245.3, ash: 18, interrupted: 1, absBrakeDry: 123000, tpmsLast: 120000 }),
    // Ista vrsta avta: saje blizu meje, veliko pepela, armatura previta na 98.000 km
    faulty: vagSim({ odoEngine: 187400, odoCluster: 98000, odoGearbox: 187380, odoGateway: 187390,
      sootMeas: 29.8, sootCalc: 31.5, kmRegen: 410, ash: 66, interrupted: 6, absBrakeDry: 186900, tpmsLast: 180000 }),
    // BMW F30, 123.456 km, akumulator registriran pri 110.000 km
    bmw: {
      '6F1:12': {
        '22558E': '62558E' + hx(123456, 4),
        '2259A2': '6259A2' + hx(11000, 2),
        '2259A3': '6259A31A2B',
        '22402B': '62402B' + hx(200, 2) + hx((12.5 - 6) * 4000, 2) + hx(198 * 12.5, 2),
        '225916': '7F2231',
      },
      '6F1:60': { '22D10D': '62D10D' + hx(123456, 4) + hx(123456, 4) },
      '6F1:40': { '221700': '621700' + hx(123456, 4) },
      '6F1:18': { '22DA23': '62DA23' + hx(123456 / 8, 4) },
    },
  };

  const flat = byHdr => Object.assign({}, ...Object.values(byHdr));
  const SIM = { healthy: flat(SIM_BY_HEADER.healthy), faulty: flat(SIM_BY_HEADER.faulty) };

  // Tovarna za simulator, ki upošteva trenutni ATSH (in ATCEA pri BMW).
  function simTransport(scenario) {
    const byHdr = SIM_BY_HEADER[scenario] || SIM_BY_HEADER.healthy;
    let hdr = '7DF', ext = null;
    return {
      async send(cmd) {
        const c = String(cmd).replace(/\s+/g, '').toUpperCase();
        if (c.startsWith('ATSH')) hdr = c.slice(4);
        else if (c === 'ATCEA') ext = null;
        else if (c.startsWith('ATCEA')) ext = c.slice(5);
        if (c.startsWith('AT')) return 'OK\r\r>';
        const map = byHdr[ext ? hdr + ':' + ext : hdr] || {};
        return (map[c] || 'NO DATA') + '\r\r>';
      },
    };
  }

  const api = {
    runBrandChecks, profileFor, IDENTIFIERS, MODULES, NOT_IMPLEMENTED, NRC_NAMES,
    parseFormula, evalFormula, decodeRow, parseUds, needsOtherSession, readTable,
    odometerFindings, dpfFindings, injectorFindings, serviceFindings, serviceCompute, batteryFindingsVag, batteryFindingsBmw,
    SIM, SIM_BY_HEADER, simTransport,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OBDBrands = api;
})(typeof window !== 'undefined' ? window : globalThis);
