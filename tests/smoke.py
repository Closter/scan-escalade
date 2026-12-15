"""Test de fumée hors RA : charge la page dans Chrome headless (CDN redirigés vers node_modules),
vérifie l'absence d'erreurs JS, les exports et l'aimantation.
Prérequis : `npm install` à la racine (three + jszip en devDependencies), `pip install playwright`.
Lancement : python3 tests/smoke.py   (variable CHROME pour le chemin du navigateur si besoin)
"""
import asyncio, json, os, re, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parent.parent
NM = ROOT / 'node_modules'
DATA = {"points": [[0, 0, 0], [2, 0, 0], [2, 3, -0.5], [0, 3, -0.5]], "pans": [[0, 1, 2, 3]]}
CT = {'js': 'application/javascript', 'css': 'text/css', 'html': 'text/html'}

async def main():
    fails = []
    async with async_playwright() as p:
        kw = {'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}
        b = await p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'], **kw)
        ctx = await b.new_context(viewport={'width': 412, 'height': 900}, accept_downloads=True)

        async def route(r):
            u = r.request.url
            m = re.search(r'npm/three@[\d.]+/(.*)', u)
            if m: return await r.fulfill(path=str(NM / 'three' / m.group(1)), content_type=CT['js'])
            if 'jszip' in u: return await r.fulfill(path=str(NM / 'jszip/dist/jszip.min.js'), content_type=CT['js'])
            m = re.search(r'https://app\.test/([^?]*)', u)
            if m:
                f = m.group(1) or 'index.html'
                return await r.fulfill(path=str(ROOT / f), content_type=CT[f.split('.')[-1]])
            await r.abort()
        await ctx.route('**/*', route)

        pg = await ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
        await pg.goto('https://app.test/?test')
        await pg.evaluate(f"localStorage.setItem('scan-escalade-v1', {json.dumps(json.dumps(DATA))})")
        await pg.reload(); await pg.wait_for_timeout(1000)

        stats = await pg.text_content('#stats')
        if '4 point' not in stats: fails.append('stats: ' + stats)

        # Aimantation : coin, arête, rien
        r = await pg.evaluate("""() => {
          const T = window.__test, V = T.V;
          return {
            point: T.findSnap(new V(2.05, 0.03, 0.02)),
            edge: T.findSnap(new V(1.0, 0.05, 0.0)),
            none: T.findSnap(new V(1.0, 1.5, 0.5)),
          };
        }""")
        if not (r['point'] and r['point']['type'] == 'point' and r['point']['idx'] == 1): fails.append(f"snap coin {r['point']}")
        if not (r['edge'] and r['edge']['type'] == 'edge' and {r['edge']['a'], r['edge']['b']} == {0, 1}): fails.append(f"snap arête {r['edge']}")
        if r['none'] is not None: fails.append(f"snap inattendu {r['none']}")

        # Découpe d'arête : le pan voisin doit intégrer le nouveau point
        pan = await pg.evaluate("""() => {
          const T = window.__test, d = T.getData();
          d.points.push([1, 0, 0]); T.splitEdge(0, 1, d.points.length - 1); return d.pans[0];
        }""")
        if pan != [0, 4, 1, 2, 3]: fails.append(f'splitEdge {pan}')

        for bid in ['btn-obj', 'btn-csv']:
            async with pg.expect_download() as d: await pg.click('#' + bid)
            dl = await d.value
            if not dl.suggested_filename: fails.append('export ' + bid)

        if errs: fails.append('erreurs JS: ' + '; '.join(errs))
        await b.close()
    print('OK' if not fails else 'ÉCHECS:\n- ' + '\n- '.join(fails))
    sys.exit(1 if fails else 0)

asyncio.run(main())
