"""Run from the project root with python3 -B -m visualizer."""
import argparse
import json
import subprocess
import webbrowser
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .trace import EXAMPLES, simulate

WEB = Path(__file__).parent / 'web'
SAMPLES = {p.name: p for p in EXAMPLES.glob('*.yo')}
MIME = {'.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml'}
FILES = {'/' + p.name: p for p in WEB.iterdir() if p.suffix in MIME}


class Handler(BaseHTTPRequestHandler):
    def send(self, data, mime='application/json', status=200):
        if mime == 'application/json':
            data = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionResetError, BrokenPipeError):
            pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/api/examples':
            return self.send(sorted(SAMPLES))
        if path.startswith('/api/examples/') and path[14:] in SAMPLES:
            source = SAMPLES[path[14:]].read_text(encoding='utf-8-sig')
            return self.send(simulate(source))
        asset = FILES.get('/index.html' if path == '/' else path)
        if asset:
            return self.send(asset.read_bytes(), MIME[asset.suffix])
        self.send({'error': '找不到资源。'}, status=404)

    def do_POST(self):
        if self.path != '/api/trace' or self.headers.get_content_type() != 'application/json':
            return self.send({'error': '仅接受 JSON 格式的程序。'}, status=400)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 512 * 1024:
                raise ValueError('程序文件过大或内容为空。')
            source = json.loads(self.rfile.read(size))
            if not isinstance(source, str):
                raise ValueError('请传入 .yo 文本。')
            self.send(simulate(source.lstrip('\ufeff')))
        except (ValueError, RecursionError) as exc:
            self.send({'error': str(exc)}, status=400)


def open_page(url):
    explorer = Path('/mnt/c/Windows/explorer.exe')
    if explorer.is_file():
        subprocess.Popen([str(explorer), url])
    else:
        webbrowser.open(url)


def is_ours(port):
    conn = HTTPConnection('127.0.0.1', port, timeout=2)
    try:
        conn.request('GET', '/')
        response = conn.getresponse()
        return response.status == 200 and response.read(65536) == FILES['/index.html'].read_bytes()
    except (OSError, HTTPException):
        return False
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description='Y86-64 本地模拟器')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--open', action='store_true', help='同时打开默认浏览器')
    args = parser.parse_args()
    try:
        server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    except OSError:
        if args.open and is_ours(args.port):
            open_page(f'http://127.0.0.1:{args.port}/')
            return
        parser.error(f'端口 {args.port} 不可用。可通过 --port 指定其他端口。')
    with server:
        url = f'http://127.0.0.1:{server.server_port}/'
        print(f'Y86-64  {url}   Ctrl+C 退出', flush=True)
        if args.open:
            open_page(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    main()
