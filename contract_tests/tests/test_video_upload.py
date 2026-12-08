"""Video uploads (API 1.151, alpha.13 row 3): an MP4 and its poster to two signed links, complete checks both and
stores the file's own facts (its moov box, not the declared ones); the refusals."""

import struct
from urllib.parse import parse_qs, urlsplit

from helpers import STUDIO, ok, png_bytes


def box(typ: str, *parts: bytes) -> bytes:
    body = b"".join(parts)
    return struct.pack(">I", 8 + len(body)) + typ.encode() + body


def be(*vs: int) -> bytes:
    return struct.pack(f">{len(vs)}I", *vs)


def mp4(codec: str = "avc1") -> bytes:
    """An MP4's boxes, no real samples: a 64 x 48 video track (48 frames over 2 s) and a sound track; complete reads
    its facts from moov."""

    def track(handler: str, codec: str, frames: int) -> bytes:
        tkhd = be(
            0,
            0,
            0,
            1,
            0,
            2000,
            0,
            0,
            0,
            0,
            0x10000,
            0,
            0,
            0,
            0x10000,
            0,
            0,
            0,
            0x40000000,
            64 << 16,
            48 << 16,
        )
        stbl = box(
            "stbl", box("stsd", be(0, 1), box(codec, bytes(78))), box("stsz", be(0, 0, frames))
        )
        hdlr = box("hdlr", be(0, 0), handler.encode(), be(0, 0, 0), b"\x00")
        return box(
            "trak",
            box("tkhd", tkhd),
            box("mdia", box("mdhd", be(0, 0, 0, 12800, 25600, 0)), hdlr, box("minf", stbl)),
        )

    moov = box(
        "moov",
        box("mvhd", be(0, 0, 0, 1000, 2000), bytes(80)),
        track("vide", codec, 48),
        track("soun", "mp4a", 94),
    )
    return box("ftyp", b"isom", be(0x200), b"isomavc1") + moov + box("mdat", bytes(100))


MP4 = mp4()


def body(data: bytes, poster: bytes, **change) -> dict:
    b = {
        "filename": "street.mov",
        "content_type": "video/mp4",
        "bytes": len(data),
        "width": 64,
        "height": 48,
        "video": {
            "duration_s": 1.0,
            "fps": 24,
            "frames": 24,
            "has_audio": False,
            "poster": {
                "content_type": "image/png",
                "bytes": len(poster),
                "width": 64,
                "height": 48,
            },
        },
    }
    return {k: v for k, v in (b | change).items() if v is not None}


def put(anon, link: str, data: bytes, ct: str):
    u = urlsplit(link)
    params = {k: v[0] for k, v in parse_qs(u.query).items()}
    return anon.put(u.path, params=params, content=data, headers={"Content-Type": ct})


def test_a_video_upload_becomes_a_video_take(api, anon, user_a):
    poster = png_bytes(64, 48)
    up = ok(api.post(f"{STUDIO}/uploads", json=body(MP4, poster)), 201)
    tid, owner = up["take_id"], user_a["user"]["id"]
    assert urlsplit(up["upload_url"]).path == f"/files/u/{owner}/uploads/{tid}.mp4"
    assert urlsplit(up["poster_upload_url"]).path == f"/files/u/{owner}/uploads/{tid}.poster.png"
    assert put(anon, up["upload_url"], MP4, "video/mp4").status_code == 204
    r = api.post(f"{STUDIO}/uploads/{tid}/complete")
    assert r.status_code == 409 and r.json()["detail"] == "upload not received", (
        r.text
    )  # no poster yet
    assert put(anon, up["poster_upload_url"], poster, "image/png").status_code == 204
    take = ok(api.post(f"{STUDIO}/uploads/{tid}/complete"))
    assert (take["kind"], take["source"], take["title"], take["width"], take["height"]) == (
        "video",
        "upload",
        "street",
        64,
        48,
    ), take
    v = take["video"]
    assert (v["duration_s"], v["fps"], v["frames"], v["has_audio"]) == (2.0, 24, 48, True), v
    assert anon.get(v["poster_url"]).content == poster
    assert anon.get(take["url"]).content == MP4
    assert ok(api.post(f"{STUDIO}/uploads/{tid}/complete")) == take  # again: the same take


def test_a_video_that_is_not_an_mp4_is_discarded(api, anon):
    poster = png_bytes(64, 48)
    for data, detail in (
        (b"plain text, not an mp4 at all", "not an MP4 file"),
        (b"\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2" + b"\x00" * 64, "not an MP4 file"),
        (mp4("hvc1"), "not an H.264 MP4"),
    ):
        up = ok(api.post(f"{STUDIO}/uploads", json=body(data, poster)), 201)
        assert put(anon, up["upload_url"], data, "video/mp4").status_code == 204
        assert put(anon, up["poster_upload_url"], poster, "image/png").status_code == 204
        r = api.post(f"{STUDIO}/uploads/{up['take_id']}/complete")
        assert r.status_code == 422 and r.json()["detail"] == detail, r.text
        assert api.post(f"{STUDIO}/uploads/{up['take_id']}/complete").status_code == 404


def test_video_upload_refusals(api, anon):
    poster = png_bytes(64, 48)
    for change, text in (
        ({"video": None}, "a video needs width, height and video"),
        ({"width": None}, "a video needs width, height and video"),
        ({"bytes": 2147483649}, "file is larger than 2 GB"),
        (
            {"video": body(MP4, poster)["video"] | {"duration_s": 600.5}},
            "video is longer than 600 s",
        ),
        (
            {"content_type": "video/quicktime"},
            None,
        ),  # the browser converts first; studio takes MP4 only
        ({"duration_s": 2.0}, None),  # audio's field
    ):
        r = api.post(f"{STUDIO}/uploads", json=body(MP4, poster, **change))
        assert r.status_code == 422, f"{change}: {r.status_code} {r.text}"
        if text:
            assert r.json()["detail"] == text, r.text
    image = {"filename": "a.png", "content_type": "image/png", "bytes": 10, "width": 4, "height": 4}
    r = api.post(f"{STUDIO}/uploads", json=image)
    assert (
        r.status_code == 422
        and r.json()["detail"] == "width, height and video are for a video only"
    )
    # the video link takes video/mp4 only; the poster link its signed image type only
    up = ok(api.post(f"{STUDIO}/uploads", json=body(MP4, poster)), 201)
    assert put(anon, up["upload_url"], MP4, "image/png").status_code == 415
    assert put(anon, up["poster_upload_url"], poster, "video/mp4").status_code == 415
