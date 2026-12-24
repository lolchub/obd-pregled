// Vmesnik aplikacije: vodenje pregleda, prikaz poročila in zgodovina po VIN.
{
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, unit = '', dec) => v == null ? '–' : Number(v).toLocaleString('sl-SI', { minimumFractionDigits: dec || 0, maximumFractionDigits: dec ?? 1 }) + (unit ? ' ' + unit : '');
  const KEY = 'obd-pregledi-v1';
  const LABEL = { green: 'Brez opaženih težav', yellow: 'Preveri pred odkupom', red: 'Resne težave ali skrite napake' };

  // ---------- Shranjevanje ----------
  let history = [];
  let storeOk = true;
  function load() {
    try { history = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(history)) history = []; }
    catch (e) { history = []; storeOk = false; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(history)); storeOk = true; }
    catch (e) { storeOk = false; }
    $('storeNote').textContent = storeOk
      ? 'Pregledi so shranjeni v tem brskalniku na tej napravi. Za varnostno kopijo občasno uporabi »Izvozi vse«.'
      : 'Shranjevanje v tem brskalniku ni na voljo. Poročilo natisni ali izvozi, sicer se izgubi.';
    renderHistory();
    checkBackup();
  }

  // ---------- Vir podatkov ----------
  const src = $('src');
  const bt = window.OBDBle && OBDBle.supportedHere();
  src.innerHTML = '<option value="ble"' + (bt ? '' : ' disabled') + '>Bluetooth OBD adapter</option>' +
    Object.entries(OBDSim.SCENARIOS).map(([k, s]) => '<option value="sim:' + k + '">Simulator: ' + esc(s.label) + '</option>').join('');
  src.value = bt ? 'ble' : 'sim:healthy';
  if (!bt) $('btwarn').textContent = 'Bluetooth tukaj ni na voljo. Za pravi avto odpri aplikacijo v Chromu na Androidu.';

  // ---------- Okno za navodila ----------
  function prompt(text) {
    return new Promise(res => {
      $('modalTxt').textContent = text;
      $('modal').classList.add('on');
      $('modalOk').focus();
      $('modalOk').onclick = () => { $('modal').classList.remove('on'); res(); };
    });
  }

  // ---------- Pregled ----------
  let running = false, cancel = false, transport = null;

  async function start() {
    if (running) return;
    $('err').textContent = '';
    const odoRaw = $('odo').value.replace(/[^\d]/g, '');
    const odoManual = odoRaw ? parseInt(odoRaw, 10) : null;
    running = true; cancel = false;
    $('go').disabled = true; $('stop').classList.remove('hide');
    try {
      const v = src.value;
      if (v === 'ble') {
        $('stepTxt').textContent = 'Izberi adapter na seznamu (običajno OBDII, vLinker, IOS-Vlink ali podobno).';
        transport = await OBDBle.connect(() => { if (running) $('err').textContent = 'Povezava z adapterjem je bila prekinjena.'; });
      } else {
        transport = OBDSim.create(v.slice(4), { delay: 40 });
      }
      const sim = v !== 'ble';
      const sc = sim ? v.slice(4) : null;
      // V simulatorju ima vsak del pregleda svoj simulator; na pravem avtu vsi uporabljajo isti adapter.
      const EXT = { healthy: ['healthy', 'healthy', 'healthy'], cleared: ['healthy', 'healthy', 'faulty'], faulty: ['faulty', 'faulty', 'healthy'], minimal: ['healthy', 'healthy', 'healthy'] };
      const [dS, cS, bS] = sim ? EXT[sc] : [];
      const cs = sim ? OBDChecks.simTransport(cS) : null;
      const checksCtx = ctx => sim
        ? Object.assign({}, ctx, { send: c => new Promise(r => setTimeout(r, 8)).then(() => cs.send(c)), now: cs.now, sleep: cs.sleep, timing: { pollMs: 0 }, prompt: async t => { await ctx.prompt(t); return cs.prompt(t); } })
        : Object.assign({}, ctx, { timing: { pollMs: 0 } });
      const stages = {
        engineOffStage: $('optDeep').checked ? ctx => OBDDiag.runDeepDiag(sim ? Object.assign({}, ctx, { send: OBDDiag.simTransport(dS).send }) : ctx) : null,
        startStage: $('optChecks').checked ? ctx => OBDChecks.crankTest(checksCtx(ctx)) : null,
        runningStage: async ctx => {
          const data = {}, findings = [];
          if ($('optChecks').checked) {
            const c = checksCtx(ctx);
            for (const n of ['loadTest', 'rpm2500Test', 'idleStabilityTest']) {
              if (ctx.cancelled()) break;
              try { const r = await OBDChecks[n](c); data[n] = r.data; findings.push(...r.findings); }
              catch (e) { findings.push({ level: 'info', title: 'Test ni uspel', detail: n + ': ' + (e && e.message || e) }); }
            }
          }
          if ($('optBrand').checked && !ctx.cancelled()) {
            ctx.onStep('Globlji podatki znamke');
            const r = await OBDBrands.runBrandChecks(sim ? Object.assign({}, ctx, { send: OBDBrands.simTransport(bS).send }) : ctx);
            data.brand = r.data; findings.push(...r.findings);
          }
          return { data, findings };
        },
      };
      const rep = await OBD.runInspection(transport, Object.assign({
        idleSeconds: sim ? Math.min(12, +$('dur').value / 5) : +$('dur').value,
        sampleMs: sim ? 150 : 1000,
        odoManual,
        prompt,
        cancelled: () => cancel,
        onStep: (t, p) => { $('stepTxt').textContent = t; if (p != null) $('prog').style.width = p + '%'; },
      }, stages));
      // Primerjave z zgodovino: isti avto (zaloga), isti modeli, program krmilnika
      const prev = rep.vin ? history.find(h => h.vin === rep.vin) : null;
      const more = OBD.compareWithPrevious(rep, prev).concat(OBD.compareWithSameModel(rep, history));
      const key = OBD.modelKey(rep);
      if (rep.extra.deep && rep.extra.deep.calibration && key) {
        const same = history.filter(h => h.vin !== rep.vin && OBD.modelKey(h) === key && h.extra && h.extra.deep)
          .map(h => ({ data: { deep: h.extra.deep } }));
        const cf = OBDDiag.compareCalibration(rep.extra.deep.calibration, same);
        if (cf) more.push(cf);
      }
      if (more.length) rep.result = Object.assign(OBD.combine(rep.result, more, rep.data), { limited: rep.result.limited });
      if (rep.extra.deep) delete rep.extra.deep.log;
      rep.id = Date.now().toString(36);
      rep.note = $('note').value.trim();
      rep.odoManual = odoManual;
      rep.source = sim ? 'Simulator' : (transport.name || 'Bluetooth');
      history.unshift(rep);
      save();
      show(rep);
      $('note').value = ''; $('odo').value = '';
    } catch (e) {
      const m = e && e.name === 'NotFoundError' ? 'Izbira adapterja je bila preklicana.' : (e && e.message) || String(e);
      $('err').textContent = m;
      $('stepTxt').textContent = 'Pregled ni uspel.';
    } finally {
      running = false;
      $('go').disabled = false; $('stop').classList.add('hide');
      if (transport) { transport.close(); transport = null; }
    }
  }
  $('go').addEventListener('click', start);
  $('stop').addEventListener('click', () => { cancel = true; $('stepTxt').textContent = 'Prekinjam ...'; });

  // ---------- Poročilo ----------
  function verdictHtml(r) {
    const o = r.result.overall;
    return '<div class="vlabel">' + esc(LABEL[o]) + '</div>' +
      '<div class="score">' + r.result.score + '<span style="font-size:.35em"> / 100</span></div>' +
      '<p>' + esc(r.vinInfo.valid ? r.vinInfo.make + (r.vinInfo.year ? ', letnik ' + r.vinInfo.year : '') : 'VIN ni bil prebran') + '</p>' +
      (r.result.limited ? '<p><b>Omejen pregled:</b> avto ne daje podatkov o monitorjih in brisanju napak.</p>' : '');
  }

  function previousOf(r) {
    if (!r.vin) return [];
    return history.filter(h => h.vin === r.vin && h.id !== r.id && h.at < r.at);
  }

  function show(r) {
    const d = r.data;
    const hv = $('heroVerdict');
    hv.className = 'verdict ' + r.result.overall;
    hv.innerHTML = verdictHtml(r);

    const prev = previousOf(r);
    const rows = [
      ['Km od brisanja napak', num(d.kmSinceClear, 'km')],
      ['Ogrevanja od brisanja', num(d.warmupsSinceClear)],
      ['Čas motorja od brisanja', d.minSinceClear == null ? '–' : num(Math.round(d.minSinceClear / 60), 'h')],
      ['Km s prižgano lučko', num(d.kmWithMil, 'km')],
      ['Km v krmilniku motorja', num(d.odometer, 'km')],
      ['Km na števcu (vpisano)', num(r.odoManual, 'km')],
      ['Akumulator (motor ugasnjen)', num(d.voltageOff, 'V', 1)],
      ['Polnjenje (motor prižgan)', num(d.voltageRun, 'V', 1)],
      ['Prosti tek', num(d.idle.rpmAvg && Math.round(d.idle.rpmAvg), 'vrt/min')],
      ['Hladilna tekočina (najvišja)', num(d.idle.coolantMax, '°C')],
      ['Dolgoročni popravek goriva', num(d.idle.ltft, '%')],
      ['Kratkoročni popravek goriva', num(d.idle.stft, '%')],
      ['Obremenitev v prostem teku', num(d.idle.load, '%')],
      ['Zunanja temperatura', num(d.outsideTemp, '°C')],
      ['Temperatura olja', num(d.oilTemp, '°C')],
    ];

    const mons = d.readiness ? d.readiness.monitors : [];
    const codes = [['Shranjene', d.stored], ['Čakajoče', d.pending], ['Trajne', d.permanent]];

    $('report').innerHTML =
      '<h2>Poročilo pregleda</h2>' +
      '<div class="panel"><div class="grid">' +
        '<div><div class="note">VIN</div><b><code>' + esc(r.vin || 'ni prebran') + '</code></b></div>' +
        '<div><div class="note">Vozilo</div><b>' + esc(r.vinInfo.valid ? r.vinInfo.make + ' ' + (r.vinInfo.year || '') : '–') + '</b></div>' +
        '<div><div class="note">Datum</div><b>' + esc(new Date(r.at).toLocaleString('sl-SI')) + '</b></div>' +
        '<div><div class="note">Vir</div><b>' + esc(r.source || '') + '</b></div>' +
      '</div>' + (r.note ? '<p style="margin-top:10px"><span class="note">Opomba:</span> ' + esc(r.note) + '</p>' : '') + '</div>' +
      '<div class="row noprint" style="margin-top:12px">' +
        '<button id="print">Natisni ali shrani PDF</button><button id="copy">Kopiraj povzetek</button>' +
        '<span id="copyMsg" class="note"></span></div>' +
      '<h2>Ugotovitve</h2>' +
      (r.result.findings.length ? r.result.findings.map(f =>
        '<div class="find"><span class="dot ' + f.level + '"></span><div><b>' + esc(f.title) + '</b><span class="mute">' + esc(f.detail) + '</span></div></div>').join('')
        : '<div class="find"><span class="dot green"></span><div><b>Ni opaženih težav</b><span class="mute">Brez kod napak, monitorji končani, akumulator in polnjenje v redu.</span></div></div>') +
      '<h2>Kode napak</h2><div class="grid">' + codes.map(([n, l]) =>
        '<div class="panel"><div class="note">' + n + '</div><b style="font-size:22px">' + (l.length ? l.map(esc).join(', ') : 'Ni') + '</b></div>').join('') + '</div>' +
      '<h2>Monitorji pripravljenosti</h2>' +
      (mons.length ? '<table><thead><tr><th>Sistem</th><th>Stanje</th></tr></thead><tbody>' + mons.map(m =>
        '<tr><td>' + esc(m.name) + '</td><td><span class="tag ' + (m.complete ? 'ok">Končan' : 'no">Ni končan') + '</span></td></tr>').join('') + '</tbody></table>'
        : '<p class="mute">Avto ne poroča stanja monitorjev.</p>') +
      '<h2>Meritve</h2><table><thead><tr><th>Podatek</th><th>Vrednost</th></tr></thead><tbody>' +
        rows.map(([a, b]) => '<tr><td>' + esc(a) + '</td><td><b>' + esc(b) + '</b></td></tr>').join('') + '</tbody></table>' +
      extraHtml(r) +
      (prev.length ? '<h2>Prejšnji pregledi tega avta</h2>' + prev.map(p =>
        '<div class="hist"><span class="dot ' + p.result.overall + '"></span><div><b>' + esc(new Date(p.at).toLocaleDateString('sl-SI')) + '</b> · ' + p.result.score + ' / 100 · ' + esc(num(p.data.kmSinceClear, 'km od brisanja')) + '</div><span></span></div>').join('') : '') +
      '<details style="margin-top:20px"><summary>Surovi odgovori adapterja (za razhroščevanje)</summary><pre>' +
        esc(r.log.map(l => l[0] + '  →  ' + l[1]).join('\n')) + '</pre></details>';

    $('report').classList.remove('hide');
    $('print').onclick = () => { try { window.print(); } catch (e) { $('copyMsg').textContent = 'Tiskanje tukaj ni na voljo.'; } };
    $('copy').onclick = async () => {
      try { await navigator.clipboard.writeText(summary(r)); $('copyMsg').textContent = 'Kopirano.'; }
      catch (e) { $('copyMsg').textContent = 'Kopiranje ni uspelo.'; }
    };
    $('report').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }


  function extraHtml(r) {
    const x = r.extra || {};
    let h = '';
    const deep = x.deep;
    if (deep && deep.modules && deep.modules.length) {
      const mods = deep.modules.filter(m => m.answered || (m.dtcs && m.dtcs.length));
      h += '<h2>Krmilniki</h2>' + (mods.length ? '<table><thead><tr><th>Krmilnik</th><th>Napake</th></tr></thead><tbody>' + mods.map(m =>
        '<tr><td>' + esc(m.label) + '</td><td>' + (m.dtcs.length ? m.dtcs.map(d => '<b>' + esc(d.code) + '</b> <span class="note">' + esc(d.state) + '</span>').join('<br>') : '<span class="tag ok">Brez napak</span>') + '</td></tr>').join('') + '</tbody></table>'
        : '<p class="mute">Noben dodatni krmilnik ni odgovoril.</p>') +
        '<p class="note">Prebranih ' + mods.length + ' od ' + deep.modules.length + ' preizkušenih naslovov.</p>';
    }
    if (deep && deep.misfire && deep.misfire.length) {
      const max = Math.max(20, ...deep.misfire.map(m => Math.max(m.ewma || 0, m.last || 0)));
      h += '<h2>Izpadi vžiga po valjih</h2><p class="note">Povprečje zadnjih vožnj (avto ga beleži sam). Zdrav motor ima 0.</p>' + deep.misfire.map(m =>
        '<div class="row" style="flex-wrap:nowrap;margin:6px 0"><span style="width:5em">Valj ' + m.cyl + '</span><div class="bar" style="flex:1"><i style="width:' + Math.round(100 * (m.ewma || 0) / max) + '%;background:' + ((m.ewma || 0) >= 20 ? 'var(--r)' : (m.ewma || 0) >= 5 ? '#c9a21a' : 'var(--g)') + '"></i></div><b style="width:3em;text-align:end">' + esc(m.ewma ?? '–') + '</b></div>').join('');
    }
    const ck = [];
    const c = x.crank, run = x.running || {};
    if (c && c.minV != null) ck.push(['Najnižja napetost ob zagonu', num(c.minV, 'V', 1)], ['Čas vrtenja zaganjalnika', c.crankMs == null ? '–' : num(c.crankMs / 1000, 's', 1)]);
    if (run.loadTest) ck.push(['Polnjenje brez porabnikov', num(run.loadTest.baseV, 'V', 1)], ['Polnjenje s porabniki', num(run.loadTest.loadV, 'V', 1)]);
    const tr = run.rpm2500Test && run.rpm2500Test.trims;
    if (tr && tr.idleTotal != null) ck.push(['Popravek goriva v prostem teku', num(tr.idleTotal, '%')], ['Popravek goriva pri 2500 obratih', num(tr.highTotal, '%')]);
    const st = run.idleStabilityTest && run.idleStabilityTest.stats;
    if (st && st.n) ck.push(['Nihanje prostega teka', '± ' + num(Math.round(st.std), 'vrt/min') + ' (največ ' + num(Math.round(st.maxDev)) + ')']);
    if (ck.length) h += '<h2>Testi na mestu</h2><table><tbody>' + ck.map(([a, b]) => '<tr><td>' + esc(a) + '</td><td><b>' + esc(b) + '</b></td></tr>').join('') + '</tbody></table>';
    const br = run.brand;
    if (br && br.values && Object.keys(br.values).length) {
      h += '<h2>Podatki znamke</h2><table><tbody>' + Object.values(br.values).filter(v => v && v.value != null && typeof v.value !== 'object').map(v =>
        '<tr><td>' + esc(v.slovenianName || v.name) + (v.confidence === 'low' ? ' <span class="note">(nepreverjeno)</span>' : '') + '</td><td><b>' + esc(num(v.value, v.unit || '')) + '</b></td></tr>').join('') + '</tbody></table>' +
        '<p class="note">Podatki znamke so iz skupnostnih virov (OBDb, CC BY-SA 4.0) in še niso preverjeni na vseh avtih.</p>';
    }
    return h;
  }

  function summary(r) {
    return ['Pregled vozila ' + (r.vin || '(VIN ni prebran)'),
      (r.vinInfo.valid ? r.vinInfo.make + ' ' + (r.vinInfo.year || '') : ''),
      'Ocena: ' + r.result.score + '/100 – ' + LABEL[r.result.overall],
      ...r.result.findings.filter(f => f.level !== 'info').map(f => '- ' + f.title),
      'Datum: ' + new Date(r.at).toLocaleString('sl-SI')].filter(Boolean).join('\n');
  }

  // ---------- Zgodovina ----------
  function renderHistory() {
    const q = $('q').value.trim().toUpperCase();
    const list = history.filter(h => !q || (h.vin || '').includes(q) || (h.note || '').toUpperCase().includes(q));
    $('histList').innerHTML = list.length ? list.map(h =>
      '<div class="hist"><span class="dot ' + h.result.overall + '"></span><div><b><code>' + esc(h.vin || 'brez VIN') + '</code></b> ' +
      esc(h.vinInfo.valid ? h.vinInfo.make + ' ' + (h.vinInfo.year || '') : '') + '<br><span class="note">' + esc(new Date(h.at).toLocaleString('sl-SI')) +
      ' · ' + h.result.score + ' / 100' + (h.note ? ' · ' + esc(h.note) : '') + '</span></div>' +
      '<div class="row"><button data-open="' + esc(h.id) + '">Odpri</button><button data-del="' + esc(h.id) + '">Izbriši</button></div></div>').join('')
      : '<p class="mute">' + (history.length ? 'Ni zadetkov.' : 'Še ni shranjenih pregledov.') + '</p>';
  }
  let pendingDel = null;
  $('histList').addEventListener('click', e => {
    const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
    if (o) { const r = history.find(h => h.id === o.dataset.open); if (r) show(r); }
    if (d) {
      if (pendingDel !== d.dataset.del) { pendingDel = d.dataset.del; d.textContent = 'Res izbrišem?'; return; }
      history = history.filter(h => h.id !== pendingDel); pendingDel = null; save(); renderHistory();
    }
  });
  $('q').addEventListener('input', renderHistory);

  // ---------- Varnostna kopija ----------
  const BKEY = 'obd-zadnja-kopija';
  const DAY = 86400000;
  function lastBackup() { try { return +localStorage.getItem(BKEY) || 0; } catch (e) { return 0; } }
  function checkBackup() {
    const last = lastBackup();
    const due = history.length && (!last || Date.now() - last > 7 * DAY);
    $('backup').classList.toggle('hide', !due);
    if (due) $('backupTxt').textContent = last
      ? 'Zadnja varnostna kopija je bila narejena pred ' + Math.floor((Date.now() - last) / DAY) + ' dnevi. Shrani jo na Google Drive ali v računalnik.'
      : 'Varnostne kopije pregledov še nisi naredil. Če izgubiš telefon ali počistiš Chrome, se pregledi izgubijo.';
  }
  async function exportAll() {
    const name = 'pregledi-vozil-' + new Date().toLocaleDateString('sv-SE') + '.json';
    const blob = new Blob([JSON.stringify(history, null, 1)], { type: 'application/json' });
    let done = false;
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); done = true; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    if (!done) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
    }
    try { localStorage.setItem(BKEY, String(Date.now())); } catch (e) { /* brez shranjevanja */ }
    checkBackup();
  }
  $('exp').addEventListener('click', exportAll);
  $('backupGo').addEventListener('click', exportAll);

  $('imp').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const arr = JSON.parse(await f.text());
      if (!Array.isArray(arr)) throw new Error();
      const ids = new Set(history.map(h => h.id));
      arr.filter(x => x && x.id && x.result && x.data && !ids.has(x.id)).forEach(x => history.push(x));
      history.sort((a, b) => (a.at < b.at ? 1 : -1));
      save(); renderHistory();
    } catch (err) { $('storeNote').textContent = 'Datoteke ni bilo mogoče uvoziti.'; }
    e.target.value = '';
  });

  load(); save();
}
