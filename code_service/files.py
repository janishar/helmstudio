"""The job folder as code_service sees it (uid code, group code; the job's own user owns it). Every path is walked
one component at a time from an open directory with O_NOFOLLOW, so a link a script made never leads out of the
folder (a link to /run/secrets would otherwise be read and packed); links are refused at pack."""

import hashlib
import itertools
import json
import os
import re
import stat
import zipfile
from dataclasses import dataclass
from pathlib import Path

WRITE_MAX = 256 << 10  # a file written or read through a message (NATS max_payload is 1 MB)
# what a bundle may hold (plan 59: the page's text files, pictures, sound, fonts, data)
BUNDLE = {
    ".html",
    ".js",
    ".mjs",
    ".json",
    ".css",
    ".svg",
    ".txt",
    ".png",
    ".jpg",
    ".webp",
    ".bin",
    ".wav",
    ".mp3",
    ".woff2",
    ".ttf",
    ".otf",
}
BUNDLE_FILES, BUNDLE_BYTES = 300, 200 << 20
PLAIN = re.compile(r"(?!/)(?!.*(^|/)\.\.?(/|$))[A-Za-z0-9_][A-Za-z0-9_./-]*")
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
# a file opened to read: never through a link, never waiting on a FIFO or a device a script made (O_NONBLOCK), its
# type checked on the open handle before a byte is read
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
WALK_MAX = 20000  # entries a walk reads (the agent's per-job cap, CODE_FILES): a million empty files never fill memory


class Refused(ValueError):
    """A path or file the workspace refuses (reply code refused)."""


def plain(rel: str) -> str:
    """rel when it is a plain relative path (no leading /, no . or .. part, no backslash), else Refused."""
    if len(rel) > 200 or not PLAIN.fullmatch(rel) or "//" in rel:
        raise Refused(f"Not a plain relative path: {rel[:80]}")
    return rel


def _parent(root: Path, rel: str, create: bool, hidden: bool = False) -> tuple[int, str]:
    """An open fd of rel's parent folder inside root (made 2770 when create) and rel's last part. hidden: our own
    paths (.helm/stills/…), which may start with a dot."""
    parts = (rel if hidden else plain(rel)).split("/")
    if any(p in ("", ".", "..") for p in parts):
        raise Refused(f"Not a plain relative path: {rel[:80]}")
    fd = os.open(root, DIR_FLAGS)
    try:
        for part in parts[:-1]:
            try:
                nxt = os.open(part, DIR_FLAGS, dir_fd=fd)
            except FileNotFoundError:
                if not create:
                    raise
                os.mkdir(part, 0o2770, dir_fd=fd)
                nxt = os.open(part, DIR_FLAGS, dir_fd=fd)
                os.fchmod(nxt, 0o2770)  # whatever the umask: the job and code share it
            except OSError as e:  # ELOOP / ENOTDIR: a link or a file in the way
                raise Refused(f"Not a folder: {part}") from e
            os.close(fd)
            fd = nxt
    except BaseException:
        os.close(fd)
        raise
    return fd, parts[-1]


def _create(fd: int, name: str, rel: str) -> int:
    """A new file `name` in the folder fd, group-writable: whatever was there (the job's file, a link) is unlinked
    first, so a file the job owns or closed is replaced, never written through."""
    try:
        os.unlink(name, dir_fd=fd)
    except FileNotFoundError:
        pass
    except OSError as e:  # a folder of that name
        raise Refused(f"Cannot write {rel}: {e.strerror}") from e
    try:
        f = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o660, dir_fd=fd)
    except OSError as e:
        raise Refused(f"Cannot write {rel}: {e.strerror}") from e
    os.fchmod(f, 0o660)
    return f


def write(root: Path, rel: str, data: bytes) -> int:
    """data into root/rel (parents made), never through a link; its size."""
    fd, name = _parent(root, rel, True)
    try:
        with os.fdopen(_create(fd, name, rel), "wb") as out:
            out.write(data)
        return len(data)
    finally:
        os.close(fd)


def write_from(root: Path, rel: str, src: Path) -> int:
    """The file src copied into root/rel (parents made), never through a link; its size."""
    fd, name = _parent(root, rel, True)
    try:
        with os.fdopen(_create(fd, name, rel), "wb") as out, open(src, "rb") as inp:
            return sum(out.write(chunk) for chunk in iter(lambda: inp.read(1 << 20), b""))
    finally:
        os.close(fd)


def _open_file(fd: int, name: str, rel: str) -> int:
    """name in the folder fd opened to read (FILE_FLAGS): a plain file only, else Refused."""
    try:
        f = os.open(name, FILE_FLAGS, dir_fd=fd)
    except OSError as e:
        raise (FileNotFoundError(rel) if isinstance(e, FileNotFoundError) else Refused(f"Cannot read {rel}")) from e
    if not stat.S_ISREG(os.fstat(f).st_mode):
        os.close(f)
        raise Refused(f"Not a file: {rel}")
    return f


def read(root: Path, rel: str, limit: int, hidden: bool = False) -> bytes:
    """root/rel (at most limit bytes, else Refused), never through a link, never a FIFO. Blocking: callers run it
    in a thread."""
    fd, name = _parent(root, rel, False, hidden)
    try:
        with os.fdopen(_open_file(fd, name, rel), "rb") as src:
            data = src.read(limit + 1)
        if len(data) > limit:
            raise Refused(f"{rel}: over {limit >> 10} KB")
        return data
    finally:
        os.close(fd)


@dataclass
class Entry:
    path: str
    bytes: int
    link: bool
    fd: int  # its folder's fd while walking (closed after)
    name: str


def walk(root: Path, skip_hidden: bool = True):
    """Every file and link under root (folders are walked, never through a link), as Entry, in path order; a hidden
    part (.helm/, .cache) is skipped when skip_hidden. Refused past WALK_MAX entries read."""
    seen = 0

    def rec(fd: int, prefix: str):
        nonlocal seen
        with os.scandir(fd) as it:
            items = list(itertools.islice(it, WALK_MAX - seen + 1))
        seen += len(items)
        if seen > WALK_MAX:
            raise Refused(f"Over {WALK_MAX} files in the workspace")
        items.sort(key=lambda e: e.name)
        for e in items:
            if skip_hidden and e.name.startswith("."):
                continue
            st = e.stat(follow_symlinks=False)
            rel = prefix + e.name
            if stat.S_ISLNK(st.st_mode):
                yield Entry(rel, 0, True, fd, e.name)
            elif stat.S_ISDIR(st.st_mode):
                try:
                    sub = os.open(e.name, DIR_FLAGS, dir_fd=fd)
                except OSError:
                    yield Entry(rel + "/", 0, False, fd, e.name)  # unreadable: pack refuses it
                    continue
                try:
                    yield from rec(sub, rel + "/")
                finally:
                    os.close(sub)
            elif stat.S_ISREG(st.st_mode):
                yield Entry(rel, st.st_size, False, fd, e.name)

    top = os.open(root, DIR_FLAGS)
    try:
        yield from rec(top, "")
    finally:
        os.close(top)


def pack(root: Path, helm: dict, zip_path: Path) -> list[dict]:
    """The bundle: every file of a bundle type under root (hidden parts and other types left out; helm.json written
    from `helm`, not the folder's) zipped at zip_path; its files' [{path, bytes, sha256}]. Refused: a link, an
    unreadable file or folder, over 300 files or 200 MB, no index.html."""
    files, total = [], 0
    helm_bytes = json.dumps(helm, indent=1, ensure_ascii=False).encode()
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for e in walk(root):
            if e.link:
                raise Refused(f"Link in the workspace: {e.path}")
            if e.path.endswith("/"):
                raise Refused(f"Cannot read {e.path}")
            if Path(e.path).suffix.lower() not in BUNDLE or e.path in ("helm.json", "manifest.json"):
                continue
            if len(files) + 2 > BUNDLE_FILES or total + e.bytes > BUNDLE_BYTES:
                raise Refused("Bundle over 300 files or 200 MB")
            try:
                f = _open_file(e.fd, e.name, e.path)  # swapped for a FIFO mid-walk: refused, never waited on
            except FileNotFoundError as err:
                raise Refused(f"Cannot read {e.path}") from err
            h, size = hashlib.sha256(), 0
            with os.fdopen(f, "rb") as src, z.open(e.path, "w") as dst:
                while chunk := src.read(1 << 20):
                    h.update(chunk)
                    dst.write(chunk)
                    size += len(chunk)
            files.append({"path": e.path, "bytes": size, "sha256": h.hexdigest()})
            total += size
        z.writestr("helm.json", helm_bytes)
        files.append({"path": "helm.json", "bytes": len(helm_bytes), "sha256": hashlib.sha256(helm_bytes).hexdigest()})
    if not any(f["path"] == "index.html" for f in files):
        raise Refused("No index.html")
    return sorted(files, key=lambda f: f["path"])
