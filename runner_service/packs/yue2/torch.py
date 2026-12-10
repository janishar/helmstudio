"""YuE2-3B stages on torch: upstream's own inference package (`yue2`, the runner's `yue2` extra) split as its
YuE2Pipeline runs a request (pipeline.py: plan, generate_semantic, synthesize, decode), with the components loaded by
the pack and kept by the runner's residency manager:

- compose: the ABC plan (Plan Full or Melody; up to 5,500 tokens), then the semantic tokens (25 a second, up to 18,500:
  12:20, or a lower Length: compose.seconds, plan 75), both with yue2.sampling.generate_tokens on the 3B model; a
  cancel point and a progress step every token. The
  budgets are model.yaml `sampling` (owner, 2026-12-09: the maximum limits as tested); lyrics that leave them no room
  in the 24,576-token context are refused before the weights load ("Lyrics too long for YuE2", plan_budget). A cap
  hit still makes a song (logged "cut at cap"; plan 69 decision 8). A wired `score` (a cover's transcription, an
  edited score: phases 4 and 5) is sung as it is, as upstream's `abc=` request.
- synth: yue2.nar.synthesize, the same checkpoint's flow-matching expert, 32 midpoint steps from the seed's noise; a
  cancel point every half step, a progress step every step.
- score (workflow yue2-score, plan 69 phase 5): an edited score checked with upstream's ABC checker, failing at once
  with a short reason ("Bar 12: 5 beats"), then wired into compose.
- transcribe (workflow yue2-cover, plan 69 phase 4): a source song's melody (and chords on Plan Full) as a score, by
  SheetSage2 in its own env (envs/sheetsage) as a child process that exits before compose loads; wired into compose.
- decode: YuE2-Vae (float32) in 1,024-frame tiles with 16-frame halos, as the pipeline at its default 24 GB budget;
  48 kHz stereo, PCM 16-bit. A song with a score carries it (`score`: the take's side file, API 1.162).

Instrumental (upstream's skills/yue2-music/instrumental, scripts/instrumental.py `run`): plan with the style and
section tags only, move the score's Vocal notes to Ins (vendor/instrumentalize.py, MIT), then sing that score with the
style made explicit ("Instrumental, …, no vocals…") and the score's section tags as the lyrics.

Seeded as upstream: each token phase reseeds its own generator with the seed, and synth draws its noise on the CPU, so
a seed repeats on the same machine (tests/test_yue2_golden.py)."""

import json
import logging
import os
import re
import tempfile
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

import torch

from core import child, media
from core.graph import RunError
from core.loaders_torch import free

log = logging.getLogger("yue2")

RATE = 48000
VAE_TILE = 1024  # YuE2Pipeline's vae_core_frames above a 12 GB budget
PLAN_TAGS = "[Intro]\n\n[Verse]\n\n[Chorus]\n\n[Outro]\n"  # instrumental.py's planner-only lyrics
QUIET = ("no vocals", "no singing", "no choir", "no spoken words")  # instrumental.py prepare()


@dataclass
class Song:
    """compose's output: what synth sings, and the score the song was planned from."""

    prefix: list  # the token prefix (instruction, style, lyrics, the ABC)
    tokens: list  # the semantic codec ids
    seed: int
    abc: str | None  # None: Plan off
    plan: str  # full | melody | off


@dataclass
class Latent:
    latents: torch.Tensor  # [frames, 64] float32 on the CPU
    abc: str | None
    plan: str


# --- components


def load_component(component: str, model, ctx):
    """The pack's own loader (core.loaders_torch calls it): upstream's from_pretrained (the model in bf16, the VAE's
    decoder in float32, as YuE2Pipeline), then moved to the device."""
    ctx.check()
    folder = model.folder(component)
    if component == "model":
        from yue2.modeling_yue2 import YuE2ForCausalLM

        module = YuE2ForCausalLM.from_pretrained(folder, local_files_only=True, dtype=torch.bfloat16,
                                                 low_cpu_mem_usage=True)  # fmt: skip
    else:
        from yue2.modeling_vae import YuE2VAE

        module = YuE2VAE.from_pretrained(folder, decoder_only=True, device="cpu", local_files_only=True)
    module = module.to(ctx.device)
    free()
    return module.eval().requires_grad_(False)


@lru_cache(maxsize=1)
def tokenizer(folder):
    from yue2.tokenization_yue2 import YuE2TextTokenizer

    return YuE2TextTokenizer(folder / "qwen.tiktoken")


# --- the score


def instrumental(abc: str, style: str) -> tuple[str, str, str, str]:
    """(score, plan, style, lyrics) for an instrumental from a planned score: its Vocal notes moved to Ins (chords kept),
    the plan the moved score needs, the style made explicit and the score's section tags as the lyrics
    (instrumental.py prepare)."""
    from packs.yue2.vendor.abc_tools import parse_abc
    from packs.yue2.vendor.instrumentalize import convert_score

    score, _ = convert_score(abc)
    plan = "full" if parse_abc(score).voices["Vocal"].chords else "melody"
    style = style.strip().rstrip(".,")
    if not re.match(r"^instrumental\b", style, re.IGNORECASE):
        style = "Instrumental, " + style
    style += "".join(f", {q}" for q in QUIET if q not in style.lower())
    labels = [line[2:] for line in score.splitlines() if line.startswith("% ")]
    lyrics = "\n\n".join(f"[{x.title()}]" for x in labels) + ("\n" if labels else "")
    return score, plan, style + ".", lyrics


def wired_plan(abc: str, plan: str) -> str:
    """The plan a wired score is sung with: Melody stays Melody; Full needs chords to be Full (a melody-only
    transcription or score sings as Melody)."""
    from packs.yue2.vendor.abc_tools import parse_abc

    try:
        return "full" if plan == "full" and parse_abc(abc).voices["Vocal"].chords else "melody"
    except ValueError, KeyError:  # compose's own checks say why
        return plan


def song_tokens(abc: str | None, lyrics: str, cap: int) -> int:
    """About how many semantic tokens the song takes (progress only): the score's length at its tempo, else the
    lyrics' (~0.2 s a character, plan 69), 25 a second, within 200 (upstream's minimum) and the budget `cap`."""
    seconds = len(lyrics) * 0.2
    if abc:
        from packs.yue2.vendor.abc_tools import parse_abc

        try:
            score = parse_abc(abc)
            seconds = float(score.voices["Vocal"].time * 60 / score.bpm)
        except ValueError, KeyError, TypeError, ZeroDivisionError:  # a score the checker cannot read still sings
            log.info("song_tokens: the score does not parse; the lyrics' estimate")
    return int(min(max(seconds * 25, 200), cap))


def generation_config(model):
    """Upstream's GenerationConfig with the pack's token budgets (model.yaml `sampling`)."""
    from yue2.protocol import GenerationConfig

    return GenerationConfig.from_dict(model.pack.spec["sampling"])


def with_length(config, seconds: float):
    """The config with the song cap lowered to a Length (compose.seconds, 25 tokens a second, plan 75); Auto (0) and a
    Length past the pack's cap keep the pack's cap."""
    if not seconds or seconds <= 0:
        return config
    cap = min(round(seconds * 25), config.semantic.max_tokens)
    return replace(config, semantic=replace(config.semantic, max_tokens=cap))


TOO_LONG = "Lyrics too long for YuE2"


def plan_budget(request, tok, config) -> int:
    """The plan's token budget: the pack's abc max_tokens, or less where the prefix (instruction, style, lyrics) leaves
    less beside the song's whole semantic budget in the 24,576-token context (upstream refuses a prefix + budget over
    it). Refused ("Lyrics too long for YuE2") when that room is under what the request needs: a wired score its own
    tokens, a plan about one token a lyrics character (long runs: 3,546 for 3,622, 4,521 for 4,290), Plan off none."""
    from yue2.protocol import CONTEXT, token_prefixes

    room = CONTEXT - len(token_prefixes(request, tok, [])) - config.semantic.max_tokens
    if request.cot == "off":
        need = 0
    elif request.abc is not None:
        need = len(tok.encode(request.abc))
    else:
        need = min(len(request.lyrics), config.abc.max_tokens)
    if room < need:
        raise RunError(TOO_LONG)
    return min(config.abc.max_tokens, room)


# --- stages

PACK = Path(__file__).resolve().parent
SHEETSAGE = PACK.parents[1] / "envs/sheetsage/.venv/bin/python"  # make sheetsage (uv sync --project envs/sheetsage)
COVER_MAX_S = 360  # SheetSage2's 6:00 (studio refuses a longer Source first: 422 "Source over 6:00")
TRANSCRIBE_PHASES = {"load": ("loading SheetSage2", "load"), "transcribe": ("transcribing", "transcribe")}


def offered(workflow: dict) -> bool:
    """Registration gate (core.registry): yue2-cover only where envs/sheetsage is set up, so the Mac app's bundle,
    which has none (plan 69 decision 11), never offers it to studio, Create, the Assistant or helm mcp."""
    return SHEETSAGE.is_file() or all(n["kind"] != "yue2/transcribe" for n in workflow["nodes"].values())


def transcribe(ctx, params: dict, inputs: dict) -> dict:
    """yue2-cover's first stage: the Source's melody as a score (SheetSage2, its MERT-v2 encoder: the add-on "Covers"),
    in a child process on envs/sheetsage's Python that exits before compose loads (upstream: one after the other).
    Plan Melody transcribes without chords (upstream's --melody-only), Full with them."""
    src, model = params["source"], inputs["model"]
    folder = model.folder("covers")
    mert = folder / "MERT-v2-FullSong"
    if not (folder / "model.safetensors").is_file() or not (mert / "model.safetensors").is_file():
        raise RunError(f"{ctx.node}: Covers not downloaded: Models")
    if not SHEETSAGE.is_file():
        raise RunError(f"{ctx.node}: Covers are not set up: make -C runner_service sheetsage")
    with tempfile.TemporaryDirectory(prefix="sheetsage-") as tmp:
        tmp = Path(tmp)
        (tmp / "source").write_bytes(src["data"])
        try:  # the runner's ffmpeg decodes it; SheetSage2 reads a WAV
            media.ffmpeg(["-protocol_whitelist", "file", "-i", str(tmp / "source"), "-map", "0:a:0", "-t",
                          str(COVER_MAX_S), "-ar", "44100", "-ac", "2", "-c:a", "pcm_s16le", str(tmp / "in.wav")])  # fmt: skip
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take's sound cannot be read ({e})") from None
        job = {"sheetsage": str(folder), "mert": str(mert), "audio": str(tmp / "in.wav"), "out": str(tmp),
               "melody_only": params["plan"] != "full", "threads": 4}  # fmt: skip
        (tmp / "job.json").write_text(json.dumps(job))
        path = os.pathsep.join(x for x in (str(Path(media.FFMPEG).parent) if media.FFMPEG else "",
                                           os.environ.get("PATH", "")) if x)  # fmt: skip
        child.run(ctx, [str(SHEETSAGE), "-I", str(PACK / "child/transcribe.py"), str(tmp / "job.json")], cwd=tmp,
                  name="sheetsage", phases=TRANSCRIBE_PHASES, idle_s=900, env={"PATH": path})  # fmt: skip
        abc = (tmp / "score.abc").read_text(encoding="utf-8")
    log.info("%s: %d characters of score (%s)", ctx.node, len(abc), params["plan"])
    return {"score": abc}


# abc_tools' failures as the Score editor shows them (plan 69 phase 5): "Bar 12: 5 beats"
SHORT = (
    (r"duration (\S+) quarter notes != meter duration \S+", lambda m: f"{_beats(m[1])} beats"),
    (r"note/rest exceeds meter duration", lambda m: "over the bar"),
    (r"event after the measure end", lambda m: "over the bar"),
    (r"unsupported token at '(.{0,12})", lambda m: f"can't read {m[1].strip()}"),
    (r"unsupported duration (\d+)", lambda m: f"length {m[1]} (tie shorter notes)"),
    (r"unsupported chord '([^']*)'", lambda m: f"chord {m[1]}"),
)


def _beats(text: str) -> str:
    from fractions import Fraction

    n = Fraction(text)
    return str(n.numerator) if n.denominator == 1 else f"{float(n):g}"


def reason(error: str) -> str:
    """A short reason for an ABC check failure: "Bar 12: 5 beats", else the checker's own words, cut."""
    bar = re.search(r"\bbar (\d+): (.*)", error)
    where, what = (f"Bar {bar[1]}: ", bar[2]) if bar else ("", error)
    for pattern, short in SHORT:
        if m := re.search(pattern, what):
            return where + short(m)
    what = what.split(";")[0].strip()
    text = where + (what[:1].upper() + what[1:] if not where else what)
    return text if len(text) <= 80 else text[:79] + "…"


def score(ctx, params: dict, inputs: dict) -> dict:
    """yue2-score's first stage: the edited ABC checked with upstream's checker (vendor/abc_tools.py) before any
    weight loads; a failure is the run's error, short ("Bar 12: 5 beats")."""
    from packs.yue2.vendor.abc_tools import parse_abc

    abc = params["abc"]
    if not abc.strip():
        raise RunError("Score empty")
    try:
        parse_abc(abc)
    except ValueError as e:
        raise RunError(reason(str(e))) from None
    return {"score": abc}


def _tokens(ctx, lm, prefix, sampling, seed, phase, of, **kw) -> list[int]:
    """generate_tokens with a cancel point and a progress step (of about `of`) every token; a cap hit is logged."""
    from yue2.sampling import generate_tokens

    label, n = ("planning" if phase == "abc" else "singing"), [0]

    def on_token(*_) -> None:
        n[0] += 1
        ctx.progress(n[0], max(of, n[0]), label)

    ids, _, cut = generate_tokens(lm, prefix, sampling, seed, phase, cancelled=lambda: ctx.check() or False,
                                  on_token=on_token, **kw)  # fmt: skip
    if cut:
        log.warning("%s: cut at cap (%s, %d tokens)", ctx.node, phase, len(ids))
    return ids


@torch.no_grad()
def compose(ctx, params: dict, inputs: dict) -> dict:
    from yue2.protocol import CODEC_OFFSET, SongRequest, negative_prefix, token_prefixes

    model, seed, score = inputs["model"], inputs["seed"], inputs.get("score")
    style, plan, cfg = inputs["prompt"].strip(), params["plan"], params["guidance"] or None
    if not style:
        raise RunError(f"{ctx.node}: describe the song (language, genre, instruments, voice, tempo)")
    tok = tokenizer(model.folder("model"))
    config = with_length(generation_config(model), params.get("seconds") or 0)  # plan 75: the run's song cap
    abc_cap = config.abc.max_tokens
    if score is not None and plan != "off":
        plan = wired_plan(score, plan)
    try:
        # a wired score with no words to sing (a cover with its Lyrics empty) is sung as an instrumental
        if params["instrumental"] or (score is not None and not params["lyrics"].strip()):
            if plan == "off":
                raise RunError(f"{ctx.node}: Instrumental needs a plan")
            if score is None:  # YuE2 writes the score first, from the style and section tags only
                tags = SongRequest(style, PLAN_TAGS, plan, seed)
                n = plan_budget(tags, tok, config)
                ids = _tokens(ctx, ctx.component(model, "model"), token_prefixes(tags, tok),
                              replace(config.abc, max_tokens=n), seed, "abc", n)  # fmt: skip
                score = tok.decode(ids)
            score, plan, style, lyrics = instrumental(score, style)
        else:
            lyrics = params["lyrics"]
        request = SongRequest(style, lyrics, plan, seed, abc=score, cfg_scale=cfg)
    except ValueError as e:  # a score that does not convert, or one with Plan off
        raise RunError(f"{ctx.node}: {e}") from e
    if request.abc is not None and len(tok.encode(request.abc)) > abc_cap:
        raise RunError(f"{ctx.node}: the score is over {abc_cap:,} tokens")
    budget = plan_budget(request, tok, config)  # sung lyrics: before the weights load
    lm = ctx.component(model, "model")
    if request.cot == "off":
        ids, abc = [], None
    elif request.abc is not None:
        ids, abc = tok.encode(request.abc), request.abc
    else:
        ids = _tokens(ctx, lm, token_prefixes(request, tok), replace(config.abc, max_tokens=budget), seed, "abc",
                      budget)  # fmt: skip
        abc = tok.decode(ids)
    prefix = token_prefixes(request, tok, ids)
    negative = negative_prefix(request, tok, ids) if request.guidance != 1 else None
    cap = config.semantic.max_tokens
    codes = _tokens(ctx, lm, prefix, config.semantic, seed, "semantic", song_tokens(abc, request.lyrics, cap),
                    negative=negative, cfg_scale=request.guidance, legacy_off=request.cot == "off")  # fmt: skip
    return {"song": Song(prefix, [t - CODEC_OFFSET for t in codes], seed, abc, request.cot)}


@torch.no_grad()
def synth(ctx, params: dict, inputs: dict) -> dict:
    from yue2.nar import synthesize

    song = inputs["song"]
    lm = ctx.component(inputs["model"], "model")
    latents = synthesize(lm, song.prefix, song.tokens, song.seed, cancelled=lambda: ctx.check() or False,
                         on_progress=lambda done, of: ctx.progress(done, of, "synthesizing"))  # fmt: skip
    out = Latent(latents.float().cpu(), song.abc, song.plan)
    free()  # the solver's buffers back before decode (YuE2Pipeline.decode empties the cache first too)
    return {"latent": out}


@torch.no_grad()
def decode(ctx, params: dict, inputs: dict) -> dict:
    latent = inputs["latent"]
    vae = ctx.component(inputs["model"], "vae")

    def report(done: int, of: int) -> None:
        ctx.check()
        ctx.progress(done, of, "decoding")

    z = latent.latents.T.unsqueeze(0)  # [1, 64, frames], as YuE2Pipeline.decode
    with torch.inference_mode():
        audio = vae.decode_tiled(z, core_frames=VAE_TILE, halo_frames=16, output_device="cpu", on_progress=report)
    if not torch.isfinite(audio).all():
        raise RunError(f"{ctx.node}: the VAE made non-finite audio")
    samples = audio[0].float().clamp(-1, 1).T.contiguous().numpy()  # [n, 2]
    out = {"wav": media.pcm16(samples), "sample_rate": RATE, "duration_s": len(samples) / RATE, "channels": 2}
    if latent.abc:  # API 1.162: the take keeps its score (core.nodes.output stores it beside the WAV)
        out["score"] = {"abc": latent.abc, "plan": latent.plan}
    return {"audio": out}
