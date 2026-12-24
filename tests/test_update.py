"""serve.py's check for a newer release. Nothing here uses the network."""

import io
import json
import sys

import pytest

from make_cases import ROOT

sys.path.insert(0, str(ROOT))
import serve  # noqa: E402


@pytest.mark.parametrize("tag, newer", [
    ("v1.5", False), ("v1.4", False), ("v1.5.0", False), ("v1.5.1", True),
    ("v1.6", True), ("v1.10", True), ("v2.0", True), ("nightly", False),
    ("v9.9\x1b[31m", False), ("", False), (None, False),
])
def test_newer_release(tag, newer):
    note = serve.update_note(tag, "1.5")
    assert bool(note) is newer
    if newer:
        assert tag in note and "v1.5" in note and serve.RELEASES in note


def test_check_prints_only_when_newer(monkeypatch, capsys):
    reply = lambda tag: lambda *a, **k: io.BytesIO(json.dumps({"tag_name": tag}).encode())
    monkeypatch.setattr(serve.urllib.request, "urlopen", reply("v99.0"))
    serve.check_for_update()
    assert "v99.0" in capsys.readouterr().out
    monkeypatch.setattr(serve.urllib.request, "urlopen", reply("v" + serve.VERSION))
    serve.check_for_update()
    assert capsys.readouterr().out == ""


@pytest.mark.parametrize("body", [None, b"not json", b"[]"])
def test_check_is_silent_when_it_fails(monkeypatch, capsys, body):
    def urlopen(*a, **k):
        if body is None:
            raise OSError("offline")
        return io.BytesIO(body)
    monkeypatch.setattr(serve.urllib.request, "urlopen", urlopen)
    serve.check_for_update()
    assert capsys.readouterr().out == ""
