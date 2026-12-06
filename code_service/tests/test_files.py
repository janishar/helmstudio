"""The job folder from code_service's side: plain paths only, never through a link, and the bundle's rules."""

import json
import os
import zipfile

import pytest

import files
from files import Refused


@pytest.mark.parametrize(
    "bad", ["../x.js", "/etc/passwd", "a/../b.js", "./a.js", ".hidden.js", "a//b.js", "", "a\\b.js"]
)
def test_plain_paths_only(bad):
    with pytest.raises(Refused):
        files.plain(bad)


def test_write_and_read_never_through_a_link(tmp_path):
    root, outside = tmp_path / "job", tmp_path / "secret"
    root.mkdir()
    outside.write_text("key")
    files.write(root, "scenes/1.js", b"ok")
    assert files.read(root, "scenes/1.js", 10) == b"ok"
    (root / "leak.txt").symlink_to(outside)
    (root / "dir").symlink_to(tmp_path)
    with pytest.raises(Refused):
        files.read(root, "leak.txt", 100)
    with pytest.raises(Refused):
        files.read(root, "dir/secret", 100)
    files.write(root, "leak.txt", b"x")  # the link is replaced by a file, never written through
    assert not (root / "leak.txt").is_symlink() and (root / "leak.txt").read_bytes() == b"x"
    with pytest.raises(Refused):
        files.write(root, "dir/new.txt", b"x")
    assert outside.read_text() == "key" and not (tmp_path / "new.txt").exists()
    with pytest.raises(Refused):
        files.read(root, "scenes/1.js", 1)  # over the limit


def page(root, extra=()):
    files.write(root, "index.html", b"<script src='a.js'></script>")
    files.write(root, "a.js", b"window.READY = true")
    for rel in extra:
        files.write(root, rel, b"x")


def test_pack_keeps_bundle_files_and_writes_helm_json(tmp_path):
    root = tmp_path / "job"
    root.mkdir()
    page(root, ["prep.py", "data.csv", "assets/logo.png", "GUIDE.md"])
    (root / ".helm").mkdir()
    (root / ".helm" / "0-0.jpg").write_bytes(b"x")  # our own stills: never in a bundle
    files.write(root, "helm.json", b'{"width": 1}')  # the folder's own is replaced by studio's values
    listed = files.pack(root, {"width": 1920}, tmp_path / "b.zip")
    assert [f["path"] for f in listed] == ["a.js", "assets/logo.png", "helm.json", "index.html"]
    with zipfile.ZipFile(tmp_path / "b.zip") as z:
        assert json.loads(z.read("helm.json")) == {"width": 1920}


def test_pack_refuses_a_link_anywhere(tmp_path):
    root = tmp_path / "job"
    root.mkdir()
    page(root)
    os.makedirs(root / "lib")
    (root / "lib" / "x.js").symlink_to("/etc/passwd")
    with pytest.raises(Refused, match="Link in the workspace: lib/x.js"):
        files.pack(root, {}, tmp_path / "b.zip")


def test_pack_limits(tmp_path):
    root = tmp_path / "job"
    root.mkdir()
    files.write(root, "a.js", b"x")
    with pytest.raises(Refused, match="No index.html"):
        files.pack(root, {}, tmp_path / "b.zip")
    page(root, [f"f/{i}.json" for i in range(299)])
    with pytest.raises(Refused, match="over 300 files"):
        files.pack(root, {}, tmp_path / "c.zip")


def test_a_closed_folder_is_refused_at_pack(tmp_path):
    root = tmp_path / "job"
    root.mkdir()
    page(root, ["d/x.js"])
    os.chmod(root / "d", 0)
    try:
        if os.access(root / "d", os.R_OK):
            pytest.skip("running as root")
        with pytest.raises(Refused, match="Cannot read d/"):
            files.pack(root, {}, tmp_path / "b.zip")
    finally:
        os.chmod(root / "d", 0o700)


def test_a_fifo_is_refused_at_once_never_waited_on(tmp_path):
    os.mkfifo(tmp_path / "x.js")  # a script's: an open without O_NONBLOCK would wait for a writer forever
    with pytest.raises(Refused, match="Not a file"):
        files.read(tmp_path, "x.js", 100)
    (tmp_path / "index.html").write_text("<p>")  # pack walks plain files only (a FIFO swapped in mid-walk: Refused)
    assert [f["path"] for f in files.pack(tmp_path, {}, tmp_path.parent / "b.zip")] == ["helm.json", "index.html"]


def test_a_walk_stops_past_its_cap(tmp_path, monkeypatch):
    monkeypatch.setattr(files, "WALK_MAX", 5)
    for i in range(6):
        (tmp_path / f"{i}.js").write_text("")
    with pytest.raises(Refused, match="Over 5 files"):
        list(files.walk(tmp_path))
    (tmp_path / "5.js").unlink()
    assert len(list(files.walk(tmp_path))) == 5
