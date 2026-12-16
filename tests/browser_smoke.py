"""Playwright smoke checks with real Flask API (default), or in-process API adapter.
Run from project root: python tests/browser_smoke.py [--mock]
Requires Playwright and Chromium. Tests run on a temporary knowledge directory.
"""
import argparse
import mimetypes
import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from physics_graph import storage
from physics_graph.compiler import compile_graph
from physics_graph.render import render_markdown
from physics_graph.logic import infer, requires_acceptance
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--mock', action='store_true', help='Use storage/render directly if Flask is unavailable')
args = parser.parse_args()


def run():
    with tempfile.TemporaryDirectory() as temp:
        storage.PROJECT_ROOT = Path(temp)
        storage.KNOWLEDGE_DIR = Path(temp) / 'knowledge'
        storage.NODES_DIR = storage.KNOWLEDGE_DIR / 'nodes'
        storage.RELATIONS_DIR = storage.KNOWLEDGE_DIR / 'relations'
        storage.GRAPHS_DIR = storage.KNOWLEDGE_DIR / 'graphs'
        for id, title in [('a', 'A'), ('b', 'B')]:
            storage.save_item('node', storage.validate_payload('node', {'id': id, 'title': title, 'body': r'$$x^2$$'}))
        data = {'id':'r','title':'R','sources':['a'],'targets':['b'],
                'steps':[{'id':'custom','title':'Detailed step','body':r'**First**'+'\n\n'+r'$$\frac{x_i}{y}$$'}],
                'assumptions':[{'text':r'$$x>0$$','kind':'mathematical','status':'conditional'}],
                'references':[{'id':'ll1','title':'Book','locator':'§2','note':'Keep me','url':'https://example.org'}]}
        storage.save_item('relation',storage.validate_payload('relation',data))
        storage.create_graph('empty','Empty')
        storage.save_layout('main', {'nodes': {'n:a': {'x':0,'y':0,'locked':False},'n:b':{'x':450,'y':0,'locked':False},'r:r':{'x':225,'y':240,'locked':False}}})
        server = None
        if not args.mock:
            from app import app
            from werkzeug.serving import make_server
            server = make_server('127.0.0.1', 0, app, threaded=True)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            origin = f'http://127.0.0.1:{server.server_port}'
        else:
            origin = 'https://physics-graph.test'
        try:
            with sync_playwright() as pw:
                path = os.environ.get('CHROMIUM_PATH') or shutil.which('chromium')
                browser = pw.chromium.launch(executable_path=path, args=['--no-sandbox'])
                page = browser.new_page(viewport={'width':1500,'height':1000})
                page.on('dialog', lambda d: d.accept('study') if d.type == 'prompt' else d.accept())
                if args.mock:
                    def route_handler(route):
                        req = route.request
                        url = urlparse(req.url)
                        query = parse_qs(url.query)
                        g = query.get('graph_id',['main'])[0]
                        name = query.get('name',['default'])[0]
                        path = url.path
                        method = req.method
                        payload = req.post_data_json if method == 'POST' else None
                        try:
                            if path == '/':
                                html = (ROOT/'templates/index.html').read_text(encoding='utf-8').replace("{{ url_for('static', filename='style.css') }}",'/static/style.css').replace("{{ url_for('static', filename='app.js') }}",'/static/app.js')
                                route.fulfill(body=html,content_type='text/html'); return
                            if path.startswith('/static/'):
                                file = ROOT/path.lstrip('/')
                                route.fulfill(body=file.read_bytes(),content_type='text/javascript' if file.suffix in ('.js','.mjs') else mimetypes.guess_type(str(file))[0] or 'application/octet-stream'); return
                            if path == '/api/graphs': result = storage.list_graphs()
                            elif path == '/api/layouts': result = storage.list_layouts(g)
                            elif path == '/api/layout':
                                if method == 'POST': result = storage.save_layout(g,payload,name)
                                elif method == 'DELETE':
                                    storage.reset_layout(g,name); result = {'version':1,'nodes':{}}
                                else: result = storage.load_layout(g,name)
                            elif path == '/api/graph':
                                result = compile_graph(*storage.load_items(g)); result['graph_id']=g
                            elif path == '/api/shared': result = storage.share_node(g,payload['owner'],payload['id'])
                            elif path == '/api/logic/options':
                                n,r,_=storage.load_items(g)
                                result={'nodes':[{'id':x['id'],'title':x['title'],'type':x['type']} for x in n], 'conditions':[x for x in r if requires_acceptance(x)]}
                            elif path == '/api/logic/infer':
                                n,r,_=storage.load_items(g); result=infer(n,r,payload['seeds'],payload['accepted'])
                            elif path.startswith('/api/item/'):
                                parts=path.split('/'); kind=parts[3]
                                if method == 'POST': result=storage.save_item(kind,storage.validate_payload(kind,payload),g)
                                else:
                                    result=storage.get_item(kind,unquote(parts[4]),g)
                                    result['html']=render_markdown(result['body'])
                                    result['field_html']={k:render_markdown(result[k]) for k in ('formula','notation','physical_meaning','applicability') if result.get(k)}
                                    result['step_graph']=storage.step_graph(result.get('steps',[]))
                                    result['justification_html']=[render_markdown(x['justification']) if x.get('justification') else '' for x in result.get('steps',[])]
                                    result['step_html']=[render_markdown(x['body']) for x in result.get('steps',[])]
                                    result['assumption_html']=[render_markdown(x['text']) for x in result.get('assumptions',[])]
                            else: raise ValueError(path)
                            route.fulfill(json=result)
                        except Exception as e: route.fulfill(status=400,json={'error':str(e)})
                    page.route('**/*',route_handler)
                errors=[]
                page.on('pageerror',lambda e: errors.append(str(e)))
                page.goto(origin)
                def ready():
                    page.wait_for_function("!document.querySelector('.workspace').inert && !!document.querySelector('#cy')._cyreg?.cy")
                def snapshot():
                    return page.evaluate("async () => (await import('/static/app.js')).collectLayout()")['nodes']
                def opened(kind,id):
                    page.evaluate("async ([kind,id]) => (await import('/static/app.js')).openItem(kind,id)",[kind,id])
                def flushed():
                    page.evaluate("async () => (await import('/static/app.js')).flushLayout()")
                ready()
                first=snapshot()
                assert first == storage.load_layout()['nodes'], (first,storage.load_layout())
                page.locator('#disciplineFilter').select_option('classical_mechanics')
                page.locator('#searchInput').fill('A')
                opened('node','a')
                page.locator('#navMode').select_option('outgoing')
                page.locator('#resetView').click()
                assert snapshot()==first
                # Move a real Cytoscape node and dispatch its drag-completion event.
                page.evaluate("""() => {let n=document.querySelector('#cy')._cyreg.cy.getElementById('n:a'); n.position({x:125,y:65}); n.emit('dragfree');}""")
                page.wait_for_function("document.querySelector('#layoutStatus').textContent === 'Раскладка сохранена'")
                assert storage.load_layout()['nodes']['n:a']['x']==125
                page.locator('#lockSelected').click(); flushed()
                assert storage.load_layout()['nodes']['n:a']['locked']
                pinned=snapshot()['n:a']
                page.locator('#autoLayout').click(); flushed()
                assert snapshot()['n:a']==pinned
                saved=snapshot()
                page.reload(); ready(); assert snapshot()==saved
                page.locator('#newLayout').click(); ready()
                page.wait_for_function("document.querySelector('#layoutSelect').value==='study' && !document.querySelector('.workspace').inert")
                assert storage.load_layout('main','study')['nodes']==saved
                page.locator('#resetLayout').click(); ready(); flushed()
                assert storage.load_layout()['nodes']==saved
                page.locator('#layoutSelect').select_option('default'); ready(); assert snapshot()==saved
                page.locator('#graphSelect').select_option('empty'); ready(); assert snapshot()=={}
                page.locator('#graphSelect').select_option('main'); ready(); assert snapshot()==saved
                opened('relation','r')
                page.locator('#openReaderButton').click()
                page.locator('#readerBody .structured-step mjx-container svg').wait_for(timeout=15000)
                assert page.locator('#readerBody .structured-step strong').inner_text()=='First'
                assert '§2' in page.locator('#readerBody').inner_text()
                page.locator('#readerEdit').click()
                page.locator('#relationTitle').fill('R edited')
                page.locator('#relationForm button[type=submit]').click(); ready()
                page.wait_for_function("document.querySelector('#itemDetails .detail-title')?.textContent === 'R edited'")
                stored=storage.get_item('relation','r')
                for key in ('steps','references','assumptions'): assert stored[key]==data[key], (key,stored[key])
                # v0.5: diagnostic groups, logical reachability, nested graph, shared node.
                page.locator('#strictDiagnostics').select_option('strict')
                assert 'Рекомендации' in page.locator('#validationReport').inner_text()
                page.locator('#openLogic').click()
                page.locator('#logicSeeds option[value=a]').wait_for(state='attached')
                page.locator('#logicSeeds').select_option(['a'])
                page.locator('#runLogic').click()
                page.locator('#logicResult h3').wait_for()
                assert '0' in page.locator('#logicResult h3').inner_text()
                page.locator('.logic-conditions summary').click()
                page.locator('#logicConditions input[value=r]').check()
                page.locator('#runLogic').click()
                page.wait_for_function("document.querySelector('#logicResult h3')?.textContent.includes('1')")
                page.locator('#closeLogic').click()
                opened('relation','r'); page.locator('#openReaderButton').click()
                page.locator('#readerBody .step-map summary').click()
                page.wait_for_function("!!document.querySelector('.step-canvas')._cyreg?.cy")
                page.locator('#readerBack').click()
                page.locator('#graphSelect').select_option('empty'); ready()
                page.locator('#sharedOwner').select_option('main')
                page.locator('#sharedNode').select_option('a')
                page.locator('#addShared').click(); ready()
                page.wait_for_function("document.querySelector('#itemDetails .detail-title')?.textContent === 'A'")
                assert storage.get_item('node','a','empty')['shared_from']=='main'
                assert page.locator('#editSelected').is_disabled()
                assert not errors, errors
                print('PASS: layout restoration, filters, drag event autosave, pinning, auto-layout, named layouts, reset, graph switch, full-screen math, structured edit round trip')
                browser.close()
        finally:
            if server: server.shutdown()

if __name__ == '__main__': run()
