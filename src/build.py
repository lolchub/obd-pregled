import pathlib
d=pathlib.Path(__file__).parent
h=(d/'app.html').read_text()
for k,f in [('CORE','core.js'),('SIM','sim.js'),('BLE','ble.js'),('DIAG','diag.js'),('CHECKS','checks.js'),('BRANDS','brands.js'),('APP','app.js')]:
    h=h.replace('/*'+k+'*/',(d/f).read_text().replace('</script','<\\/script'))

(d.parent/'index.html').write_text(h)
print(len(h))
