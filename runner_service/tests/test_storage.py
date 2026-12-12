"""Settings › Storage (plan 78): the measure over a temp tree (a real model folder, a link to another "volume", a
dangling link, an unknown folder, LoRAs), the value on contract, and clear keeping the hashes and a LoRA in use."""

import os
import time
from pathlib import Path

import pytest

import config
from core import storage
from messaging import schemas

STORAGE = "https://helmstudio.local/contracts/registry.schema.json#/$defs/host/properties/storage"
MODELS = {"models": [
    {"id": "minimax-h3", "title": "MiniMax H3", "variants": [
        {"id": "int8", "title": "int8", "dir": "minimax-h3-int8"}, {"id": "bf16", "title": "bf16", "dir": "minimax-h3"}]},
    {"id": "ltx-2.5", "title": "LTX-2.5", "variants": [
        {"id": "distilled", "dir": "ltx-2.5"}, {"id": "dev", "dir": "ltx-2.5"}]},
    {"id": "gone", "title": "Gone", "variants": [{"id": "base", "dir": "gone-model"}]},
]}  # fmt: skip


def write(p: Path, n: int) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(os.urandom(n))


@pytest.fixture
def tree(tmp_path, monkeypatch):
    mac, t9 = tmp_path / "mac", tmp_path / "t9"
    models = mac / "models"
    write(models / "minimax-h3-int8" / "w.safetensors", 300_000)
    write(t9 / "ltx-2.5" / "w.safetensors", 200_000)
    (models / "ltx-2.5").symlink_to(t9 / "ltx-2.5")  # a model on another drive
    (models / "ltx-again").symlink_to(t9 / "ltx-2.5")  # the same target twice: counted once
    (models / "gone-model").symlink_to(tmp_path / "unplugged" / "gone-model")  # its drive unplugged
    write(models / "localllm" / "x.gguf", 100_000)  # no model owns it
    write(models / "loras" / "a.safetensors", 50_000)
    cache = mac / "cache"
    write(cache / "loras" / "old.safetensors", 40_000)
    write(cache / "loras" / "inuse.safetensors", 40_000)
    write(cache / "loras" / "shared.json", 10)
    write(cache / "model-hashes-native.json", 10)
    write(cache / "hf-xet" / "chunk", 20_000)
    write(cache / "storage-seen.json", 0)
    (cache / "storage-seen.json").write_text('{"%s": 123}' % (models / "gone-model"))
    week = time.time() - 7 * 86400
    for p in (cache / "loras" / "old.safetensors", cache / "hf-xet" / "chunk"):
        os.utime(p, (week, week))
    write(mac / "vm" / "disk.img", 60_000)
    monkeypatch.setattr(config, "MODELS", models)
    monkeypatch.setattr(config, "ROOTS", [])
    monkeypatch.setattr(config, "CACHE", cache)
    monkeypatch.setattr(config, "APP_VM", str(mac / "vm"))
    monkeypatch.setattr(config, "APP_HOME", "")
    monkeypatch.setattr(config, "APP_BUNDLE", "")
    names = {mac: "This Mac", t9: "ALI T9", tmp_path / "unplugged": "Old"}

    def volume(path):  # the tmp folders stand for volumes
        root = next(r for r in names if Path(path).is_relative_to(r))
        return names[root], str(root)

    monkeypatch.setattr(storage, "volume", volume)
    return tmp_path


def test_a_measure_counts_each_model_once_on_its_drive_and_validates(tree):
    parts = []
    v = storage.measure([MODELS, MODELS], parts.append)  # two envs publishing the same model
    assert [p["measuring"] for p in parts] == [True, True, False] and "models" not in parts[1]
    assert not schemas.errors(STORAGE, v | {"measured_at": "2026-12-13T10:00:00Z"})
    assert [d["name"] for d in v["disks"]] == ["This Mac", "ALI T9", "Old"]
    assert [d["connected"] for d in v["disks"]] == [True, True, False] and "total_bytes" not in v["disks"][2]
    m = v["models"]
    items = {x["path"].split("/")[-1]: x for x in m["items"]}
    assert set(items) == {"minimax-h3-int8", "ltx-2.5", "gone-model"}
    assert items["minimax-h3-int8"]["title"] == "MiniMax H3 · int8" and items["minimax-h3-int8"]["variant"] == "int8"
    assert items["ltx-2.5"]["title"] == "LTX-2.5" and "variant" not in items["ltx-2.5"]
    assert items["ltx-2.5"]["disk"] == "ALI T9" and not items["ltx-2.5"]["here"]
    assert items["gone-model"] == items["gone-model"] | {"connected": False, "bytes": 123, "disk": "Old"}
    assert items["ltx-2.5"]["bytes"] >= 200_000 and m["other"]["count"] == 1 and m["other"]["bytes"] >= 100_000
    assert m["bytes"] - sum(x["bytes"] for x in m["items"]) >= 50_000  # loras/ is helmstudio's, no item
    t9 = next(d for d in m["disks"] if d["disk"] == "ALI T9")
    assert t9["bytes"] == items["ltx-2.5"]["bytes"]  # ltx-again added nothing
    c = v["caches"]
    assert c["loras"] >= 80_000 and c["downloads"] >= 20_000 and c["bytes"] == c["loras"] + c["downloads"]
    assert v["app"]["vm"] >= 60_000 and v["app"]["bytes"] == v["app"]["vm"] and "home" not in v["app"]
    assert v["disks"][1]["app_bytes"] == t9["bytes"]


def test_clear_drops_old_copies_and_leftovers_never_hashes_or_a_lora_in_use(tree):
    cache = config.CACHE
    storage.clear()
    left = sorted(str(p.relative_to(cache)) for p in cache.rglob("*") if p.is_file())
    assert left == ["loras/inuse.safetensors", "loras/shared.json", "model-hashes-native.json", "storage-seen.json"]


def test_asks_while_measuring_fold_into_one_walk_and_a_clear_runs_after(monkeypatch):
    import asyncio
    import threading

    gate, calls = threading.Event(), []
    monkeypatch.setattr(storage, "clear", lambda: calls.append("clear"))

    def measure(values, part):
        calls.append("measure")
        part({"measuring": True, "disks": []})
        gate.wait(5)
        return {"measuring": False, "disks": []}

    monkeypatch.setattr(storage, "measure", measure)

    async def run():
        puts = []

        async def put():
            puts.append(1)

        async def values():
            return []

        m = storage.Meter(values, put)
        m.ask("measure")
        await asyncio.sleep(0.05)
        assert m.value == {"measuring": True, "disks": []}
        m.ask("measure")
        m.ask("clear")
        gate.set()
        await m.task
        assert calls == ["measure", "clear", "measure"]
        assert m.value["measuring"] is False and "measured_at" in m.value and puts

    asyncio.run(run())
