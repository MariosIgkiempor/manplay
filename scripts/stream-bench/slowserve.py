"""A file server with Range support behind a simulated slow link: every request waits one round
trip before its headers, and all answers share one bandwidth cap. Logs each request to stderr.

usage: slowserve.py <dir> <port> <rtt_ms> <mbit_per_s>
"""

import os
import re
import sys
import threading
import time
from urllib.parse import unquote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT, PORT, RTT, MBIT = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]) / 1000, float(sys.argv[4])
BYTES_PER_S = MBIT * 1_000_000 / 8
START = time.monotonic()


class Link:
    """One shared pipe: bytes go out no faster than BYTES_PER_S in total."""

    def __init__(self):
        self.lock = threading.Lock()
        self.free_at = time.monotonic()

    def send(self, n):
        with self.lock:
            now = time.monotonic()
            self.free_at = max(self.free_at, now) + n / BYTES_PER_S
            wait = self.free_at - now
        if wait > 0:
            time.sleep(wait)


LINK = Link()
SLICE = 16 * 1024


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def do_HEAD(self):
        self.answer(head=True)

    def do_GET(self):
        self.answer(head=False)

    def do_PROPFIND(self):
        """Depth 0 on a file: its size, as Taildrive answers it."""
        time.sleep(RTT)
        path = os.path.join(ROOT, unquote(self.path.lstrip("/")))
        if not os.path.isfile(path):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
        else:
            body = (
                '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:"><D:response>'
                f"<D:href>{self.path}</D:href><D:propstat><D:prop>"
                f"<D:getcontentlength>{os.path.getsize(path)}</D:getcontentlength>"
                "</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>"
                "</D:response></D:multistatus>"
            ).encode()
            self.send_response(207)
            self.send_header("Content-Type", "application/xml")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        t = time.monotonic() - START
        print(f"{t:8.3f} PROPFIND {self.path}", file=sys.stderr, flush=True)

    def answer(self, head):
        time.sleep(RTT)
        path = os.path.join(ROOT, unquote(self.path.lstrip("/").split("?")[0]))
        if not os.path.isfile(path):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        size = os.path.getsize(path)
        rng = self.headers.get("Range")
        start, end, status = 0, size - 1, 200
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            a, b = m.group(1), m.group(2)
            if a == "":
                start, end = size - int(b), size - 1
            else:
                start = int(a)
                end = min(int(b), size - 1) if b else size - 1
            status = 206
        self.send_response(status)
        kind = {"mp3": "audio/mpeg", "flac": "audio/flac", "m4a": "audio/mp4"}.get(
            path.rsplit(".", 1)[-1], "application/octet-stream"
        )
        self.send_header("Content-Type", kind)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        sent = 0
        if not head:
            try:
                with open(path, "rb") as f:
                    f.seek(start)
                    left = end - start + 1
                    while left > 0:
                        chunk = f.read(min(SLICE, left))
                        LINK.send(len(chunk))
                        self.wfile.write(chunk)
                        sent += len(chunk)
                        left -= len(chunk)
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
        t = time.monotonic() - START
        print(f"{t:8.3f} {self.command} {self.path} {rng or '-'} sent={sent}", file=sys.stderr, flush=True)


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *_):
        """A player hangs up mid-answer whenever it seeks: not an error."""


Server(("127.0.0.1", PORT), Handler).serve_forever()
