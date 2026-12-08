"""Image to SVG (API 1.153, plan 65; contracts/README.md "Image to SVG"): an uploaded image offered To SVG (the fake
echo-to-svg), run through its offer: the take is an image with format svg, its file the PNG poster at the source's
size, its .svg sanitised and served as image/svg+xml with the strict CSP; the format filter; B sees none of it;
helm mcp through run_workflow (phase 6). A code shot with it as input: test_code_writer. Fake mode, no GPU."""

import io

from helpers import STUDIO, all_takes, new_session, ok, png_bytes, start_run, upload, wait_run
from PIL import Image
from test_mcp import helm, mcp, structured  # noqa: F401  (helm and mcp are fixtures)

SVG_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox"


def test_an_image_redrawn_as_svg(api, api_b, anon):
    sid = new_session(api)["id"]
    src = upload(api, anon, png_bytes(96, 64), "logo.png")
    offers = {o["workflow_id"]: o for o in ok(api.get(f"{STUDIO}/takes/{src['id']}/uses"))["uses"]}
    offer = offers["echo-to-svg"]
    assert (
        offer["action"] == "To SVG"
        and offer["param"] == "to_svg.source"
        and offer["media"] == "image"
    )

    run = start_run(api, sid, offer["inputs"] | {"to_svg.delay_ms": 0}, "echo-to-svg")
    done = wait_run(api, run["id"])
    assert done["status"] == "succeeded", done.get("error")
    take = ok(api.get(f"{STUDIO}/takes/{done['outputs'][0]['take_id']}"))
    assert take["kind"] == "image" and take["format"] == "svg" and take["parents"] == [src["id"]]
    assert (take["width"], take["height"], take["content_type"]) == (96, 64, "image/png")

    poster = anon.get(take["url"])
    assert poster.status_code == 200 and Image.open(io.BytesIO(poster.content)).size == (96, 64)
    drawing = anon.get(take["svg"]["url"])
    assert drawing.status_code == 200 and len(drawing.content) == take["svg"]["bytes"]
    assert drawing.headers["content-type"] == "image/svg+xml"
    assert drawing.headers["content-security-policy"] == SVG_CSP
    assert drawing.headers["x-content-type-options"] == "nosniff"
    text = drawing.text
    assert text.startswith('<svg xmlns="http://www.w3.org/2000/svg"') and ">96x64<" in text

    svgs = [t["id"] for t in all_takes(api, format="svg")]
    assert take["id"] in svgs and src["id"] not in svgs
    pngs = [t["id"] for t in all_takes(api, format="png")]
    assert src["id"] in pngs and take["id"] not in pngs
    assert api.get(f"{STUDIO}/takes", params={"format": "gif"}).status_code == 422
    assert api_b.get(f"{STUDIO}/takes/{take['id']}").status_code == 404
    assert take["id"] not in [t["id"] for t in all_takes(api_b, format="svg")]


def test_helm_mcp_redraws_a_take_as_svg(mcp, tmp_path):  # noqa: F811
    """Plan 65 phase 6: no tool of its own: run_workflow with the take in use, wait_run, then get_take's format svg
    and its .svg (the Assistant's run_workflow is the same tool)."""
    pic = tmp_path / "mark.png"
    pic.write_bytes(png_bytes(64, 48))
    src = structured(mcp.tool("upload", {"path": str(pic)}))
    run = structured(mcp.tool("run_workflow", {"workflow_id": "echo-to-svg", "use": {"take_id": src["id"]},
                                               "inputs": {"to_svg.delay_ms": 0}}))  # fmt: skip
    done = structured(mcp.tool("wait_run", {"run_id": run["id"], "timeout_s": 120}))
    assert done["run"]["status"] == "succeeded", done
    take = structured(mcp.tool("get_take", {"take_id": done["run"]["outputs"][0]["take_id"]}))[
        "take"
    ]
    assert take["format"] == "svg" and take["svg"]["bytes"] > 0 and take["parents"] == [src["id"]]
    assert (take["width"], take["height"]) == (64, 48)
