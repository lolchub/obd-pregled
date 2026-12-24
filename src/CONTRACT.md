# Contract for extension modules (read before writing code)

Project: a used-car dealer's "intake inspection" web app (Slovenian UI) that talks to an ELM327-compatible
Bluetooth LE OBD-II adapter from Chrome on Android. Everything is READ-ONLY: never send commands that write,
code, reset, clear codes (no mode 04, no UDS 0x2E/0x31/0x14/0x11/0x27/0x28/0x85, no ATPP writes).

Existing files (DO NOT EDIT): core.js, sim.js, ble.js, app.js, app.html, test.js, build.py.
Read core.js and sim.js to see style and helpers: `OBD.lines(raw)`, `OBD.payload(raw)`, `OBD.pid(raw,p)`,
`OBD.dtcCode(a,b)`, `OBD.dtcs(raw, mode, isCan)`, `OBD.dtcText(code)`, `OBD.vinInfo(vin)`.

## Module shape
- Plain script, UMD-style like core.js: `module.exports = api` in Node, `root.<GlobalName> = api` in browser.
  In Node you may `require('./core.js')`; in browser use `root.OBD`.
- No external libraries, no build step, no network.
- `send(cmd) -> Promise<string>` is the transport: raw ELM327 text, may contain '\r', ends with '>'.
  Adapter is already initialised with ATE0 ATL0 ATS0 ATH0 ATAT1 ATSP0 (spaces off, headers off).
  If you change headers/ATSH/ATCRA/ATSP, RESTORE the previous state before returning (ATSH7DF, ATCRA, ATH0, ATAR etc.).
- Every command can answer NO DATA / ? / timeout. Never throw on that; record "not supported" and continue.
- Context object passed to your entry function: `{ send, isCan, protocol, vin, make, year, diesel, prompt, onStep, cancelled }`
  - `prompt(text)` -> Promise that resolves when the user taps "Naprej" (Slovenian instruction text).
  - `onStep(text)` progress text. `cancelled()` -> bool.
  - `make` is from vinInfo: 'Volkswagen','Audi','Škoda','Seat','BMW','Mercedes-Benz','Renault','Ford', ...
- Return `{ data: {...plain JSON...}, findings: [{level:'red'|'yellow'|'info', title, detail}] }`.
  title/detail in Slovenian, plain words for a non-expert car dealer, with the number in the title
  (decimal comma, e.g. "9,8 V"). Red = serious/expensive or hidden fault; yellow = check before buying; info = note.
- Also export `SIM` = `{ healthy: {cmd: response,...}, faulty: {...} }`: canned adapter responses (exact
  command string after uppercasing and removing spaces -> raw response string) so the integrator can add them to the
  simulator. Healthy should yield no red/yellow; faulty should trigger your main findings. For tests that need
  changing values over time (e.g. cranking), export instead a factory `simTransport(scenario)` returning `{send}`.

## Tests
- Write `test-<module>.js` using `node:test` + `node:assert/strict`, run with `node --test test-<module>.js`.
  Write the checks for decoders/formulas FIRST, then the code. Include edge cases (NO DATA, multi-frame, odd lengths).
- All tests must pass before you finish. Do not touch test.js.

## Honesty
- For every PID / address / formula that comes from research, put a short comment with the source URL and a
  confidence: `// source: <url> · confidence: high|medium|low`. Nothing has been tried on a real car yet;
  say so in your final report. Don't invent formulas you can't source; leave them out and report it.

## Final report (your last message)
Short, in English: files written, entry function signature, what each check reports, sources, what is
low-confidence / untested, and anything the integrator must do.
