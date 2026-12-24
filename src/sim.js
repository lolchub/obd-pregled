// Simulator adapterja ELM327: vrača odgovore kot pravi avto, za razvoj brez avta.
(function (root) {
  'use strict';

  const hex = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');

  function mask(pids, base) {
    const b = [0, 0, 0, 0];
    pids.forEach(p => {
      const i = p - base - 1;
      if (i >= 0 && i < 32) b[i >> 3] |= 0x80 >> (i & 7);
    });
    return b.map(x => hex(x)).join('');
  }

  const code = c => {
    const l = 'PCBU'.indexOf(c[0]);
    const a = (l << 6) | (parseInt(c[1], 16) << 4) | parseInt(c[2], 16);
    return hex(a) + c.slice(3);
  };

  const STD = [0x01, 0x04, 0x05, 0x06, 0x07, 0x0C, 0x0D, 0x0F, 0x20, 0x21, 0x30, 0x31, 0x40, 0x42, 0x46, 0x4E];

  const SCENARIOS = {
    healthy: {
      label: 'Zdrav avto (VW Golf 2017)',
      vin: 'WVWZZZAUZHW123456', proto: '6', pids: STD,
      mil: false, stored: [], pending: [], permanent: [], monSup: 0x65, monInc: 0x00, diesel: false,
      km: 11850, warm: 255, minClr: 9000, vOff: 12.6, vRun: 14.2, ltft: 2.3, stft: 0.8, cool: [84, 91], outside: 6,
    },
    cleared: {
      label: 'Pobrisane napake, dizel (Škoda Octavia 2020)',
      vin: 'TMBJJ7NE8L0123456', proto: '6', pids: STD,
      mil: false, stored: [], pending: ['P0420'], permanent: [], monSup: 0x65, monInc: 0x61, diesel: true,
      km: 8, warm: 2, minClr: 14, vOff: 12.5, vRun: 14.0, ltft: 3.1, stft: -1.2, cool: [80, 89], outside: 4,
    },
    faulty: {
      label: 'Okvara (Renault Clio 2015)',
      vin: 'VF15RBF0AF2123456', proto: '6', pids: STD,
      mil: true, stored: ['P0301', 'P0171'], pending: [], permanent: ['P0301'], monSup: 0x65, monInc: 0x00, diesel: false,
      km: 2400, warm: 60, minClr: 3100, vOff: 11.9, vRun: 13.9, ltft: 18.0, stft: 4.0, cool: [86, 94], outside: 2,
    },
    minimal: {
      label: 'Star avto z malo podatki (2004)',
      vin: null, proto: '3', pids: [0x05, 0x0C],
      mil: false, stored: [], pending: [], permanent: [], monSup: 0, monInc: 0, diesel: false,
      km: null, warm: null, minClr: null, vOff: 12.5, vRun: 14.1, ltft: null, stft: null, cool: [82, 88], outside: null,
    },
  };

  function create(name, opts = {}) {
    const s = SCENARIOS[name] || SCENARIOS.healthy;
    const can = /[6-9AB]/.test(s.proto);
    let running = false, tick = 0;
    const jitter = (x, d) => x + (Math.sin(tick * 1.7) * d);
    const trimByte = v => hex(Math.max(0, Math.min(255, Math.round(v * 128 / 100 + 128))));

    function dtcResp(mode, list) {
      if (can) {
        const body = mode + hex(list.length) + list.map(code).join('');
        if (body.length <= 14) return body;
        // več okvirjev (ISO-TP)
        const bytes = body.match(/../g);
        const out = [hex(bytes.length, 3)];
        for (let i = 0, f = 0; i < bytes.length; f++) {
          const n = f === 0 ? 6 : 7;
          out.push(f.toString(16).toUpperCase() + ':' + bytes.slice(i, i + n).join('').padEnd(n * 2, '0'));
          i += n;
        }
        return out.join('\r');
      }
      const all = list.map(code);
      while (all.length % 3 || !all.length) all.push('0000');
      const ls = [];
      for (let i = 0; i < all.length; i += 3) ls.push(mode + all.slice(i, i + 3).join(''));
      return ls.join('\r');
    }

    function pidResp(p) {
      if (!s.pids.includes(p) && ![0x00].includes(p)) return 'NO DATA';
      switch (p) {
        case 0x00: case 0x20: case 0x40: case 0x60: case 0x80: case 0xA0: return '41' + hex(p) + mask(s.pids, p);
        case 0x01: {
          const A = (s.mil ? 0x80 : 0) | s.stored.length;
          const B = 0x07 | (s.diesel ? 0x08 : 0);
          return '4101' + hex(A) + hex(B) + hex(s.monSup) + hex(s.monInc);
        }
        case 0x04: return '4104' + hex(running ? Math.round(jitter(22, 2) * 255 / 100) : 0);
        case 0x05: {
          const c = running ? Math.min(s.cool[1], s.cool[0] + tick * 0.5) : s.cool[0];
          return '4105' + hex(Math.round(c) + 40);
        }
        case 0x06: return '4106' + (s.stft == null ? '80' : trimByte(running ? jitter(s.stft, 1.5) : 0));
        case 0x07: return '4107' + (s.ltft == null ? '80' : trimByte(s.ltft));
        case 0x0C: { const r = running ? Math.round(jitter(790, 25) * 4) : 0; return '410C' + hex(r, 4); }
        case 0x0D: return '410D00';
        case 0x0F: return '410F' + hex(18 + 40);
        case 0x21: return '4121' + hex(s.mil ? 35 : 0, 4);
        case 0x30: return '4130' + hex(s.warm);
        case 0x31: return '4131' + hex(s.km, 4);
        case 0x42: return '4142' + hex(Math.round((running ? s.vRun : s.vOff) * 1000), 4);
        case 0x46: return '4146' + hex(s.outside + 40);
        case 0x4E: return '414E' + hex(s.minClr, 4);
        default: return 'NO DATA';
      }
    }

    function vinResp() {
      if (!s.vin) return 'NO DATA';
      const b = ['49', '02', '01', ...[...s.vin].map(ch => hex(ch.charCodeAt(0)))];
      if (!can) {
        const data = ['00', '00', '00', ...b.slice(3)];
        const ls = [];
        for (let i = 0; i < 5; i++) ls.push('4902' + hex(i + 1) + data.slice(i * 4, i * 4 + 4).join(''));
        return ls.join('\r');
      }
      return ['014', '0:' + b.slice(0, 6).join(''), '1:' + b.slice(6, 13).join(''), '2:' + b.slice(13, 20).join('')].join('\r');
    }

    function answer(cmd) {
      const c = cmd.replace(/\s+/g, '').toUpperCase();
      if (c === 'ATZ') return 'ELM327 v1.5';
      if (c === 'ATDPN') return 'A' + s.proto;
      if (c === 'ATRV') return (running ? s.vRun : s.vOff).toFixed(1) + 'V';
      if (c.startsWith('AT')) return 'OK';
      if (c === '0902') return vinResp();
      if (c === '03') return dtcResp('43', s.stored);
      if (c === '07') return dtcResp('47', s.pending);
      if (c === '0A') return dtcResp('4A', s.permanent);
      if (/^01[0-9A-F]{2}$/.test(c)) { if (running) tick++; return pidResp(parseInt(c.slice(2), 16)); }
      return '?';
    }

    return {
      name: s.label,
      startEngine() { running = true; },
      async send(cmd) {
        if (opts.delay) await new Promise(r => setTimeout(r, opts.delay));
        return answer(cmd) + '\r\r>';
      },
      close() {},
    };
  }

  const api = { create, SCENARIOS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OBDSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
