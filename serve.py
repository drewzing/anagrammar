"""
serve.py - run anagrammar's page locally, with your Towers of Babble word list.

    python serve.py [--game "<game folder>"] [--port 8000]

Serves this folder on 127.0.0.1 only. With a game folder (or the
ANAGRAMMAR_GAME environment variable), GET /local/game.txt returns the merged
word list, built in memory at start and never written to disk. Without one,
that URL is a 404 and the page uses words.txt (ENABLE).

GET /local/odds.json returns local/odds.json (the game's letter odds, kept
out of the repository) when that file exists, and is a 404 otherwise.
"""

import argparse
import functools
import hashlib
import http.server
import json
import mimetypes
import os
import sys
from pathlib import Path
from urllib.parse import unquote

import babble

ROOT = Path(__file__).resolve().parent
ODDS = ROOT / "local" / "odds.json"


class Handler(http.server.SimpleHTTPRequestHandler):
    game_text = None  # bytes, or None
    game_etag = None
    _cache_set = False

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript",
        ".css": "text/css", ".html": "text/html", ".txt": "text/plain; charset=utf-8",
    }

    def end_headers(self):
        if not self._cache_set:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def allowed(self):
        """Host and path checks. Sends the error and returns False if refused."""
        port = self.server.server_address[1]
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            self.send_error(403)  # DNS-rebinding guard
            return False
        path = unquote(self.path.split("?", 1)[0].split("#", 1)[0])
        if any(part.startswith(".") for part in path.replace("\\", "/").split("/")):
            self.send_error(404)  # .git and other dot-paths
            return False
        return True

    def do_GET(self):
        self._cache_set = False
        if not self.allowed():
            return
        path = unquote(self.path.split("?", 1)[0])
        if path == "/local/game.txt":
            if Handler.game_text is None:
                self.send_error(404)
                return
            self._cache_set = True
            if self.headers.get("If-None-Match") == Handler.game_etag:
                self.send_response(304)
                self.send_header("ETag", Handler.game_etag)
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(Handler.game_text)))
            self.send_header("ETag", Handler.game_etag)
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            if self.command == "GET":
                self.wfile.write(Handler.game_text)
            return
        if path == "/local/odds.json":
            try:
                body = ODDS.read_bytes()
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if self.command == "GET":
                self.wfile.write(body)
            return
        if path.startswith("/local"):
            self.send_error(404)
            return
        if self.command == "HEAD":
            super().do_HEAD()
        else:
            super().do_GET()

    do_HEAD = do_GET


def main():
    p = argparse.ArgumentParser(description="Serve anagrammar locally.")
    p.add_argument("--game", default=os.environ.get("ANAGRAMMAR_GAME", ""),
                   help="the game's install folder (or set ANAGRAMMAR_GAME)")
    p.add_argument("--port", type=int, default=8000)
    args = p.parse_args()

    note = "No game folder given: the page uses words.txt (ENABLE)"
    if args.game:
        try:
            entries = babble.load(args.game)
        except (FileNotFoundError, json.JSONDecodeError, KeyError) as e:
            sys.exit(str(e))
        Handler.game_text = babble.to_text(entries).encode("utf-8")
        Handler.game_etag = '"' + hashlib.sha256(Handler.game_text).hexdigest()[:32] + '"'
        note = f"Towers of Babble: {len(entries):,} words"

    handler = functools.partial(Handler, directory=str(ROOT))
    try:
        server = http.server.ThreadingHTTPServer(("127.0.0.1", args.port), handler)
    except OSError as e:
        sys.exit(f"Cannot listen on port {args.port}: {e}")
    print(f"http://127.0.0.1:{args.port}/")
    print(note)
    if ODDS.is_file():
        import anagrammar
        try:
            data = json.loads(ODDS.read_text(encoding="utf-8"))
            anagrammar.parse_odds(data)
        except ValueError as e:
            print(f"local/odds.json can't be used: {e}")
        else:
            print("Keep or reroll: game odds from local/odds.json")
            if anagrammar.odds_stale(data, args.game):
                print("  The game has updated since local/odds.json was made, "
                      "so its odds may be out of date.")
    print("Leave this window open while you use the page. Press Ctrl+C to stop.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
