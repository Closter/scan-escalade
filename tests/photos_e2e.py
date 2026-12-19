"""Test de bout en bout de photos.html : deux photos réelles, 9 correspondances, calcul, enregistrement.
Usage : python3 tests/photos_e2e.py PHOTO_A PHOTO_B   (CHROME=... si besoin)"""
import asyncio, json, os, re, sys
from pathlib import Path
from playwright.async_api import async_playwright
ROOT = Path(__file__).resolve().parent.parent; NM = ROOT / 'node_modules'
CT = {'js': 'application/javascript', 'mjs': 'application/javascript', 'css': 'text/css', 'html': 'text/html'}
A = {'V2':[1530,354],'V4':[1410,718],'V6':[1935,586],'V7':[1330,931],'V10':[1848,884],'V12':[1975,762],'C':[1237,298],'N':[1470,362],'X':[1868,336]}
B = {'V2':[1155,215],'V4':[985,808],'V6':[1840,508],'V7':[908,1176],'V10':[1768,1130],'V12':[2028,905],'C':[558,100],'N':[1050,222],'X':[1680,77]}
async def main():
    fails = []
    async with async_playwright() as p:
        kw = {'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}
        b = await p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'], **kw)
        ctx = await b.new_context(viewport={'width': 1600, 'height': 1100})
        async def route(r):
            u = r.request.url
            m = re.search(r'npm/three@[\d.]+/(.*)', u)
            if m: return await r.fulfill(path=str(NM / 'three' / m.group(1)), content_type=CT['js'])
            m = re.search(r'npm/exifr@[\d.]+/(.*)', u)
            if m: return await r.fulfill(path=str(NM / 'exifr' / m.group(1)), content_type=CT['js'])
            if 'jszip' in u: return await r.fulfill(path=str(NM / 'jszip/dist/jszip.min.js'), content_type=CT['js'])
            m = re.search(r'https://app\.test/([^?]*)', u)
            if m:
                f = m.group(1) or 'index.html'
                return await r.fulfill(path=str(ROOT / f), content_type=CT[f.split('.')[-1]])
            await r.abort()
        await ctx.route('**/*', route)
        pg = await ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('https://app.test/photos.html?test')
        await pg.set_input_files('#file-a', sys.argv[1]); await pg.set_input_files('#file-b', sys.argv[2])
        await pg.wait_for_function("document.getElementById('photo-info').textContent.includes('Photo B : 2')")
        # pointage par l'interface : taps simulés sur la photo A puis B
        await pg.evaluate("window.__ph.show('a')")
        for k in A:
            s = await pg.evaluate(f"(() => {{ const v = window.__ph.toScr([{A[k][0]},{A[k][1]}]); return v; }})()")
            await pg.evaluate(f"window.__ph.onTap({s[0]},{s[1]})")
        await pg.evaluate("window.__ph.show('b')")
        for k in B:
            s = await pg.evaluate(f"window.__ph.toScr([{B[k][0]},{B[k][1]}])")
            await pg.evaluate(f"window.__ph.onTap({s[0]},{s[1]})")
        n = await pg.evaluate("window.__ph.proj.points.filter(p => p.a && p.b).length")
        if n != 9: fails.append(f'{n} points sur les deux photos au lieu de 9')
        # un pan et une échelle (V2-V7 = 2,5 m arbitraire)
        await pg.evaluate("(() => { const P = window.__ph.proj; P.pans = [[P.points[1].id, P.points[2].id, P.points[4].id, P.points[3].id]]; P.scale = {a: P.points[0].id, b: P.points[3].id, d: 2.5}; window.__ph.renderPans(); window.__ph.renderScaleSelects(); })()")
        await pg.click('#compute')
        rep = await pg.text_content('#report'); print(rep)
        if 'Erreur moyenne' not in rep: fails.append('pas de calcul')
        m = re.search(r'Erreur moyenne : ([\d.]+) px', rep)
        if not m or float(m.group(1)) > 5: fails.append('erreur de reprojection trop forte')
        await pg.screenshot(path='/tmp/photos_page.png', full_page=False)
        pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
        await pg.click('#save-replace'); await pg.wait_for_url('**/?v=8'); await pg.wait_for_timeout(800)
        st = await pg.text_content('#stats'); print(st)
        if '9 point' not in st or '1 pan' not in st: fails.append('enregistrement : ' + st)
        if errs: fails.append('erreurs JS : ' + '; '.join(errs))
        await b.close()
    print('OK' if not fails else 'ÉCHECS:\n- ' + '\n- '.join(fails)); sys.exit(1 if fails else 0)
asyncio.run(main())
