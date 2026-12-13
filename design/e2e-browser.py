# Real-browser test (Edge via Playwright): serves app/ with the headers from app/_headers (incl. CSP), loads demo data, visits tabs, exports xlsx + template, imports the export. Needs: pip install playwright (uses installed Edge, no browser download). Run: PYTHONIOENCODING=utf-8 python design/e2e-browser.py  (screenshots path below is a scratch dir - change it)
import http.server, socketserver, threading, os, sys, json, re
from playwright.sync_api import sync_playwright
APP=r"h:\My Drive\Claude Projects\WorkFlow\app"
hdrs=[l.strip().split(': ',1) for l in open(os.path.join(APP,'_headers'),encoding='utf-8').read().splitlines()[1:] if ': ' in l]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s,*a,**k): super().__init__(*a,directory=APP,**k)
    def end_headers(s):
        for k,v in hdrs: s.send_header(k,v)
        super().end_headers()
    def log_message(s,*a): pass
srv=socketserver.ThreadingTCPServer(('127.0.0.1',8777),H); threading.Thread(target=srv.serve_forever,daemon=True).start()
log=[]
with sync_playwright() as p:
    b=p.chromium.launch(channel='msedge',headless=True)
    ctx=b.new_context(accept_downloads=True,viewport={'width':1400,'height':900}); pg=ctx.new_page()
    pg.on('console',lambda m: log.append(('console.'+m.type,m.text)) if m.type in('error','warning') else None)
    pg.on('pageerror',lambda e: log.append(('pageerror',str(e))))
    pg.on('requestfailed',lambda r: log.append(('reqfail',r.url)))
    ext=[]; pg.on('request',lambda r: ext.append(r.url) if not r.url.startswith(('http://127.0.0.1','data:','blob:')) else None)
    pg.goto('http://127.0.0.1:8777/'); pg.wait_for_timeout(800)
    fonts=pg.evaluate("Promise.all([...document.fonts].map(f=>f.load().then(()=>f.family+' '+f.weight+' '+f.status).catch(e=>f.family+' ERR'))).then(r=>r)")
    print('fonts:',fonts[:8])
    pg.click('#loadDemoBtn'); pg.click('#loadDemoBtn'); pg.wait_for_timeout(500)
    for t in ['resources','network','dashboard','guide','gantt']:
        pg.click(f'#tabbar button[data-tab={t}]'); pg.wait_for_timeout(250)
    pg.screenshot(path=os.path.join(r'C:\Users\DELL\AppData\Local\Temp\claude\s\247823186186\scratchpad','gantt.png'))
    print('active tab bg:',pg.evaluate("getComputedStyle(document.querySelector('#tabbar button.active')).backgroundColor"))
    # xlsx export + template downloads
    pg.click('button:has-text("Export")'); 
    with pg.expect_download() as d: pg.click('#expXlsx')
    dl=d.value; path=os.path.join(r'C:\Users\DELL\AppData\Local\Temp\claude\s\247823186186\scratchpad','dl.xlsx'); dl.save_as(path); print('xlsx export:',dl.suggested_filename,os.path.getsize(path),'bytes')
    pg.click('button:has-text("Export")')
    with pg.expect_download() as d2: pg.click('#expTemplate')
    print('template:',d2.value.suggested_filename)
    # import the exported xlsx back through the real file input
    pg.click('button:has-text("Import")', timeout=8000); pg.wait_for_timeout(200)
    pg.set_input_files('#importExcelFile',path); pg.wait_for_timeout(800)
    print('import status:',pg.inner_text('#importExcelStatus')[:140])
    print('map panel shown:',pg.is_visible('#importMapPanel'))
    pg.screenshot(path=os.path.join(r'C:\Users\DELL\AppData\Local\Temp\claude\s\247823186186\scratchpad','import.png'))
    print('LOG:',json.dumps(log[:12],indent=0)); print('EXTERNAL REQUESTS:',ext[:5] or 'none')
    b.close()
srv.shutdown()
