# usage: run.py <image> <out_prefix> <bf16|fp32> [max_tokens] [device]
import re, sys, time, contextlib, threading
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree
import torch
from PIL import Image, ImageOps

img, out, prec = sys.argv[1], sys.argv[2], sys.argv[3]
MAXT = int(sys.argv[4]) if len(sys.argv) > 4 else 30000
DEV = sys.argv[5] if len(sys.argv) > 5 else ("mps" if torch.backends.mps.is_available() else "cpu")
DT = torch.bfloat16 if prec == "bf16" else torch.float32

# --- device patch: upstream hardcodes .cuda() and autocast("cuda", bf16) ---
torch.Tensor.cuda = lambda self, *a, **k: self.to(DEV)
_autocast = torch.autocast
def autocast(device_type, dtype=None, enabled=True, **k):
    if prec == "fp32":
        return contextlib.nullcontext()
    return _autocast(DEV, dtype=dtype, enabled=enabled, **k)
torch.autocast = autocast
# --------------------------------------------------------------------------

from safetensors.torch import load_file
from transformers import AutoModel, AutoTokenizer
M = str(Path(__file__).parent / "model")  # built by: patch.py <weights dir> model

def flatten_alpha(im):
    if im.mode not in ("RGBA", "LA", "PA") and "transparency" not in im.info:
        return im.convert("RGB")
    rgba = im.convert("RGBA"); w = Image.new("RGB", rgba.size, (255, 255, 255))
    w.paste(rgba, mask=rgba.getchannel("A")); return w

t0 = time.time()
tok = AutoTokenizer.from_pretrained(M, trust_remote_code=True)
model = AutoModel.from_pretrained(M, trust_remote_code=True, use_safetensors=True, dtype=DT,
    attn_implementation="eager").eval().to(DEV)
if prec == "fp32":  # upstream casts image tensors to bf16; match the model dtype instead
    _to = torch.Tensor.to
t_load = time.time() - t0

steps = [0]; t_first = [None]
orig = model.generate
def generate(*a, **k):
    k.pop("temperature", None)
    import os; T = float(os.environ.get("TEMP", "0"))
    k.update(max_new_tokens=MAXT, no_repeat_ngram_size=0, repetition_penalty=1,
             **({"do_sample": True, "temperature": T} if T > 0 else {"do_sample": False}))
    if prec == "fp32":
        k["images"] = [(x.float(), y.float()) for x, y in k["images"]]
    from transformers import LogitsProcessor, LogitsProcessorList
    class Count(LogitsProcessor):
        def __call__(self, ids, scores):
            if steps[0] == 0: t_first[0] = time.time()
            steps[0] += 1; return scores
    k["logits_processor"] = LogitsProcessorList([Count()])
    return orig(*a, **k)
model.generate = generate

peak = [0]
def watch():
    while not done:
        peak[0] = max(peak[0], torch.mps.driver_allocated_memory() if DEV == "mps" else 0); time.sleep(0.2)
done = False; threading.Thread(target=watch, daemon=True).start()

with TemporaryDirectory() as d:
    p = Path(d) / "in.png"
    with Image.open(img) as im:
        ImageOps.pad(flatten_alpha(ImageOps.exif_transpose(im)), (2048, 2048),
                     method=Image.Resampling.BICUBIC, color=(127, 127, 127)).save(p)
    t1 = time.time()
    with torch.inference_mode():
        raw = model.infer(tok, prompt="<image> SVG:", image_file=str(p), output_path=d,
                          base_size=2048, image_size=2048, crop_mode=False, eval_mode=True)
    t_gen = time.time() - t1
done = True
Path(out + ".txt").write_text(raw)
m = re.search(r"<svg\b.*?</svg>", raw, re.DOTALL)
ok = False; paths = 0
if m:
    svg = m.group(); Path(out + ".svg").write_text(svg)
    root = ElementTree.fromstring(svg); ok = True
    paths = sum(1 for e in root.iter() if e.tag.split("}")[-1] in ("path", "rect", "circle", "ellipse", "polygon", "polyline", "line"))
n = steps[0]; dec = t1 + t_gen - (t_first[0] or t1)
import resource; rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e9
print(f"RESULT img={Path(img).name} prec={prec} dev={DEV} load_s={t_load:.1f} gen_s={t_gen:.1f} tokens={n} "
      f"tok_s={n/max(t_gen,1e-9):.1f} decode_tok_s={(n-1)/max(dec,1e-9):.1f} prefill_s={(t_first[0] or t1)-t1:.1f} mps_peak_gb={peak[0]/1e9:.2f} maxrss_gb={rss:.2f} svg_ok={ok} shapes={paths} bytes={len(raw)}")
