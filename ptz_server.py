"""
PTZ Camera WebSocket Server — IP/LAN verze
Přeposílá příkazy z HTML aplikace na IP kamery přes HTTP CGI.
"""

import asyncio
import json
import threading
import urllib.request
import urllib.error
import base64
import websockets
import os
import secrets
import sys
import webbrowser
import subprocess
import http.server
import socketserver
import socket

WS_PORT  = 8765

# CORS proxy pro WHEP handshake (video náhled). MediaMTX 1.20 nevrací CORS hlavičky
# na preflight OPTIONS, takže přímý fetch z file:// (Origin: null) padá na CORS.
# Appka proto posílá SDP handshake sem, proxy ho přepošle na MediaMTX (server↔server,
# bez CORS) a doplní Access-Control-* hlavičky. Video pak teče WebRTC/UDP napřímo.
WHEP_PROXY_PORT       = 8890
MEDIAMTX_WEBRTC_HOST  = '127.0.0.1'
MEDIAMTX_WEBRTC_PORT  = 8889

# HTTP server appky — servíruje samotné HTML a datové API (úložiště na serveru).
# Díky tomu lze appku otevřít přes http://<IP-sálového-PC>/ z jakéhokoli
# zařízení v LAN a data (presety, fotky, osoby, nastavení) jsou sdílená na serveru,
# ne per-browser jako při otevření přes file://.
# Port 80 = standardní HTTP → v adrese se nepíše (http://IP/). Když je 80 obsazený,
# změň tady na jiný (např. 8080) a adresa pak bude http://IP:<port>/.
APP_PORT  = 80
# Sufix portu do adres: u standardního :80 se vynechává (http://IP/), jinak http://IP:port/
APP_PORT_SUFFIX = '' if APP_PORT == 80 else f':{APP_PORT}'

# Složka kde se hledá HTML soubor — stejná jako ptz_server.py
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MEDIAMTX_EXE  = os.path.join(BASE_DIR, 'mediamtx.exe')
MEDIAMTX_CONF = os.path.join(BASE_DIR, 'mediamtx.yml')

# ── Úložiště dat na serveru (jednouživatelské, bez zámků) ──
# Každý „kbelík" = jeden JSON soubor v ptz_data/. Appka si je při startu natáhne
# (GET /api/data) a při každém uložení pošle zpět (PUT /api/data/<bucket>).
DATA_DIR     = os.path.join(BASE_DIR, 'ptz_data')
DATA_BUCKETS = ('settings', 'slots', 'presets', 'persons')
MAX_PUT_BYTES = 128 * 1024 * 1024  # 128 MB strop na jeden zápis (fotky v base64)
_data_lock = threading.Lock()

# ── Ochrana sekce „Kamery a skenování" (serverové ověření hesla) ──
# Heslo se NEposílá do klienta (není ve zdroji stránky) — ověřuje se přes
# POST /api/unlock, který vrátí token. Zápis kbelíku `settings` (konfigurace
# kamer, pozice, parametry skenu) pak vyžaduje platný token → bez hesla nejde
# nastavení změnit ani přes API/kód. Čtení zůstává otevřené (boot potřebuje IP).
# Default heslo 32.19; lze přepsat souborem ptz_data/ui_password.txt nebo
# proměnnou prostředí PTZ_UI_PASSWORD.
def _load_ui_password():
    try:
        p = os.path.join(DATA_DIR, 'ui_password.txt')
        if os.path.exists(p):
            with open(p, 'r', encoding='utf-8') as f:
                v = f.read().strip()
                if v:
                    return v
    except Exception:
        pass
    return os.environ.get('PTZ_UI_PASSWORD') or '32.19'

UI_PASSWORD    = _load_ui_password()
_unlock_tokens = set()            # platné tokeny (žijí do restartu serveru)
_tokens_lock   = threading.Lock()
PROTECTED_BUCKETS = ('settings',) # kbelíky, jejichž zápis vyžaduje odemčení

# Globální proces MediaMTX
_mediamtx_proc = None
_mediamtx_lock = threading.Lock()

def _write_mediamtx_conf(rtsp_url: str, stream_name: str = 'cam2'):
    """Zapíše mediamtx.yml s danou RTSP URL."""
    conf = f"""# Auto-generovaný konfig — upravený přes PTZ appku
logLevel: error
logDestinations: [stdout]

rtspAddress: :8554
webrtcAddress: :8889

webrtcAllowOrigin: '*'

paths:
  {stream_name}:
    source: {rtsp_url}
"""
    with open(MEDIAMTX_CONF, 'w', encoding='utf-8') as f:
        f.write(conf)

def _start_mediamtx():
    """Spustí proces MediaMTX."""
    global _mediamtx_proc
    if not os.path.exists(MEDIAMTX_EXE):
        return False, 'mediamtx.exe nenalezen v ' + BASE_DIR
    try:
        _mediamtx_proc = subprocess.Popen(
            [MEDIAMTX_EXE, MEDIAMTX_CONF],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0,
        )
        return True, 'OK'
    except Exception as e:
        return False, str(e)

def _stop_mediamtx():
    """Zastaví proces MediaMTX."""
    global _mediamtx_proc
    if _mediamtx_proc and _mediamtx_proc.poll() is None:
        _mediamtx_proc.terminate()
        try: _mediamtx_proc.wait(timeout=3)
        except: _mediamtx_proc.kill()
    _mediamtx_proc = None

def _restart_mediamtx(rtsp_url: str, stream_name: str = 'cam2'):
    """Přepíše konfig a restartuje MediaMTX."""
    with _mediamtx_lock:
        _stop_mediamtx()
        _write_mediamtx_conf(rtsp_url, stream_name)
        ok, msg = _start_mediamtx()
        return ok, msg

cameras = {
    1: { 'ip': '', 'user': 'admin', 'password': 'admin', 'speed': 5 },
    2: { 'ip': '', 'user': 'admin', 'password': 'admin', 'speed': 5 },
}

connected_clients = set()

# Každá kamera musí dostávat PTZ příkazy striktně v pořadí, v jakém byly odeslány —
# jinak se např. "stop" poslaný krátce po "move" může na síti předběhnout a kamera
# pak pokračuje v pohybu, dokud nepřijde další příkaz (nekonečný pohyb po puštění šipky).
cam_locks = {1: asyncio.Lock(), 2: asyncio.Lock()}

def cgi_request(ip, user, password, path):
    url = f'http://{ip}{path}'
    req = urllib.request.Request(url)
    credentials = base64.b64encode(f'{user}:{password}'.encode()).decode()
    req.add_header('Authorization', f'Basic {credentials}')
    try:
        with urllib.request.urlopen(req, timeout=3) as resp:
            return True, resp.read().decode('utf-8', errors='ignore')
    except urllib.error.HTTPError as e:
        return False, f'HTTP {e.code}: {e.reason}'
    except urllib.error.URLError as e:
        return False, f'URL chyba: {e.reason}'
    except Exception as e:
        return False, str(e)

def build_cgi_path(cmd, speed=5, preset=None):
    base = '/cgi-bin/ptzctrl.cgi'
    s = speed
    # Pohyb — /cgi-bin/ptzctrl.cgi?ptzcmd&<směr>&<rychlost>
    move_map = {
        'up':        'up',
        'down':      'down',
        'left':      'left',
        'right':     'right',
        'ul':        'leftup',
        'ur':        'rightup',
        'dl':        'leftdown',
        'dr':        'rightdown',
        'stop':      'ptzstop',   # pan/tilt stop je 'ptzstop' (konvence PTZOptics/VHD), ne 'stop' — ověřeno stop_test.py
        'zoomin':    'zoomin',
        'zoomout':   'zoomout',
        'zoomstop':  'zoomstop',
        'focusfar':  'focusfar',
        'focusnear': 'focusnear',
        'focusstop': 'focusstop',
        'autofocus': 'focusauto',
        'focuslock': 'focuslock',
    }
    if cmd in move_map:
        if cmd in ('stop', 'zoomstop', 'focusstop', 'focusauto', 'focuslock'):
            return f'{base}?ptzcmd&{move_map[cmd]}'  # stop bez rychlosti
        return f'{base}?ptzcmd&{move_map[cmd]}&{s}'
    if cmd == 'gotopreset' and preset is not None:
        return f'{base}?ptzcmd&poscall&{preset}'
    if cmd == 'setpreset' and preset is not None:
        return f'{base}?ptzcmd&posset&{preset}'
    if cmd == 'clearpreset' and preset is not None:
        return f'{base}?ptzcmd&posdel&{preset}'
    if cmd == 'home':
        return f'{base}?ptzcmd&poscall&0'
    return None

# ── VISCA-over-IP (UDP, port 1259, raw) ──
# Ověřeno na VHD kameře: dotaz na pan/tilt/zoom i absolutní najetí funguje přesně.
# Použití pro sken „po souřadnicích" nezávisle na preset paměti kamery.
VISCA_PORT = 1259

def _visca_send(ip, payload, want_reply=True, timeout=1.5):
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(timeout)
        s.sendto(bytes(payload), (ip, VISCA_PORT))
        if not want_reply:
            s.close(); return b''
        data, _ = s.recvfrom(64)
        s.close()
        return data
    except Exception:
        return None

def _visca_signed16(v):
    return v - 0x10000 if v >= 0x8000 else v

def _visca_nib(data, start, count):
    val = 0
    for i in range(count):
        val = (val << 4) | (data[start + i] & 0x0F)
    return val

def _visca_nibbles_of(v16):
    v = v16 & 0xFFFF
    return [(v >> 12) & 0xF, (v >> 8) & 0xF, (v >> 4) & 0xF, v & 0xF]

def visca_get_pos(ip):
    """Vrátí {'pan','tilt','zoom'} nebo None."""
    r = _visca_send(ip, [0x81, 0x09, 0x06, 0x12, 0xFF])
    if not r or len(r) < 11 or r[0] != 0x90:
        return None
    pan  = _visca_signed16(_visca_nib(r, 2, 4))
    tilt = _visca_signed16(_visca_nib(r, 6, 4))
    # Zoom bez odpovědi zkus ještě jednou; nikdy nevracej 0 „naslepo" — uložila by se
    # k sedadlu poloha s úplně oddáleným záběrem.
    for _ in range(2):
        z = _visca_send(ip, [0x81, 0x09, 0x04, 0x47, 0xFF])
        if z and len(z) >= 7 and z[0] == 0x90:
            break
    else:
        return None
    zoom = _visca_nib(z, 2, 4)
    return {'pan': pan, 'tilt': tilt, 'zoom': zoom}

def visca_abs_move(ip, pan, tilt, zoom=None, pan_speed=0x10, tilt_speed=0x10):
    """Absolutní najetí na pan/tilt (a volitelně zoom)."""
    cmd = [0x81, 0x01, 0x06, 0x02, pan_speed, tilt_speed] + \
          _visca_nibbles_of(pan) + _visca_nibbles_of(tilt) + [0xFF]
    _visca_send(ip, cmd, timeout=2.0)
    if zoom is not None:
        _visca_send(ip, [0x81, 0x01, 0x04, 0x47] + _visca_nibbles_of(zoom) + [0xFF])
    return True

class _WhepProxyHandler(http.server.BaseHTTPRequestHandler):
    """Přeposílá WHEP požadavky (SDP handshake) na MediaMTX a doplňuje CORS hlavičky.

    Appka běží z file:// (Origin: null) a MediaMTX 1.20 nevrací CORS hlavičky na
    preflight OPTIONS → přímý fetch padá. Tady OPTIONS zodpovíme sami a POST/ostatní
    metody přepošleme na MediaMTX (server↔server, kde CORS neplatí) a k odpovědi
    přidáme Access-Control-*. Video jde WebRTC/UDP mimo tuto proxy."""

    protocol_version = 'HTTP/1.1'

    def _send_cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'OPTIONS, GET, POST, PATCH, DELETE')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Expose-Headers', '*')

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def _forward(self, method):
        try:
            length = int(self.headers.get('Content-Length', 0) or 0)
        except ValueError:
            length = 0
        body = self.rfile.read(length) if length else None
        target = f'http://{MEDIAMTX_WEBRTC_HOST}:{MEDIAMTX_WEBRTC_PORT}{self.path}'
        req = urllib.request.Request(target, data=body, method=method)
        ct = self.headers.get('Content-Type')
        if ct:
            req.add_header('Content-Type', ct)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data      = resp.read()
                status    = resp.status
                resp_ct   = resp.headers.get('Content-Type', 'application/sdp')
        except urllib.error.HTTPError as e:
            data    = e.read()
            status  = e.code
            resp_ct = e.headers.get('Content-Type', 'text/plain')
        except Exception as e:
            msg = f'WHEP proxy: MediaMTX nedostupný ({e})'.encode('utf-8')
            self.send_response(502)
            self._send_cors()
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        self.send_response(status)
        self._send_cors()
        self.send_header('Content-Type', resp_ct)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_POST(self):   self._forward('POST')
    def do_PATCH(self):  self._forward('PATCH')
    def do_DELETE(self): self._forward('DELETE')
    def do_GET(self):    self._forward('GET')

    def log_message(self, *args):
        pass  # ticho — jinak spamuje konzoli u každého segmentu


class _ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def run_whep_proxy():
    """Spustí CORS proxy pro WHEP handshake na localhost:WHEP_PROXY_PORT."""
    try:
        srv = _ThreadingHTTPServer(('0.0.0.0', WHEP_PROXY_PORT), _WhepProxyHandler)
    except Exception as e:
        print(f'[WHEP-PROXY] Nepodařilo se spustit na :{WHEP_PROXY_PORT} — {e}')
        return
    print(f'[WHEP-PROXY] Naslouchá na http://0.0.0.0:{WHEP_PROXY_PORT} → MediaMTX :{MEDIAMTX_WEBRTC_PORT} (obchází CORS, dostupný z LAN)')
    srv.serve_forever()


# ──────────────────────────────────────────────────────────────────────────
#  HTTP server appky: servíruje HTML + datové API (úložiště na serveru)
# ──────────────────────────────────────────────────────────────────────────

def _bucket_path(bucket):
    return os.path.join(DATA_DIR, bucket + '.json')

def _read_bucket(bucket):
    """Vrátí parsovaný obsah kbelíku, nebo None když ještě neexistuje."""
    path = _bucket_path(bucket)
    if not os.path.exists(path):
        return None
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None

def _write_bucket(bucket, raw_bytes):
    """Atomicky zapíše kbelík (temp soubor + os.replace). raw_bytes musí být
    platný JSON (ověřeno předem)."""
    os.makedirs(DATA_DIR, exist_ok=True)
    path = _bucket_path(bucket)
    tmp  = path + '.tmp'
    with _data_lock:
        with open(tmp, 'wb') as f:
            f.write(raw_bytes)
        os.replace(tmp, path)

class _AppHandler(http.server.BaseHTTPRequestHandler):
    """Servíruje HTML appky na `/` a datové API na `/api/data[/<bucket>]`.

    - GET  /                      → HTML appky
    - GET  /api/data              → všechny kbelíky najednou (boot hydratace)
    - GET  /api/data/<bucket>     → jeden kbelík
    - PUT  /api/data/<bucket>     → uloží jeden kbelík (JSON v těle)
    - GET  /api/version           → čas posledního zápisu slotů a presetů

    Úložiště je jednouživatelské (bez zámků/verzí) — v sále appku obsluhuje
    jeden člověk z jednoho zařízení."""

    protocol_version = 'HTTP/1.1'

    def _send_json(self, obj, status=200):
        body = json.dumps(obj).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_bytes(self, data, content_type):
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _send_text(self, text, status=200):
        body = text.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, PUT, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_POST(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/unlock':
            try:
                length = int(self.headers.get('Content-Length', 0) or 0)
            except ValueError:
                length = 0
            raw = self.rfile.read(length) if 0 < length <= 4096 else b''
            try:
                pwd = (json.loads(raw.decode('utf-8')) or {}).get('password', '')
            except Exception:
                pwd = ''
            if isinstance(pwd, str) and pwd != '' and secrets.compare_digest(pwd, UI_PASSWORD):
                tok = secrets.token_hex(16)
                with _tokens_lock:
                    _unlock_tokens.add(tok)
                self._send_json({'ok': True, 'token': tok})
            else:
                self._send_json({'ok': False}, status=401)
            return
        self._send_json({'ok': False, 'msg': 'neznámý endpoint'}, status=404)

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/data':
            data = {b: _read_bucket(b) for b in DATA_BUCKETS}
            self._send_json({'ok': True, 'data': data})
            return
        if path == '/api/version':
            # Čas posledního zápisu — appka podle něj pozná změnu z jiného zařízení
            self._send_json({b: os.stat(_bucket_path(b)).st_mtime_ns if os.path.exists(_bucket_path(b)) else 0
                             for b in ('slots', 'presets')})
            return
        if path.startswith('/api/data/'):
            bucket = path[len('/api/data/'):]
            if bucket not in DATA_BUCKETS:
                self._send_json({'ok': False, 'msg': 'neznámý kbelík'}, status=404)
                return
            self._send_json({'ok': True, 'data': _read_bucket(bucket)})
            return
        if path in ('/', '/index.html'):
            html_file = _find_html_file()
            if not html_file:
                self._send_text('HTML appky nenalezeno v adresáři serveru.', status=404)
                return
            try:
                with open(os.path.join(BASE_DIR, html_file), 'rb') as f:
                    self._send_bytes(f.read(), 'text/html; charset=utf-8')
            except Exception as e:
                self._send_text('Chyba čtení HTML: ' + str(e), status=500)
            return
        if path == '/health':
            self._send_json({'ok': True})
            return
        self._send_text('Nenalezeno', status=404)

    def do_PUT(self):
        path = self.path.split('?', 1)[0]
        if not path.startswith('/api/data/'):
            self._send_json({'ok': False, 'msg': 'jen /api/data/<bucket>'}, status=404)
            return
        bucket = path[len('/api/data/'):]
        if bucket not in DATA_BUCKETS:
            self._send_json({'ok': False, 'msg': 'neznámý kbelík'}, status=404)
            return
        # Chráněné kbelíky (nastavení kamer/skenu) jdou zapsat jen s platným tokenem
        # (získaným heslem přes /api/unlock) → bez hesla nejde nastavení měnit ani přes API.
        if bucket in PROTECTED_BUCKETS:
            tok = self.headers.get('X-Unlock-Token', '')
            with _tokens_lock:
                valid = bool(tok) and tok in _unlock_tokens
            if not valid:
                self._send_json({'ok': False, 'msg': 'zamčeno — odemkni heslem (sekce Kamery a skenování)'}, status=403)
                return
        try:
            length = int(self.headers.get('Content-Length', 0) or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self._send_json({'ok': False, 'msg': 'prázdné tělo'}, status=400)
            return
        if length > MAX_PUT_BYTES:
            self._send_json({'ok': False, 'msg': 'tělo příliš velké'}, status=413)
            return
        raw = self.rfile.read(length)
        try:
            json.loads(raw.decode('utf-8'))  # ověř že je to platný JSON
        except Exception as e:
            self._send_json({'ok': False, 'msg': 'neplatný JSON: ' + str(e)}, status=400)
            return
        try:
            _write_bucket(bucket, raw)
        except Exception as e:
            self._send_json({'ok': False, 'msg': 'zápis selhal: ' + str(e)}, status=500)
            return
        self._send_json({'ok': True})

    def log_message(self, *args):
        pass  # ticho


def run_app_server():
    """Spustí HTTP server appky na 0.0.0.0:APP_PORT (dostupný z celé LAN)."""
    try:
        srv = _ThreadingHTTPServer(('0.0.0.0', APP_PORT), _AppHandler)
    except Exception as e:
        print(f'[APP] Nepodařilo se spustit HTTP server na :{APP_PORT} — {e}')
        return
    print(f'[APP] Appka běží na http://0.0.0.0{APP_PORT_SUFFIX}/  (otevři přes IP sálového PC)')
    srv.serve_forever()


async def handler(websocket):
    connected_clients.add(websocket)
    ip = websocket.remote_address[0] if websocket.remote_address else '?'
    print(f'[WS] Klient připojen: {ip}')
    try:
        async for message in websocket:
            try:
                msg = json.loads(message)
                cmd_type = msg.get('cmd')

                if cmd_type == 'config':
                    cam = msg.get('cam', 1)
                    if 'ip' in msg:       cameras[cam]['ip']       = msg['ip']
                    if 'user' in msg:     cameras[cam]['user']     = msg['user']
                    if 'password' in msg: cameras[cam]['password'] = msg['password']
                    if 'speed' in msg:    cameras[cam]['speed']    = int(msg['speed'])
                    await websocket.send(json.dumps({'type': 'ok', 'cmd': 'config', 'cam': cam}))

                elif cmd_type == 'ptz':
                    cam    = msg.get('cam', 1)
                    action = msg.get('action', 'stop')
                    preset = msg.get('preset')
                    speed  = msg.get('speed', cameras[cam]['speed'])
                    cfg    = cameras[cam]
                    if not cfg['ip']:
                        await websocket.send(json.dumps({'type': 'error', 'msg': f'CAM{cam}: IP adresa není nastavena'}))
                        continue
                    path = build_cgi_path(action, speed, preset)
                    if path is None:
                        await websocket.send(json.dumps({'type': 'error', 'msg': f'CAM{cam}: Neznámý příkaz: {action}'}))
                        continue

                    # Každý PTZ příkaz spustíme jako samostatný asyncio task, aby stop
                    # nečekal ve frontě za pomalým HTTP requestem od klienta/websocketu.
                    # Vůči kameře ale musí být pořadí příkazů (např. move → stop)
                    # zaručené, proto se každý request pro danou kameru serializuje
                    # přes cam_locks — další příkaz se odešle až když předchozí
                    # dostal HTTP odpověď (nebo vypršel timeout).
                    is_stop = action in ('stop', 'zoomstop', 'focusstop')
                    timeout = 1.5 if is_stop else 4.0

                    async def _send_ptz(cfg=cfg, path=path, action=action, cam=cam, timeout=timeout, ws=websocket):
                        loop = asyncio.get_event_loop()
                        async with cam_locks[cam]:
                            try:
                                ok, resp = await asyncio.wait_for(
                                    loop.run_in_executor(None, cgi_request, cfg['ip'], cfg['user'], cfg['password'], path),
                                    timeout=timeout
                                )
                            except asyncio.TimeoutError:
                                ok, resp = False, 'timeout'
                        try:
                            await ws.send(json.dumps({
                                'type': 'ptz_result', 'cam': cam, 'ok': ok,
                                'action': action, 'response': resp[:200] if resp else ''
                            }))
                        except Exception:
                            pass

                    asyncio.ensure_future(_send_ptz())

                elif cmd_type == 'test':
                    cam = msg.get('cam', 1)
                    cfg = cameras[cam]
                    if not cfg['ip']:
                        await websocket.send(json.dumps({'type': 'test_result', 'cam': cam, 'ok': False, 'msg': 'IP adresa není nastavena'}))
                        continue
                    loop = asyncio.get_event_loop()
                    ok, resp = await loop.run_in_executor(None, cgi_request, cfg['ip'], cfg['user'], cfg['password'], '/')
                    await websocket.send(json.dumps({
                        'type': 'test_result', 'cam': cam, 'ok': ok,
                        'msg': 'Kamera dostupná' if ok else resp
                    }))

                elif cmd_type == 'set_rtsp':
                    rtsp_url    = msg.get('rtsp_url', '')
                    stream_name = msg.get('stream_name', 'cam2')
                    if not rtsp_url:
                        await websocket.send(json.dumps({'type': 'rtsp_result', 'ok': False, 'msg': 'RTSP URL je prázdná'}))
                        continue
                    loop = asyncio.get_event_loop()
                    ok, err = await loop.run_in_executor(None, _restart_mediamtx, rtsp_url, stream_name)
                    await websocket.send(json.dumps({'type': 'rtsp_result', 'ok': ok, 'msg': err}))

                elif cmd_type == 'status':
                    await websocket.send(json.dumps({
                        'type': 'status',
                        'cam1_ip': cameras[1]['ip'],
                        'cam2_ip': cameras[2]['ip'],
                    }))

                elif cmd_type == 'getpos':
                    # VISCA dotaz na aktuální pan/tilt/zoom (pro kalibraci „po souřadnicích")
                    cam = msg.get('cam', 2)
                    cfg = cameras[cam]
                    if not cfg['ip']:
                        await websocket.send(json.dumps({'type': 'pos', 'cam': cam, 'ok': False, 'msg': 'IP není nastavena'}))
                        continue
                    loop = asyncio.get_event_loop()
                    pos = await loop.run_in_executor(None, visca_get_pos, cfg['ip'])
                    if pos:
                        await websocket.send(json.dumps({'type': 'pos', 'cam': cam, 'ok': True, **pos}))
                    else:
                        await websocket.send(json.dumps({'type': 'pos', 'cam': cam, 'ok': False, 'msg': 'VISCA dotaz selhal (port 1259?)'}))

                elif cmd_type == 'absmove':
                    # VISCA absolutní najetí na uložené souřadnice sedadla
                    cam = msg.get('cam', 2)
                    cfg = cameras[cam]
                    if not cfg['ip']:
                        continue
                    try:
                        pan  = int(msg.get('pan', 0))
                        tilt = int(msg.get('tilt', 0))
                        zoom = msg.get('zoom')
                        zoom = int(zoom) if zoom is not None else None
                    except (TypeError, ValueError):
                        continue
                    loop = asyncio.get_event_loop()
                    asyncio.ensure_future(loop.run_in_executor(None, visca_abs_move, cfg['ip'], pan, tilt, zoom))

            except json.JSONDecodeError:
                pass
            except Exception as e:
                print(f'[ERR] Handler: {e}')
                try:
                    await websocket.send(json.dumps({'type': 'error', 'msg': str(e)}))
                except:
                    pass
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        connected_clients.discard(websocket)
        print(f'[WS] Klient odpojen: {ip}')

def run_server():
    """Spustí asyncio WebSocket server v samostatném vlákně."""
    async def _main():
        print(f'[START] PTZ IP Server běží na ws://0.0.0.0:{WS_PORT} (dostupný z LAN)')
        async with websockets.serve(handler, '0.0.0.0', WS_PORT):
            await asyncio.Future()
    asyncio.run(_main())

def _find_html_file():
    """Najde HTML soubor appky v BASE_DIR."""
    for name in ['SL Meeting_Ovládání PTZ kamer.html', 'Ovládání_kamer_1_2_IP.html', 'Ovládání_kamer_1_1_IP.html']:
        if os.path.exists(os.path.join(BASE_DIR, name)):
            return name
    for f in os.listdir(BASE_DIR):
        if f.endswith('.html') and 'kamer' in f.lower():
            return f
    return None

def _lan_ip():
    """Zjistí lokální LAN IP adresu PC (pro zobrazení adresy appky)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('8.8.8.8', 80))  # nic se neposílá, jen zjistí výchozí rozhraní
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return '127.0.0.1'

def _open_app():
    """Otevře appku v prohlížeči přes HTTP server (http://localhost:APP_PORT/),
    aby data šla na server a sdílela se. Vrací True vždy (server servíruje HTML)."""
    webbrowser.open(f'http://localhost{APP_PORT_SUFFIX}/')
    return True

if __name__ == '__main__':
    # Pokud existuje mediamtx.yml, spusť MediaMTX hned při startu
    if os.path.exists(MEDIAMTX_CONF) and os.path.exists(MEDIAMTX_EXE):
        ok, msg = _start_mediamtx()
        print(f'[MEDIAMTX] {"Spuštěn" if ok else "Chyba: " + msg}')
    else:
        print(f'[MEDIAMTX] mediamtx.exe nebo mediamtx.yml nenalezen — nakonfigurujte v appce')

    # WebSocket server — v samostatném vlákně
    ws_thread = threading.Thread(target=run_server, daemon=True)
    ws_thread.start()

    # CORS proxy pro WHEP handshake — v samostatném vlákně
    whep_thread = threading.Thread(target=run_whep_proxy, daemon=True)
    whep_thread.start()

    # HTTP server appky (HTML + datové API) — v samostatném vlákně
    app_thread = threading.Thread(target=run_app_server, daemon=True)
    app_thread.start()

    # Vypiš adresu, na které je appka dostupná z jiných zařízení v síti
    _ip = _lan_ip()
    print('')
    print('  ┌─────────────────────────────────────────────────────────┐')
    print(f'  │  Appka v prohlížeči:  http://localhost{APP_PORT_SUFFIX}/'.ljust(60) + '│')
    print(f'  │  Z jiného zařízení:   http://{_ip}{APP_PORT_SUFFIX}/'.ljust(60) + '│')
    print('  └─────────────────────────────────────────────────────────┘')
    print('')

    # Automaticky otevři appku v prohlížeči (po krátké prodlevě, ať servery naběhnou).
    # Díky tomu stačí spustit server (dvojklik na start_ptz.bat) a appka naskočí sama.
    threading.Timer(1.5, _open_app).start()

    # pystray MUSÍ běžet v hlavním vlákně (požadavek Windows)
    try:
        import pystray
        from PIL import Image, ImageDraw

        def make_icon(color):
            img = Image.new('RGBA', (64, 64), (0, 0, 0, 0))
            d = ImageDraw.Draw(img)
            d.ellipse([8, 8, 56, 56], fill=color)
            return img

        def on_quit(icon, item):
            _stop_mediamtx()
            icon.stop()
            os._exit(0)

        def on_open_browser(icon, item):
            _open_app()

        icon = pystray.Icon(
            'PTZ IP Server',
            make_icon('#22c55e'),
            'PTZ IP Server – běží',
            menu=pystray.Menu(
                pystray.MenuItem('PTZ IP Server – běží', None, enabled=False),
                pystray.MenuItem(f'ws://localhost:{WS_PORT}', None, enabled=False),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem('Otevřít v prohlížeči', on_open_browser),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem('Ukončit', on_quit),
            )
        )
        icon.run()  # blokuje hlavní vlákno
    except ImportError:
        print('[INFO] pystray není dostupný — server běží bez ikonky')
        ws_thread.join()
