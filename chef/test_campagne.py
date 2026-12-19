"""Juge de campagne.py : faux serveur, aucun vrai appel. python3 chef/test_campagne.py"""
import http.server, json, os, sys, tempfile, threading, time
T = tempfile.mkdtemp(); os.environ['HOME'] = os.environ['USERPROFILE'] = T
vus, encours, pic, pic_total, V = [], {}, {}, [0], threading.Lock()
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        c = json.loads(self.rfile.read(int(self.headers['content-length']))); m, q = c['model'], c['messages'][0]['content']; f = m.split('/')[0]
        with V:
            vus.append((m, q)); encours[f] = encours.get(f, 0) + 1; pic[f] = max(pic.get(f, 0), encours[f]); pic_total[0] = max(pic_total[0], sum(encours.values()))
        time.sleep(.05)
        with V: encours[f] -= 1
        if f == 'mort': self.send_response(500); self.end_headers(); self.wfile.write(b'{"error":"panne"}'); return
        r = 'FAUX' if f == 'bete' else 'juste ' + q
        self.send_response(200); self.end_headers()
        for d in ({'type': 'message_start', 'message': {'model': m}}, {'type': 'content_block_delta', 'delta': {'type': 'text_delta', 'text': r}}, {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}}):
            self.wfile.write(b'data: ' + json.dumps(d).encode() + b'\n\n')
s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); threading.Thread(target=s.serve_forever, daemon=True).start()
os.environ['ATELIER'] = f'http://127.0.0.1:{s.server_port}'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import campagne as C
bon = lambda cle, texte: texte.startswith('juste')
jobs = {f'j{i}': f'question {i}' for i in range(40)}
# 1. tout aboutit malgré un fournisseur en panne et un qui répond faux ; une seule demande à la fois par fournisseur, plusieurs fournisseurs ensemble
f = T + '/a.jsonl'; r = C.campagne(jobs, ['a/x', 'b/y', 'mort/z', 'bete/w'], bon, f, tag='essai', heures=.02)
assert set(r['faits']) == set(jobs), len(r['faits']); assert all(v == 'juste ' + jobs[k] for k, v in r['faits'].items())
assert all(p == 1 for p in pic.values()), pic; assert pic_total[0] >= 2, pic_total
n = {p: sum(m.startswith(p + '/') for m, _ in vus) for p in ('a', 'b', 'mort', 'bete')}
assert n['mort'] <= 2, n; assert n['bete'] <= 6, n      # en panne ou toujours faux : écarté vite
assert not r['arret'], r['arret']
assert len({json.loads(l)['cle'] for l in open(f)}) == 40
# 2. relancer ne refait rien
k = len(vus); r = C.campagne(jobs, ['a/x', 'b/y'], bon, f, tag='essai', heures=.02); assert len(vus) == k and len(r['faits']) == 40
# 3. essai de 10 appels : moins de 7 utilisables, on ne lance pas
k = len(vus); r = C.campagne(jobs, ['a/x', 'b/y'], lambda c, t: False, T + '/b.jsonl', tag='essai', heures=.02)
assert r['arret'] and not r['faits'], r; assert len(vus) - k <= 14, len(vus) - k
# 4. l'heure de fin est tenue, et ce qui est fait reste
gros = {f'g{i}': f'grand {i}' for i in range(4000)}; t = time.time(); r = C.campagne(gros, ['a/x', 'b/y'], bon, T + '/c.jsonl', tag='essai', heures=3 / 3600)
assert time.time() - t < 8, time.time() - t; assert r['arret'] and 10 < len(r['faits']) < 4000, len(r['faits'])
# 5. le même travail n'est pas redemandé sans fin : 3 essais au plus
k = len(vus); dur = {f'd{i}': f'dur {i}' for i in range(20)}; r = C.campagne(dur, ['a/x', 'b/y', 'c/t', 'd/u', 'e/v'], lambda c, t: c != 'd19' and t.startswith('juste'), T + '/d.jsonl', tag='essai', heures=.02)
assert len(r['faits']) == 19 and sum(q == 'dur 19' for _, q in vus[k:]) <= 3, r['arret']
print('CAMPAGNE ALL GOOD')
