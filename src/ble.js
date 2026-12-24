// Povezava z Bluetooth (BLE) adapterjem ELM327 prek Web Bluetooth (Chrome na Androidu ali računalniku).
(function (root) {
  'use strict';

  // Storitve, ki jih uporabljajo pogosti BLE adapterji (vLinker, Vgate, OBDLink CX, kloni).
  const SERVICES = [0xfff0, 0xffe0, 0x18f0, 0xffb0, 0xae30, 0xbeef,
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '0000fff0-0000-1000-8000-00805f9b34fb'];

  function supportedHere() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async function connect(onDisconnect) {
    if (!supportedHere()) throw new Error('Ta brskalnik ne podpira Bluetootha. Uporabi Chrome na Androidu ali računalniku.');
    const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
    if (onDisconnect) device.addEventListener('gattserverdisconnected', onDisconnect);
    const server = await device.gatt.connect();

    let notifyCh = null, writeCh = null;
    const services = await server.getPrimaryServices();
    for (const s of services) {
      let chars = [];
      try { chars = await s.getCharacteristics(); } catch (e) { continue; }
      const n = chars.find(c => c.properties.notify || c.properties.indicate);
      const w = chars.find(c => c.properties.write || c.properties.writeWithoutResponse);
      if (n && w) { notifyCh = n; writeCh = w; break; }
      notifyCh = notifyCh || n; writeCh = writeCh || w;
    }
    if (!notifyCh || !writeCh) throw new Error('Na napravi ni najti serijskega kanala. Je to res OBD adapter?');

    let buf = '', waiter = null;
    const dec = new TextDecoder();
    notifyCh.addEventListener('characteristicvaluechanged', e => {
      buf += dec.decode(e.target.value);
      if (waiter && buf.includes('>')) { const w = waiter; waiter = null; w(); }
    });
    await notifyCh.startNotifications();

    const enc = new TextEncoder();
    let chain = Promise.resolve();

    async function write(text) {
      const data = enc.encode(text);
      for (let i = 0; i < data.length; i += 20) {
        const part = data.slice(i, i + 20);
        if (writeCh.properties.writeWithoutResponse && writeCh.writeValueWithoutResponse) await writeCh.writeValueWithoutResponse(part);
        else await writeCh.writeValue(part);
      }
    }

    function sendOne(cmd) {
      const timeout = /^ATZ|^0100|^ATSP/.test(cmd) ? 12000 : 5000;
      return new Promise(async (resolve, reject) => {
        buf = '';
        const timer = setTimeout(() => { waiter = null; resolve(buf + ' TIMEOUT'); }, timeout);
        waiter = () => { clearTimeout(timer); const out = buf; buf = ''; resolve(out); };
        try { await write(cmd + '\r'); } catch (e) { clearTimeout(timer); waiter = null; reject(e); }
      });
    }

    return {
      name: device.name || 'OBD adapter',
      send(cmd) { const p = chain.then(() => sendOne(cmd)); chain = p.catch(() => {}); return p; },
      close() { try { device.gatt.disconnect(); } catch (e) { /* že prekinjeno */ } },
    };
  }

  root.OBDBle = { connect, supportedHere };
})(typeof window !== 'undefined' ? window : globalThis);
