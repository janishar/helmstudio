"""Unlimited-SVG in its own process (plan 65; run by ../native.py through core.child, `python -I to_svg.py job.json`).

The job: {run_dir: the model folder (vendor/*.py beside links to the weights), image: a PNG of the take, out: the
model's text, report: its JSON, temperature, max_tokens, time_s}. As the model card says: alpha flattened onto white,
`ImageOps.pad` to a 2048 × 2048 grey square, prompt `<image> SVG:`, base_size = image_size = 2048, crop_mode False,
eval_mode True, greedy at temperature 0 (else sampled), repetition_penalty 1 and no_repeat_ngram_size 0 (upstream's
35 overridden, as the card does). bf16 on the run's device: upstream's `.cuda()` and `torch.autocast("cuda")` are
patched to it here, no source edit. stderr lines `load i/1`, `draw n/max`, `check 1/1` are the progress; a line
`unlimited_svg: …` is a failure's reason."""

import json
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import torch
from PIL import Image, ImageOps

SIDE = 2048  # the model card's base_size and image_size
EVERY = 16  # a progress line every this many tokens


def log(line: str) -> None:
    print(line, file=sys.stderr, flush=True)


def device() -> str:
    return "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"


def patch_device(dev: str) -> None:
    """Upstream hardcodes `.cuda()` and `torch.autocast("cuda", bf16)`: both go to `dev` instead."""
    torch.Tensor.cuda = lambda self, *a, **k: self.to(dev)
    autocast = torch.autocast
    torch.autocast = lambda device_type, dtype=None, enabled=True, **k: autocast(dev, dtype=dtype, enabled=enabled, **k)


def flatten(img: Image.Image) -> Image.Image:
    """Transparent parts become white (the card's pre-processing)."""
    if img.mode not in ("RGBA", "LA", "PA") and "transparency" not in img.info:
        return img.convert("RGB")
    rgba = img.convert("RGBA")
    out = Image.new("RGB", rgba.size, (255, 255, 255))
    out.paste(rgba, mask=rgba.getchannel("A"))
    return out


def peak_gb(dev: str) -> float:
    if dev == "mps":
        return torch.mps.driver_allocated_memory() / 1e9
    return torch.cuda.max_memory_allocated() / 1e9 if dev == "cuda" else 0.0


def main(job: dict) -> None:
    from transformers import (
        AutoModel,
        AutoTokenizer,
        LogitsProcessor,
        LogitsProcessorList,
        StoppingCriteria,
        StoppingCriteriaList,
    )

    dev, t0 = device(), time.monotonic()
    patch_device(dev)
    log("load 0/1")
    tok = AutoTokenizer.from_pretrained(job["run_dir"], trust_remote_code=True)
    model = AutoModel.from_pretrained(job["run_dir"], trust_remote_code=True, use_safetensors=True,
                                      dtype=torch.bfloat16, attn_implementation="eager").eval().to(dev)  # fmt: skip
    log("load 1/1")
    loaded, cap, temp = time.monotonic(), job["max_tokens"], job["temperature"]
    state = {"tokens": 0, "peak": peak_gb(dev), "timed_out": False}

    class Count(LogitsProcessor):  # one call per new token
        def __call__(self, ids, scores):
            state["tokens"] += 1
            if state["tokens"] % EVERY == 0:
                state["peak"] = max(state["peak"], peak_gb(dev))
                log(f"draw {state['tokens']}/{cap}")
            return scores

    class Clock(StoppingCriteria):  # the stage's own time limit (a stuck loop never holds the GPU past it)
        def __call__(self, ids, scores, **kw):
            state["timed_out"] = time.monotonic() - loaded > job["time_s"]
            return state["timed_out"]

    generate = model.generate

    def generate_as_the_card(*a, **k):
        k.pop("temperature", None)
        sample = {"do_sample": True, "temperature": temp} if temp > 0 else {"do_sample": False}
        k.update(max_new_tokens=cap, no_repeat_ngram_size=0, repetition_penalty=1.0, **sample,
                 logits_processor=LogitsProcessorList([Count()]), stopping_criteria=StoppingCriteriaList([Clock()]))  # fmt: skip
        return generate(*a, **k)

    model.generate = generate_as_the_card
    with TemporaryDirectory() as tmp, Image.open(job["image"]) as img:
        square = Path(tmp) / "in.png"
        ImageOps.pad(flatten(ImageOps.exif_transpose(img)), (SIDE, SIDE), method=Image.Resampling.BICUBIC,
                     color=(127, 127, 127)).save(square)  # fmt: skip
        with torch.inference_mode():
            text = model.infer(tok, prompt="<image> SVG:", image_file=str(square), output_path=tmp, base_size=SIDE,
                               image_size=SIDE, crop_mode=False, eval_mode=True)  # fmt: skip
    log("check 1/1")
    Path(job["out"]).write_text(text)
    done = time.monotonic()
    report = {"tokens": state["tokens"], "max_tokens": cap, "temperature": temp, "device": dev, "dtype": "bf16",
              "stopped": "time" if state["timed_out"] else "cap" if state["tokens"] >= cap else None,
              "seconds": {"load": round(loaded - t0, 1), "draw": round(done - loaded, 1)},
              "total_s": round(done - t0, 1), "peak_gb": round(max(state["peak"], peak_gb(dev)), 2)}  # fmt: skip
    Path(job["report"]).write_text(json.dumps(report))


if __name__ == "__main__":
    try:
        main(json.loads(Path(sys.argv[1]).read_text()))
    except Exception as e:  # its reason for the runner (core.child reads `unlimited_svg: …`)
        log(f"unlimited_svg: {type(e).__name__}: {e}")
        raise
