# Prevzemni pregled vozila

Spletna aplikacija za pregled rabljenih vozil prek Bluetooth (BLE) OBD-II adapterja, za Chrome na Androidu.
Samo bere podatke iz avta, ničesar ne zapisuje in ne briše.

**Odpri:** https://lolchub.github.io/obd-pregled/

## Kaj pregleda
- VIN, kode napak (shranjene, čakajoče, trajne) v motorju in drugih krmilnikih (ABS, airbag, menjalnik, klima, armatura)
- monitorje pripravljenosti in km od brisanja napak (odkrije nedavno pobrisane napake)
- zgodovino izpadov vžiga po valjih, posnetek ob napaki, program krmilnika (možna predelava)
- akumulator, zagon, polnjenje pod obremenitvijo, popravke goriva pri 2500 obratih, mirnost prostega teka
- VW/Audi/Škoda: filter delcev (DPF), injektorji, servis, kilometri v več krmilnikih; BMW: prijava akumulatorja
- primerjavo z istimi modeli in s prejšnjim pregledom istega avta

Pregledi so shranjeni samo v brskalniku na telefonu; aplikacija enkrat na teden predlaga varnostno kopijo.

## Adapter
Potreben je **BLE** adapter (npr. OBDLink CX ali vLinker MC+). Adapterji samo s klasičnim Bluetoothom (npr. OBDLink MX+) v brskalniku ne delujejo.

## Razvoj
Izvorna koda je v `src/`. `python3 src/build.py` zgradi `index.html`; testi: `cd src && node --test test*.js`.

## Viri podatkov
Identifikatorji podatkov znamk so delno iz projekta [OBDb](https://github.com/OBDb) (CC BY-SA 4.0). Viri za posamezne vrednosti so navedeni v komentarjih kode. Na pravih avtih še ni bilo preizkušeno vse.
