"""Check the checkout before release. Never send test reports to the public app."""
import json
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Preview(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT / 'web/public', **kwargs)

    def log_message(self, *args):
        pass

    def reply(self, obj):
        data = json.dumps(obj).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        if self.path == '/api/presence':
            return self.reply({'online': 1})
        self.send_error(404)

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/api/memories':
            return self.reply({'memories': []})
        if path == '/api/flights':
            now = time.time()
            return self.reply({'served': now, 'answer': {'source': 'adsb.lol', 'wx': [],
                't0': now, 'built': now, 'ac': []}})
        if path in ('/metro_amd.json', '/flights/lights.json', '/flights/streets.json'):
            self.directory = str(ROOT / 'site-tiles')
        super().do_GET()


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


if __name__ == '__main__':
    for js in [*sorted((ROOT / 'web/public').glob('*.js')), ROOT / 'worker/src/index.js']:
        run('node', '--check', js)
    run('node', 'scripts/check_feeds.mjs')
    with ThreadingHTTPServer(('127.0.0.1', 0), Preview) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f'http://127.0.0.1:{server.server_port}/'
        try:
            run(sys.executable, '-u', 'scripts/check_atlas.py', '--url', url)
            run(sys.executable, '-u', 'scripts/check_transit.py', url)
            run(sys.executable, '-u', 'scripts/check_bus_turn.py', url)
        finally:
            server.shutdown()
