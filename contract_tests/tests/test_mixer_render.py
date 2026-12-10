"""The Mixer's render (API 1.149, alpha.13 row 7, plan 64 phase 5; contracts/README.md "Mixer: render"): through Kong,
a new user's mix of two uploaded WAVs rendered by the runner's ffmpeg: a mix and a master (reference match and a
loudness target) as music takes in the Gallery, the stems as a ZIP, a send as stem takes on a new sequence; the
refusals; the mix at a time; and the same through helm mcp's render_mix, send_mix_to_timeline and mix_frame. Every
JSON answer is checked against openapi.yaml with CONTRACT_SCHEMAS=1. Skipped when no live env runs media jobs."""

import io
import zipfile

import pytest
from conftest import headers, make_client
from helpers import STUDIO, ok
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)
from test_music_sound import upload_audio
from test_timeline import wait_job

MIXES = f"{STUDIO}/mixer/mixes"


@pytest.fixture(scope="module")
def mixer(new_user):
    with make_client(headers(new_user("mix-render")["access_token"])) as c:
        yield c


def render(client, url: str, body: dict, status: int = 202) -> dict:
    r = client.post(f"{url}/render", json=body)
    if r.status_code == 409 and r.json()["detail"] == "no live host can export (ffmpeg)":
        pytest.skip("no live env runs media jobs (ffmpeg)")
    return ok(r, status)


def test_render_mix_master_stems_and_send(mixer, anon, api_b):
    song, rain = upload_audio(mixer, anon, 3.0, "music"), upload_audio(mixer, anon, 2.0, "sound")
    ref = upload_audio(mixer, anon, 4.0, "music")
    mix = ok(mixer.post(MIXES, json={"name": "Render mix", "takes": [song["id"], rain["id"]]}), 201)
    url = f"{MIXES}/{mix['id']}"
    ops = [
        {"op": "track", "id": "t1", "set": {"name": "Lead", "gain_db": -3, "pan": -20}},
        {"op": "eq", "track": "t1", "band": 3, "band_set": {"db": 3}},
        {"op": "delay", "track": "t2", "set": {"note": "1/8", "ping_pong": True}},
        {"op": "send", "from": "t2", "bus": "b1", "set": {"send_db": -12}},
        {
            "op": "automation",
            "track": "t2",
            "lane": "volume",
            "points": [{"t": 0, "v": -12}, {"t": 2, "v": 0}],
        },
        {"op": "section_add", "section": {"name": "Intro", "at": 0}},
        {
            "op": "master",
            "set": {"reference": {"take_id": ref["id"], "strength": 70, "match": True}},
        },
    ]
    ok(mixer.post(f"{url}/edits", json={"base_revision": 1, "ops": ops}))

    # refusals before any job
    assert ok(mixer.post(f"{url}/render", json={"revision": 1, "mode": "mix"}), 409)[
        "detail"
    ].startswith("mix changed since you opened it")
    ok(mixer.post(f"{url}/render", json={"revision": 2, "mode": "mix", "lufs": -14}), 422)
    # lufs null is a master's
    ok(mixer.post(f"{url}/render", json={"revision": 2, "mode": "mix", "lufs": None}), 422)
    ok(mixer.post(f"{url}/render", json={"revision": 2, "mode": "stems", "name": "x"}), 422)
    ok(api_b.post(f"{url}/render", json={"revision": 2, "mode": "mix"}), 404)

    # a master: a music take in the Gallery, the mix's sections on it, its parents the takes it read
    job = render(mixer, url, {"revision": 2, "mode": "master", "lufs": -16})
    assert (job["kind"], job["mode"], job["mix_id"], job["revision"]) == (
        "mix",
        "master",
        mix["id"],
        2,
    )
    done = wait_job(mixer, job["id"])
    assert done["status"] == "succeeded", done
    take = ok(mixer.get(f"{STUDIO}/takes/{done['take_id']}"))
    assert (take["kind"], take["source"], take["sound"], take["title"]) == (
        "audio",
        "mix",
        "music",
        "Render mix · Master",
    )
    assert take["audio"]["sample_rate"] == 48000 and take["audio"]["channels"] == 2
    assert take["audio"]["sections"][0]["label"] == "Intro" and len(take["parents"]) == 3
    wav = anon.get(take["url"])
    assert wav.status_code == 200 and wav.content[:4] == b"RIFF"

    # alpha.13 row 7: a master with lufs null (as mixed, the limiters kept); API 1.163 (alpha.15 row 8): its take
    # titled as the file saved
    done = wait_job(
        mixer,
        render(mixer, url, {"revision": 2, "mode": "master", "lufs": None, "name": "Render final"})[
            "id"
        ],
    )
    assert done["status"] == "succeeded", done
    assert ok(mixer.get(f"{STUDIO}/takes/{done['take_id']}"))["title"] == "Render final"

    # the mix as mixed
    done = wait_job(mixer, render(mixer, url, {"revision": 2, "mode": "mix"})["id"])
    assert (
        done["status"] == "succeeded"
        and ok(mixer.get(f"{STUDIO}/takes/{done['take_id']}"))["title"] == "Render mix · Mix"
    )

    # stems: a ZIP, no take
    done = wait_job(mixer, render(mixer, url, {"revision": 2, "mode": "stems"})["id"])
    assert done["status"] == "succeeded" and done["take_id"] is None, done
    z = anon.get(done["url"])
    with zipfile.ZipFile(io.BytesIO(z.content)) as f:
        assert f.namelist() == ["1 Lead.wav", "2 clip.wav"]

    # send: stem takes on a new sequence, one audio track each
    done = wait_job(
        mixer, render(mixer, url, {"revision": 2, "mode": "send", "name": "Render cut"})["id"]
    )
    assert done["status"] == "succeeded" and done["timeline_id"], done
    tl = ok(mixer.get(f"{STUDIO}/timelines/{done['timeline_id']}"))
    assert tl["name"] == "Render cut" and [t["kind"] for t in tl["tracks"]] == [
        "video",
        "audio",
        "audio",
    ]
    titles = sorted(t["title"] for t in tl["takes"].values())
    assert titles[0] == "Render cut · Lead"
    assert len(done["take_ids"]) == 2, done

    # API 1.154 takes (Send to Magic): the stem takes only, no sequence; then placed on a board by its own edit
    done = wait_job(mixer, render(mixer, url, {"revision": 2, "mode": "takes"})["id"])
    assert done["status"] == "succeeded" and done["mode"] == "takes" and not done["timeline_id"], (
        done
    )
    ids = done["take_ids"]
    assert len(ids) == 2, done
    board = ok(mixer.post(f"{STUDIO}/magic/boards", json={"name": "Render"}), 201)
    ops = [{"op": "lane_add", "lane": {"id": "l1", "name": "Lead", "role": "music"}}, {"op": "add", "mode": "overwrite",
        "block": {"lane": "l1", "at": 0, "length": 24, "kind": "music", "name": "Lead", "request": {"kind": "music"},
                  "takes": [ids[0]], "pinned": ids[0], "effects": []}}]  # fmt: skip
    edited = ok(mixer.post(f"{STUDIO}/magic/boards/{board['id']}/edits",
                           json={"base_revision": board["revision"], "ops": ops}))  # fmt: skip
    assert edited["board"]["doc"]["blocks"][0]["takes"] == [ids[0]], edited

    # the mix at a time
    frame = ok(mixer.get(f"{url}/frame", params={"at": 1}))
    lead = frame["tracks"][0]
    assert (
        frame["section"] == "Intro"
        and lead["clip"] == "c1"
        and lead["level_db"] == -3
        and lead["pan"] == -20
    )
    ok(mixer.get(f"{url}/frame", params={"at": -1}), 422)

    # nothing plays: refused
    ok(mixer.post(f"{url}/edits", json={"base_revision": 2, "ops": [
        {"op": "track", "id": "t1", "set": {"mute": True}},
        {"op": "track", "id": "t2", "set": {"mute": True}}]}))  # fmt: skip
    r = ok(mixer.post(f"{url}/render", json={"revision": 3, "mode": "mix"}), 422)
    assert r["detail"] == "Nothing plays: add a clip, or unmute a track."


def test_mcp_renders_and_sends_a_mix(mcp, tmp_path):  # noqa: F811
    tools = {t["name"] for t in mcp.rpc("tools/list", {})["tools"]}
    assert {"render_mix", "send_mix_to_timeline", "mix_frame"} <= tools
    song = tmp_path / "song.wav"
    import wave

    with wave.open(str(song), "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(b"\x01\x00" * 96000)
    take = structured(mcp.tool("upload", {"path": str(song), "sound": "music"}))
    mid = structured(mcp.tool("create_mix", {"name": "Tool render", "takes": [take["id"]]}))[
        "mix_id"
    ]
    frame = structured(mcp.tool("mix_frame", {"mix_id": mid, "at": 1}))
    assert frame["tracks"][0]["take_id"] == take["id"]
    out = tmp_path / "master.wav"
    got = mcp.tool("render_mix", {"mix_id": mid, "mode": "master", "out": str(out)})
    if got.get("isError") and "no live host" in got["content"][0]["text"]:
        pytest.skip("no live env runs media jobs (ffmpeg)")
    done = structured(got)
    assert done["saved"] == str(out) and out.read_bytes()[:4] == b"RIFF", done
    sent = structured(mcp.tool("send_mix_to_timeline", {"mix_id": mid}))
    assert sent["job"]["mode"] == "send"
