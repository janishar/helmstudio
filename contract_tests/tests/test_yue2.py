"""YuE2 (API 1.159, plan 69; contracts/README.md "YuE2 songs") in fake mode, where no yue2 workflow is registered:
a take without a score (every fake take) is `No score` on GET and POST …/score, and a YuE2 Mixer variant on a range
is `YuE2: whole song only`. The real paths (score render, covers, New take) are the studio Go tests and the goldens."""

from helpers import STUDIO, detail, new_session
from test_mixer_regen import stem_mix
from test_music_sound import upload_audio


def test_a_take_without_a_score_is_no_score(api, anon):
    new_session(api)
    take = upload_audio(api, anon, 4.0, "music")["id"]
    assert detail(api.get(f"{STUDIO}/takes/{take}/score"), 404) == "No score"
    assert (
        detail(api.post(f"{STUDIO}/takes/{take}/score", json={"abc": "X:1\nK:C\nC4|"}), 422)
        == "No score"
    )


def test_a_yue2_regenerate_on_a_range_is_whole_song_only(api, anon):
    mix, _, _ = stem_mix(api, anon)
    path = f"{STUDIO}/mixer/mixes/{mix['id']}/regenerate"
    for extra in ({"from": 2, "to": 6}, {"mode": "repaint"}):
        body = {"base_revision": 1, "clips": ["c2"], "mode": "new_take", "variant": "yue2"} | extra
        assert detail(api.post(path, json=body), 422) == "YuE2: whole song only"
