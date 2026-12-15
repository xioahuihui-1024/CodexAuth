"""Single-host encrypted mailbox. Run on loopback behind a dedicated TLS vhost."""
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ORIGIN = "https://" + os.environ["CAPY_HOST"]
DIGEST = os.environ["CAPY_DIGEST"]
assert re.fullmatch("[0-9a-f]{64}", DIGEST)
lock = threading.Condition()
pending = {}
current = ""
last_poll = 0
slots = threading.BoundedSemaphore(24)


class Server(ThreadingHTTPServer):
    def process_request(self, request, address):
        if not slots.acquire(False):
            return self.shutdown_request(request)
        super().process_request(request, address)

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            slots.release()


class Relay(BaseHTTPRequestHandler):
    server_version = "CapySwitch"
    sys_version = ""

    def log_message(self, *args):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def reply(self, status, body=b"", kind="application/json"):
        if isinstance(body, dict):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data: blob:; media-src blob:; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        pages = {"/": ("index.html", "text/html; charset=utf-8"),
                 "/phone.js": ("phone.js", "text/javascript; charset=utf-8"),
                 "/phone.css": ("phone.css", "text/css; charset=utf-8")}
        if self.path not in pages:
            return self.reply(404)
        name, mime = pages[self.path]
        self.reply(200, (ROOT / name).read_bytes(), mime)

    def do_POST(self):
        phone = self.path == "/exchange"
        if phone:
            if self.headers.get("Origin") != ORIGIN:
                return self.reply(403)
        elif self.path in ("/host/poll", "/host/answer"):
            auth = self.headers.get("Authorization", "")
            if not auth.startswith("Bearer ") or not hmac.compare_digest(
                    hashlib.sha256(auth[7:].encode()).hexdigest(), DIGEST):
                return self.reply(403)
        else:
            return self.reply(404)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= (4050000 if phone else 8388608):
                return self.reply(413)
            v = json.loads(self.rfile.read(size))
            if not isinstance(v, dict):
                return self.reply(400)
        except (ValueError, RecursionError, TimeoutError):
            return self.reply(400)
        status, body = exchange(self.path, v)
        self.reply(status, body)


def exchange(path, v):
    global current, last_poll
    route = v.get("route")
    envelope = v.get("box")
    with lock:
        if path == "/host/answer":
            item = pending.get(str(v.get("id")))
            if item and item["sent"] and isinstance(envelope, str):
                item["answer"] = envelope
                lock.notify_all()
            return 204, b""
        if not isinstance(route, str) or not re.fullmatch("[0-9a-f]{64}", route):
            return 400, b""
        if path == "/host/poll":
            current, last_poll = route, time.monotonic()
            lock.notify_all()
            until = last_poll + 16
            while current == route and time.monotonic() < until:
                for key, item in pending.items():
                    if not item["sent"] and item["route"] == route:
                        item["sent"] = True
                        return 200, {"id": key, "box": item["box"]}
                lock.wait(max(0, until - time.monotonic()))
            return 204, b""
        if not isinstance(envelope, str) or not re.fullmatch("[A-Za-z0-9_-]{38,4000000}", envelope):
            return 400, b""
        if not hmac.compare_digest(route, current) or time.monotonic() - last_poll > 45:
            return 503, b""
        if len(pending) >= 6:
            return 429, b""
        key = secrets.token_hex(16)
        pending[key] = item = dict(route=route, box=envelope, sent=False)
        try:
            lock.notify_all()
            lock.wait_for(lambda: "answer" in item or current != route, timeout=36)
            if not item.get("answer"):
                return 504, b""
            return 200, {"box": item["answer"]}
        finally:
            pending.pop(key, None)


if __name__ == "__main__":
    Server(("127.0.0.1", int(os.environ["CAPY_PORT"])), Relay).serve_forever()
