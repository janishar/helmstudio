"""The revoice child's models, each loaded once per process: htdemucs (separate), DiariZen (diarize), Seed-VC v2
(convert). The runtime fixes for torch 2.15 / torchaudio 2.11 / transformers 5 live here (../GOTCHAS.md); nothing
fetched is edited on disk. Seed-VC (GPL-3.0) is imported only here, from the job's seedvc_src."""

import functools
import io
import os
import random
import sys
import types
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
import torchaudio

# torchaudio 2.9+ dropped its I/O (load, info, AudioMetaData): pyannote 3.1 imports the type at module level. The
# child feeds waveforms in memory, so a stand-in type is all it needs.
torchaudio.AudioMetaData = getattr(torchaudio, "AudioMetaData", type("AudioMetaData", (), {}))


def device() -> torch.device:
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


# --- separate ------------------------------------------------------------------------------------------------------
@functools.cache
def _demucs(repo: str):
    from demucs.pretrained import get_model

    return get_model("htdemucs", repo=Path(repo)).eval()


def separate(mix: np.ndarray, sr: int, folders: dict) -> tuple[np.ndarray, np.ndarray]:
    """htdemucs: mix (n, 2) → (dialogue, background), each (n, 2) at sr: vocals vs drums+bass+other."""
    from demucs.apply import apply_model

    m = _demucs(folders["htdemucs"])
    x = librosa.resample(mix.T, orig_sr=sr, target_sr=m.samplerate)  # the model runs at 44.1 kHz
    random.seed(0)  # shifts=1 picks a random offset: the same stems (and speakers) on every scan
    with torch.no_grad():
        y = apply_model(m, torch.from_numpy(np.ascontiguousarray(x))[None], device=device(), shifts=1, split=True)
    y = librosa.resample(y[0].cpu().numpy(), orig_sr=m.samplerate, target_sr=sr)[..., : len(mix)]
    y = np.pad(y, ((0, 0), (0, 0), (0, len(mix) - y.shape[-1])))
    st = dict(zip(m.sources, y))
    return st["vocals"].T, sum(v for k, v in st.items() if k != "vocals").T


# --- diarize -------------------------------------------------------------------------------------------------------
DIARIZE_BATCH = 2


@functools.cache
def _diarizen(hub: str, embedding: str):
    from diarizen.pipelines import inference
    from pyannote.audio.core.task import Problem, Resolution, Specifications

    # torch ≥ 2.6 loads weights_only: the wespeaker checkpoint (a pyannote one) pickles these four, nothing else
    torch.serialization.add_safe_globals([Problem, Resolution, Specifications, torch.torch_version.TorchVersion])
    p = inference.DiariZenPipeline(diarizen_hub=Path(hub).resolve(), embedding_model=embedding)
    # its config's batch of 32 windows (16 s each) peaks at about 28 GB on a 120 s take; 2 holds 3.6 GB at the same
    # speed on MPS (CPU is 4x slower there: 48 s). Same speakers on cpu/mps and every batch size (GOTCHAS.md).
    p._segmentation.batch_size = p.embedding_batch_size = DIARIZE_BATCH
    p.to(device())
    return inference, p


def diarize(mono16: np.ndarray, folders: dict, work: Path, max_speakers: int = 0):
    """DiariZen: 16 kHz mono → (turns [(start, end, label)], overlaps [(start, end)]). On the GPU, batch 2."""
    hub, wespeaker = folders["diarizen"], folders["wespeaker"]
    # pyannote's loader takes the embedding as a pyannote model only when its path names "pyannote"
    emb = work / "pyannote_embedding.bin"
    if not emb.exists():
        emb.symlink_to(Path(wespeaker).resolve() / "pytorch_model.bin")
    inference, p = _diarizen(hub, str(emb))
    wave = torch.from_numpy(np.ascontiguousarray(mono16, np.float32))[None]
    inference.torchaudio = types.SimpleNamespace(load=lambda _: (wave, 16000))  # in memory, not torchaudio.load
    keep = p.max_speakers
    if max_speakers:
        p.max_speakers = max_speakers
    try:
        res = p("in-memory")
    finally:
        p.max_speakers = keep
    turns = [(t.start, t.end, str(s)) for t, _, s in res.itertracks(yield_label=True)]
    return turns, [(s.start, s.end) for s in res.get_overlap()]


# --- convert -------------------------------------------------------------------------------------------------------
class SeedVC:
    """Seed-VC v2, timbre only (no AR: the length is kept), its weights from local dirs."""

    def __init__(self, job: dict) -> None:
        src, models = job["seedvc_src"], job["models"]
        os.environ["HF_HUB_OFFLINE"] = os.environ["TRANSFORMERS_OFFLINE"] = "1"
        sys.path.insert(0, src)
        import modules.bigvgan.bigvgan as bg
        import modules.v2.vc_wrapper as vw
        import yaml
        from hydra.utils import instantiate
        from omegaconf import DictConfig

        # huggingface_hub ≥ 1 no longer passes proxies / resume_download, which BigVGAN still requires (unused for
        # a local dir)
        f = bg.BigVGAN._from_pretrained.__func__
        bg.BigVGAN._from_pretrained = classmethod(
            lambda cls, **kw: f(cls, **({"proxies": None, "resume_download": False} | kw))
        )

        local = {
            "v2/cfm_small.pth": Path(models["seedvc"]) / "v2/cfm_small.pth",
            "v2/ar_base.pth": Path(models["seedvc"]) / "v2/ar_base.pth",
            "bsq32/bsq32_light.pth": Path(models["astral"]) / "bsq32/bsq32_light.pth",
            "bsq2048/bsq2048_light.pth": Path(models["astral"]) / "bsq2048/bsq2048_light.pth",
            "campplus_cn_common.bin": Path(models["campplus"]) / "campplus_cn_common.bin",
        }
        vw.load_custom_model_from_hf = lambda repo_id, model_filename="pytorch_model.bin", config_filename=None: str(
            local[model_filename]
        )
        # the whole wave comes only with stream_output=True, which mp3-encodes every chunk through pydub + ffmpeg:
        # a stand-in encoder that returns no bytes
        vw.AudioSegment = lambda *a, **k: types.SimpleNamespace(export=lambda **k: io.BytesIO())
        txt = (Path(src) / "configs/v2/vc_wrapper.yaml").read_text()
        for repo, key in (("openai/whisper-small", "whisper_tokenizer"), ("facebook/hubert-large-ll60k", "hubert"),
                          ("nvidia/bigvgan_v2_22khz_80band_256x", "bigvgan")):  # fmt: skip
            txt = txt.replace(f'"{repo}"', f'"{models[key]}"')
        self.vc = instantiate(DictConfig(yaml.safe_load(txt)))
        self.vc.load_checkpoints()
        self.dev = device()
        self.vc.to(self.dev).eval()
        self.sr = self.vc.sr

    def convert(self, src_wav: str, ref_wav: str, steps: int, dev: torch.device | None = None) -> np.ndarray:
        """One piece (a wav path) → the converted wave at self.sr. dev=cpu for the MPS retry (the model moves)."""
        dev = dev or self.dev
        if dev != self.dev:
            self.vc.to(dev)
        try:
            audio = None
            for _, audio in self.vc.convert_voice_with_streaming(
                source_audio_path=src_wav, target_audio_path=ref_wav, diffusion_steps=steps, length_adjust=1.0,
                intelligebility_cfg_rate=0.7, similarity_cfg_rate=0.7, convert_style=False, device=dev,
                dtype=torch.float16 if dev.type != "cpu" else torch.float32, stream_output=True,
            ):  # fmt: skip
                pass
            return np.asarray(audio[1], np.float32)  # (sr, wave) on the last chunk
        finally:
            if dev != self.dev:
                self.vc.to(self.dev)

    def match(self, a16: np.ndarray, b16: np.ndarray) -> float:
        """How alike two voices are: the cosine of their CAM++ speaker embeddings (Seed-VC's own style encoder), on
        16 kHz mono waves."""
        st = [self.vc.compute_style(torch.from_numpy(np.ascontiguousarray(x, np.float32))[None].to(self.dev))
              for x in (a16, b16)]  # fmt: skip
        return float(torch.nn.functional.cosine_similarity(st[0].float(), st[1].float()).item())


def write(path, y, sr) -> None:
    sf.write(path, y, sr, subtype="FLOAT")


# --- the seams --------------------------------------------------------------------------------------------------------
# One entry per model a job can name; adding a model is one function or class here and one enum value in model.yaml.
# A separator: (mix (n, 2), sr, folders) → (dialogue, background). A diarizer: (16 kHz mono, folders, work,
# max_speakers) → (turns, overlaps). A converter: Class(job) with .sr, .dev, .convert(src_wav, ref_wav, steps, dev=None)
# → wave at .sr, and .match(a16, b16) → the voices' cosine.
SEPARATORS = {"htdemucs": separate}
DIARIZERS = {"diarizen": diarize}
CONVERTERS = {"seedvc": SeedVC}
