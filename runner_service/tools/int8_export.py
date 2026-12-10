"""Write a bf16 safetensors folder with its Linears stored int8 (docs/plan/71-int8-on-disk.md §2), for the torch
loader (core/loaders_torch.py reads `X.weight` I8 + `X.weight_scale` as they are) and h3's text encoder alike.

    uv run --extra torch python tools/int8_export.py SRC OUT --quantize GLOB [--quantize GLOB ...] [--device mps]

A 2-D `X.weight` whose module name `X` matches a glob becomes `X.weight` I8 [out, in] and `X.weight_scale` F32 [out]
(a bf16 value: exact for both loaders), quantized on the device by the loader's own `int8_quantize`, so the loader
holds the same bytes it makes from the bf16 file today. Every other tensor is copied byte for byte. Shards keep their
names and split; each is written to a .part file and renamed when whole. The index is rewritten; every other file
(configs, tokenizer) is copied. __metadata__: helm_int8 "1", quantizer "torch-bf16scale". The globs are the pack's
`quantize` ones: MiniMax H3 Image transformer "*blocks.*", the shared text encoder "*.language_model.layers.*" (all
64 layers, so h3, which reads 50, finds each)."""

import argparse
import fnmatch
import json
import shutil
import struct
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import torch
from safetensors import safe_open

from core.loaders_torch import int8_quantize

META = {"format": "pt", "helm_int8": "1", "quantizer": "torch-bf16scale"}


def read_header(path: Path) -> tuple[int, dict]:
    with path.open("rb") as f:
        (n,) = struct.unpack("<Q", f.read(8))
        return n, json.loads(f.read(n))


def export_shard(src: Path, out: Path, globs: list[str], device: str) -> tuple[dict, int, int]:
    """Write one shard; (key → shard name for the index, data bytes, Linears quantized)."""
    n, header = read_header(src)
    header.pop("__metadata__", None)
    order = sorted(header, key=lambda k: header[k]["data_offsets"][0])
    quant = {k for k in order if k.endswith(".weight") and len(header[k]["shape"]) == 2
             and any(fnmatch.fnmatchcase(k.removesuffix(".weight"), g) for g in globs)}  # fmt: skip
    entries, offset = {}, 0
    for k in order:
        t = header[k]
        if k in quant:
            rows, cols = t["shape"]
            entries[k] = {"dtype": "I8", "shape": [rows, cols], "data_offsets": [offset, offset + rows * cols]}
            offset += rows * cols
            entries[k + "_scale"] = {"dtype": "F32", "shape": [rows], "data_offsets": [offset, offset + rows * 4]}
            offset += rows * 4
        else:
            size = t["data_offsets"][1] - t["data_offsets"][0]
            entries[k] = {**t, "data_offsets": [offset, offset + size]}
            offset += size
    text = json.dumps({"__metadata__": META, **entries}, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 8)
    part = out.with_name(out.name + ".part")
    kw = {"backend": "pread"} if device == "mps" else {}  # as the loader reads it (core.loaders_torch.tensors)
    with part.open("wb") as f, src.open("rb") as s, safe_open(str(src), "pt", device=device, **kw) as st:
        f.write(struct.pack("<Q", len(text)) + text)
        for k in order:
            if k in quant:
                q, scale = int8_quantize(st.get_tensor(k))
                f.write(q.cpu().numpy().tobytes())
                f.write(scale.float().cpu().numpy().tobytes())
            else:
                start, end = header[k]["data_offsets"]
                s.seek(8 + n + start)
                f.write(s.read(end - start))
    part.rename(out)
    return {k: out.name for k in entries}, offset, len(quant)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--quantize", action="append", required=True, help="module-name glob (the pack's quantize)")
    ap.add_argument("--device", default="mps" if torch.backends.mps.is_available() else "cpu")
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    t0, weight_map, total, count = time.monotonic(), {}, 0, 0
    shards = sorted(a.src.glob("*.safetensors"))
    for i, src in enumerate(shards, 1):
        m, size, q = export_shard(src, a.out / src.name, a.quantize, a.device)
        weight_map |= m
        total, count = total + size, count + q
        print(f"{i}/{len(shards)} {src.name}: {q} quantized", flush=True)
    for f in a.src.iterdir():
        if f.name.endswith(".safetensors.index.json"):  # model.… or diffusion_pytorch_model.…: rewritten
            index = {"metadata": {"total_size": total}, "weight_map": dict(sorted(weight_map.items()))}
            (a.out / f.name).write_text(json.dumps(index, indent=2) + "\n")
        elif f.is_file() and f.suffix != ".safetensors":
            shutil.copyfile(f, a.out / f.name)  # follows links: the copy is the file's bytes
    print(f"{count} Linears quantized, {total / 1e9:.1f} GB in {len(shards)} shards, "
          f"{time.monotonic() - t0:.0f} s")  # fmt: skip


if __name__ == "__main__":
    main()
