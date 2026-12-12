"""Write an MLX pack component's bf16 safetensors file with its Linears stored int8 (docs/plan/72-ltx-int8-on-disk.md
§2), for core/loaders_mlx.py, which reads them as they are.

    uv run --project envs/mlx python tools/mlx_int8_export.py PACK COMPONENT SRC OUT

A 2-D `X.weight` whose module (after the pack's `rename`) matches the component's `quantize` globs becomes MLX's
QuantizedLinear layout: `X.weight` uint32 (8 bits packed), `X.scales` and `X.biases` (the source dtype), from the
loader's own call (cast and convert as the loader does, then `mx.quantize`, group 64, 8 bits), so a load holds the
same bytes it makes from the bf16 file today. Every other tensor is copied byte for byte, under its own name.
One tensor at a time (peak: the largest tensor and its quantized copy); written to OUT.part, renamed when whole.
__metadata__: the source's, plus helm_quant "mlx", bits "8", group_size "64", source and source_bytes."""

import argparse
import json
import struct
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import mlx.core as mx

from core import loaders_mlx as lm
from core import pack as packs

BITS = 8
DTYPE = {mx.bfloat16: "BF16", mx.float16: "F16", mx.float32: "F32"}
NBYTES = {"U32": 4, "BF16": 2, "F16": 2, "F32": 4}


def read_header(path: Path) -> tuple[int, dict]:
    with path.open("rb") as f:
        (n,) = struct.unpack("<Q", f.read(8))
        return n, json.loads(f.read(n))


def export(pack, component: str, src: Path, out: Path) -> tuple[int, int]:
    """Write OUT; (Linears quantized, bytes written)."""
    spec = pack.component(component)
    rename = getattr(pack.module, "rename", None) or (lambda c, k: k)
    convert = getattr(pack.module, "convert", None) or (lambda c, n, v: v)
    dtype = lm.DTYPES[spec.get("dtype", "bf16")]
    n, header = read_header(src)
    meta = header.pop("__metadata__", None) or {}
    order = sorted(header, key=lambda k: header[k]["data_offsets"][0])
    quant = {}  # source key → module name
    for k in order:
        t, name = header[k], rename(component, k)
        if not (name and name.endswith(".weight") and len(t["shape"]) == 2 and t["shape"][1] % lm.GROUP == 0):
            continue
        module = name.removesuffix(".weight")
        if packs.quantized(spec, "int8", module):
            for s in ("scales", "biases"):  # the loader renames the new keys as the weight's
                assert rename(component, f"{k.removesuffix('.weight')}.{s}") == f"{module}.{s}", k
            quant[k] = module
    arrays = mx.load(str(src))
    entries, offset = {}, 0
    for k in order:
        t = header[k]
        if k in quant:
            rows, cols = t["shape"]
            sdtype = DTYPE[dtype] if dtype is not None else t["dtype"]  # mx.quantize keeps the input's dtype
            base = k.removesuffix(".weight")
            for key, kind, shape in ((k, "U32", [rows, cols * BITS // 32]),
                                     (f"{base}.scales", sdtype, [rows, cols // lm.GROUP]),
                                     (f"{base}.biases", sdtype, [rows, cols // lm.GROUP])):  # fmt: skip
                nbytes = shape[0] * shape[1] * NBYTES[kind]
                entries[key] = {"dtype": kind, "shape": shape, "data_offsets": [offset, offset + nbytes]}
                offset += nbytes
        else:
            size = t["data_offsets"][1] - t["data_offsets"][0]
            entries[k] = {**t, "data_offsets": [offset, offset + size]}
            offset += size
    meta = {**meta, "helm_quant": "mlx", "bits": str(BITS), "group_size": str(lm.GROUP), "source": src.name,
            "source_bytes": str(src.stat().st_size)}  # fmt: skip
    text = json.dumps({"__metadata__": meta, **entries}, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 8)
    part = out.with_name(out.name + ".part")
    with part.open("wb") as f, src.open("rb") as s:
        f.write(struct.pack("<Q", len(text)) + text)
        for i, k in enumerate(order, 1):
            if k in quant:
                w = convert(component, quant[k] + ".weight", arrays[k])
                if dtype is not None and w.dtype != dtype:
                    w = w.astype(dtype)
                q, scales, biases = mx.quantize(w, group_size=lm.GROUP, bits=BITS)
                mx.eval(q, scales, biases)
                base = k.removesuffix(".weight")
                for key, a in ((k, q), (f"{base}.scales", scales), (f"{base}.biases", biases)):
                    e = entries[key]
                    assert list(a.shape) == e["shape"] and DTYPE.get(a.dtype, "U32") == e["dtype"], key
                    f.write(memoryview(a))
                del w, q, scales, biases
            else:
                start, end = header[k]["data_offsets"]
                s.seek(8 + n + start)
                f.write(s.read(end - start))
            if i % 200 == 0:
                print(f"{i}/{len(order)}", flush=True)
    assert part.stat().st_size == 8 + len(text) + offset
    part.rename(out)
    return len(quant), out.stat().st_size


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("pack", help="pack folder name (ltx)")
    ap.add_argument("component")
    ap.add_argument("src", type=Path)
    ap.add_argument("out", type=Path)
    a = ap.parse_args()
    if a.out.exists():
        sys.exit(f"{a.out} exists")
    pack, _ = packs.load(packs.PACKS / a.pack, "mlx")
    t0 = time.monotonic()
    count, size = export(pack, a.component, a.src, a.out)
    print(f"{count} Linears quantized, {size / 1e9:.2f} GB, {time.monotonic() - t0:.0f} s")


if __name__ == "__main__":
    main()
