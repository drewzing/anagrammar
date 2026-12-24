"""
serve.py - run anagrammar's page locally, with your Towers of Babble word list.

    python serve.py [--game "<game folder>"] [--port 8000] [--no-update-check]

Serves this folder on 127.0.0.1 only. With a game folder (or the
ANAGRAMMAR_GAME environment variable), GET /local/game.txt returns the merged
word list, built in memory at start and never written to disk. Without one,
that URL is a 404 and the page uses enable-words.txt.

GET /local/mechanics.json returns the game's explanations of its stats, also
read at start. It is [] without a game folder.

GET /local/odds.json returns local/odds.json (the game's letter odds, kept
out of the repository) when that file exists, and is a 404 otherwise.

At start it asks GitHub for the latest release and prints a line if that is
newer than this copy. --no-update-check turns that off.
"""

import argparse
import functools
import hashlib
import http.server
import json
import mimetypes
import os
import re
import sys
import threading
import urllib.request
from pathlib import Path
from urllib.parse import unquote

import babble

ROOT = Path(__file__).resolve().parent
ODDS = ROOT / "local" / "odds.json"
VERSION = "1.6.1"  # set to the new number in the commit each release tags
RELEASES = "https://github.com/drewzing/anagrammar/releases/latest"
LATEST_API = "https://api.github.com/repos/drewzing/anagrammar/releases/latest"


def update_note(tag, version=VERSION):
    """The line to print when release tag (such as "v1.6") is newer than version, or ""."""
    if not isinstance(tag, str) or not re.fullmatch(r"v[0-9]+(\.[0-9]+)*", tag):
        return ""

    def numbers(text):
        out = [int(n) for n in text.split(".")]
        while out and not out[-1]:
            out.pop()  # 1.5.0 is 1.5
        return out

    if numbers(tag[1:]) <= numbers(version):
        return ""
    return f"A newer version is out: {tag} (this copy is v{version}). Download: {RELEASES}"


def check_for_update():
    """Print a line if GitHub has a newer release. Says nothing if it can't tell."""
    try:
        request = urllib.request.Request(LATEST_API, headers={"User-Agent": "anagrammar"})
        with urllib.request.urlopen(request, timeout=5) as reply:
            note = update_note(json.load(reply).get("tag_name"))
    except (OSError, ValueError, AttributeError):
        return
    if note:
        print(note, flush=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    game_text = None  # bytes, or None
    game_etag = None
    mechanics = b"[]"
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
        if path in ("/local/odds.json", "/local/mechanics.json"):
            try:
                body = Handler.mechanics if path == "/local/mechanics.json" else ODDS.read_bytes()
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
    p.add_argument("--no-update-check", action="store_true",
                   help="don't ask GitHub whether a newer version is out")
    args = p.parse_args()

    note = "No game folder given: the page uses the ENABLE word list"
    if args.game:
        try:
            entries = babble.load(args.game)
        except (FileNotFoundError, json.JSONDecodeError, KeyError) as e:
            sys.exit(str(e))
        Handler.game_text = babble.to_text(entries).encode("utf-8")
        Handler.game_etag = '"' + hashlib.sha256(Handler.game_text).hexdigest()[:32] + '"'
        Handler.mechanics = json.dumps(babble.read_explanations(args.game, entries)).encode("utf-8")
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
            print("Reroll: game odds from local/odds.json")
            if anagrammar.odds_stale(data, args.game):
                print("  The game has updated since local/odds.json was made, "
                      "so its odds may be out of date.")
    print("Leave this window open while you use the page. Press Ctrl+C to stop.", flush=True)
    if not args.no_update_check:
        threading.Thread(target=check_for_update, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
