"""ACE Music (API 1.170, plan 81; contracts/README.md "ACE Music songs") in fake mode, where no ace-music workflow is
registered: POST …/score takes a seed (-1 a new one), an upload has no score and is never offered a Retake. The real
paths (score render, Retake, covers) are the studio Go tests and the runner's goldens."""

from helpers import STUDIO, detail, new_session
from test_music_sound import upload_audio


def test_a_score_render_takes_a_seed_and_an_upload_no_retake(api, anon):
    new_session(api)
    take = upload_audio(api, anon, 4.0, "music")["id"]
    path = f"{STUDIO}/takes/{take}/score"
    assert detail(api.post(path, json={"abc": "X:1\nK:C\nC4|", "seed": -1}), 422) == "No score"
    assert detail(api.post(path, json={"abc": "X:1\nK:C\nC4|", "seed": -2}), 422) == "seed: -1 to 4294967295"
    uses = api.get(f"{STUDIO}/takes/{take}/uses").json()["uses"]
    assert all(u["workflow_id"] != "ace-music-retake" for u in uses)
