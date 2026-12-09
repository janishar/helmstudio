"""Uploads: POST /uploads, PUT the bytes to the signed /files link, complete; the checks on each step."""

import io
import shutil
import subprocess
import wave
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlsplit

import pytest
from helpers import NO_SUCH_ID, STUDIO, all_takes, ok, png_bytes, upload
from PIL import Image
from test_thumbs import facts_of

needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="no ffmpeg to make the sounds")


def start(client, data: bytes, filename: str = "tiny photo.png", ct: str = "image/png") -> dict:
    return ok(
        client.post(
            f"{STUDIO}/uploads",
            json={"filename": filename, "content_type": ct, "bytes": len(data)},
        ),
        201,
    )


def split(upload_url: str) -> tuple[str, dict]:
    """The link's path and its query as a dict."""
    link = urlsplit(upload_url)
    return link.path, {k: v[0] for k, v in parse_qs(link.query).items()}


def put(anon, path: str, params: dict, data: bytes, ct: str = "image/png"):
    return anon.put(path, params=params, content=data, headers={"Content-Type": ct})


def test_upload_becomes_a_take(api, anon, user_a):
    data = png_bytes(37, 23)
    up = start(api, data)
    tid, owner = up["take_id"], user_a["user"]["id"]
    assert (up["content_type"], up["bytes"]) == ("image/png", len(data))
    path, q = split(up["upload_url"])
    assert path == f"/files/u/{owner}/uploads/{tid}.png"
    assert (q["bytes"], q["ct"]) == (str(len(data)), "image/png") and {"exp", "sig"} <= set(q)

    # pending: not in the gallery, and nothing to complete yet
    assert tid not in {t["id"] for t in all_takes(api, source="upload")}
    r = api.post(f"{STUDIO}/uploads/{tid}/complete")
    assert r.status_code == 409 and r.json()["detail"] == "upload not received"

    assert put(anon, path, q, data).status_code == 204
    assert put(anon, path, q, data).status_code == 409  # single use: never overwritten

    take = ok(api.post(f"{STUDIO}/uploads/{tid}/complete"))
    assert {
        k: take[k]
        for k in (
            "id",
            "kind",
            "source",
            "title",
            "content_type",
            "width",
            "height",
            "bytes",
            "starred",
            "session_id",
            "run_id",
            "made_with",
            "parents",
        )
    } == {
        "id": tid,
        "kind": "image",
        "source": "upload",
        "title": "tiny photo",
        "content_type": "image/png",
        "width": 37,
        "height": 23,
        "bytes": len(data),
        "starred": False,
        "session_id": None,
        "run_id": None,
        "made_with": None,
        "parents": [],
    }
    assert ok(api.post(f"{STUDIO}/uploads/{tid}/complete")) == take  # again: the same take
    assert (
        put(anon, path, q, b"x" * len(data)).status_code == 409
    )  # a checked upload is never replaced
    assert ok(api.get(f"{STUDIO}/takes/{tid}")) == {
        **take,
        "children": [],
        "decisions": [],
    }  # children and decisions only on GET
    for link in (take["url"], take["thumb_url"]):  # the original is its own thumbnail in 1.2
        r = anon.get(link)
        assert r.status_code == 200 and r.content == data
    newest = ok(api.get(f"{STUDIO}/takes", params={"source": "upload", "limit": 1}))["takes"]
    assert [t["id"] for t in newest] == [tid]
    assert tid not in {t["id"] for t in all_takes(api, source="create")}
    assert api.post(f"{STUDIO}/takes/{tid}/reuse").status_code == 409  # no settings to reuse


def test_create_rejects_bad_requests(api):
    good = {"filename": "a.png", "content_type": "image/png", "bytes": 10}
    for change in (
        {"bytes": 52428801},  # over 50 MB
        {"bytes": 0},
        {"content_type": "image/gif"},
        {"content_type": "text/plain"},
        {"filename": ""},
        {"filename": "x" * 256},
        {"extra": 1},
    ):
        r = api.post(f"{STUDIO}/uploads", json=good | change)
        assert r.status_code == 422, f"{change}: {r.status_code} {r.text}"
    for ct, ext in (("image/jpeg", "jpg"), ("image/webp", "webp")):
        up = ok(api.post(f"{STUDIO}/uploads", json=good | {"content_type": ct}), 201)
        assert split(up["upload_url"])[0].endswith(f"/{up['take_id']}.{ext}")


def test_audio_takes_300_mb_an_image_50(api, anon):
    """API 1.159: a long WAV (about 100 MB) uploads directly; an image over 50 MB and audio over 300 MB are refused."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:  # 520 s of 48 kHz stereo 16-bit silence: 99.8 MB
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(bytes(4 * 48000 * 520))
    data = buf.getvalue()
    assert len(data) > 52428800
    take = upload(api, anon, data, "long.wav", content_type="audio/wav", duration_s=520)
    assert (take["kind"], take["bytes"]) == ("audio", len(data))
    for body, text in (
        (
            {"filename": "a.png", "content_type": "image/png", "bytes": 52428801},
            "file is larger than 50 MB",
        ),
        (
            {
                "filename": "a.wav",
                "content_type": "audio/wav",
                "bytes": 314572801,
                "duration_s": 600,
            },
            "audio is larger than 300 MB",
        ),
    ):
        r = api.post(f"{STUDIO}/uploads", json=body)
        assert (r.status_code, r.json()["detail"]) == (422, text), r.text


def test_a_text_file_is_not_an_image(api, anon):
    data = b"just some text, not a png at all\n"
    up = start(api, data, "notes.png")
    path, q = split(up["upload_url"])
    assert put(anon, path, q, data).status_code == 204  # files_service only stores bytes
    r = api.post(f"{STUDIO}/uploads/{up['take_id']}/complete")
    assert r.status_code == 422, r.text
    # discarded
    assert api.get(f"{STUDIO}/takes/{up['take_id']}").status_code == 404
    assert api.post(f"{STUDIO}/uploads/{up['take_id']}/complete").status_code == 404


def complete(api, anon, data: bytes, ct: str, filename: str = "photo.jpg"):
    up = start(api, data, filename, ct)
    path, q = split(up["upload_url"])
    assert put(anon, path, q, data, ct).status_code == 204
    return api.post(f"{STUDIO}/uploads/{up['take_id']}/complete")


def test_a_turned_jpeg_is_recorded_upright(api, anon):
    exif = Image.Exif()
    exif[0x0112] = 6  # stored 40 x 20, shown turned a quarter: 20 x 40
    buf = io.BytesIO()
    Image.new("RGB", (40, 20), "red").save(buf, "JPEG", exif=exif)
    take = ok(complete(api, anon, buf.getvalue(), "image/jpeg"))
    assert (take["width"], take["height"]) == (20, 40)


def test_more_than_50_megapixels_is_refused(api, anon):
    buf = io.BytesIO()
    Image.new("1", (8000, 7000)).save(buf, "PNG")  # 56 MP in a few KB
    r = complete(api, anon, buf.getvalue(), "image/png", "flat.png")
    assert r.status_code == 422 and "larger than 50 MP" in r.text, r.text


def test_put_link_checks(api, anon):
    data = png_bytes(8, 8)
    up = start(api, data)
    path, q = split(up["upload_url"])
    flipped = q["sig"][:-1] + ("0" if q["sig"][-1] != "0" else "1")
    for params in (
        {},
        {k: v for k, v in q.items() if k != "sig"},
        q | {"sig": flipped},  # tampered
        q | {"exp": str(int(q["exp"]) - 3600)},  # re-dated into the past
        q | {"exp": str(int(q["exp"]) + 3600)},
        q | {"bytes": str(len(data) + 1)},
        q | {"ct": "image/webp"},
    ):
        r = put(anon, path, params, data)
        assert r.status_code == 403, f"{params}: {r.status_code} {r.text}"
    sibling = path.rsplit("/", 1)[0] + f"/{NO_SUCH_ID}.png"
    assert put(anon, sibling, q, data).status_code == 403  # the signature covers the key
    assert put(anon, "/files/elsewhere/x.png", q, data).status_code == 403
    assert (
        put(anon, path, q, data[:-1]).status_code == 411
    )  # Content-Length is not the signed bytes
    assert put(anon, path, q, data, ct="image/jpeg").status_code == 415
    # nothing was stored by the refused tries: the link still works once
    assert api.post(f"{STUDIO}/uploads/{up['take_id']}/complete").status_code == 409
    assert put(anon, path, q, data).status_code == 204
    take = ok(api.post(f"{STUDIO}/uploads/{up['take_id']}/complete"))
    # a GET link of the same key never verifies as a PUT
    get_path, get_q = split(take["url"])
    assert get_path == path
    assert put(anon, path, get_q, data).status_code == 403
    assert put(anon, path, get_q | {"bytes": q["bytes"], "ct": q["ct"]}, data).status_code == 403


def test_unknown_upload_ids(api):
    for tid in (NO_SUCH_ID, "not-a-uuid"):
        assert api.post(f"{STUDIO}/uploads/{tid}/complete").status_code == 404


def test_two_puts_of_one_link_store_once(api, anon):
    """The store decides (a conditional create): of two PUTs at once exactly one stores, so what complete checks stays."""
    data = png_bytes(9, 9)
    path, q = split(start(api, data)["upload_url"])
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(
            pool.map(lambda body: put(anon, path, q, body).status_code, [data, b"<" * len(data)])
        )
    assert codes == [204, 409]


def sound(tmp_path, name: str, *codec: str) -> bytes:
    """2 s of a 440 Hz stereo tone made by ffmpeg in the codec and container of name."""
    out = tmp_path / name
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=2:r=44100", "-ac", "2", *codec,
                    str(out)], check=True)  # fmt: skip
    return out.read_bytes()


@needs_ffmpeg
def test_a_flac_upload_plays(api, anon, tmp_path):
    """API 1.160: a FLAC is an audio take as it is: served as audio/flac, its facts read."""
    data = sound(tmp_path, "a.flac")
    take = upload(api, anon, data, "tone.flac", content_type="audio/flac", duration_s=2.0)
    assert (take["kind"], take["content_type"], take["bytes"]) == (
        "audio",
        "audio/flac",
        len(data),
    ), take
    r = anon.get(take["url"])
    assert r.status_code == 200 and r.headers["content-type"] == "audio/flac" and r.content == data
    f = facts_of(api, take["id"])
    assert abs(f["seconds"] - 2.0) < 0.05 and f["lufs"] > -40, f


@needs_ffmpeg
def test_an_apple_lossless_m4a_comes_out_as_flac_an_aac_one_unchanged(api, anon, tmp_path):
    """API 1.160: complete converts an ALAC m4a to FLAC (media-tools, lossless) before showing it; AAC stays m4a."""
    alac = sound(tmp_path, "alac.m4a", "-c:a", "alac")
    take = upload(api, anon, alac, "lossless.m4a", content_type="audio/mp4", duration_s=1.0)
    assert (take["content_type"], take["title"]) == ("audio/flac", "lossless"), take
    assert take["audio"]["duration_s"] == 2.0  # the FLAC's own length, not the declared one
    r = anon.get(take["url"])
    assert (
        r.status_code == 200
        and r.headers["content-type"] == "audio/flac"
        and r.content[:4] == b"fLaC"
    )
    assert take["bytes"] == len(r.content) and urlsplit(take["url"]).path.endswith(
        f"/{take['id']}.flac"
    )
    (tmp_path / "out.flac").write_bytes(r.content)
    pcm = lambda f: subprocess.run(["ffmpeg", "-v", "error", "-i", str(tmp_path / f), "-f", "s16le", "pipe:1"],
                                   capture_output=True, check=True).stdout  # fmt: skip
    assert pcm("out.flac") == pcm("alac.m4a")  # lossless
    assert (
        ok(api.post(f"{STUDIO}/uploads/{take['id']}/complete"))["content_type"] == "audio/flac"
    )  # again: the same

    aac = sound(tmp_path, "aac.m4a", "-c:a", "aac")
    take = upload(api, anon, aac, "lossy.m4a", content_type="audio/mp4", duration_s=2.0)
    assert (take["content_type"], take["bytes"]) == ("audio/mp4", len(aac)), take
    r = anon.get(take["url"])
    assert r.headers["content-type"] == "audio/mp4" and r.content == aac


@needs_ffmpeg
def test_a_broken_apple_lossless_m4a_is_refused(api, anon, tmp_path):
    """An ALAC m4a without its decoder config (ffmpeg cannot decode it): 422 "Couldn't convert Apple Lossless", then
    404."""
    alac = bytearray(sound(tmp_path, "alac.m4a", "-c:a", "alac"))
    at = alac.index(
        b"alac", alac.index(b"alac") + 4
    )  # the sample entry's config box, after the entry itself
    alac[at : at + 4] = b"xxxx"
    up = upload(
        api,
        anon,
        bytes(alac),
        "broken.m4a",
        complete=False,
        content_type="audio/mp4",
        duration_s=2.0,
    )
    assert (
        anon.put(
            up["upload_url"], content=bytes(alac), headers={"Content-Type": "audio/mp4"}
        ).status_code
        == 204
    )
    r = api.post(f"{STUDIO}/uploads/{up['take_id']}/complete")
    assert (r.status_code, r.json()["detail"]) == (422, "Couldn't convert Apple Lossless"), r.text
    assert api.post(f"{STUDIO}/uploads/{up['take_id']}/complete").status_code == 404
