# revoice: gotchas (plan 47, phase 0 spike, 2026-11-29, M5 Pro 64 GB)

## One venv holds

htdemucs, DiariZen and Seed-VC v2 run in the runner's own venv (since 2026-11-30, alpha.9 row 30): the `revoice`
extra of runner_service/pyproject.toml on the torch extra's packages, Python 3.14: torch 2.15.0, torchaudio 2.11.1,
transformers 5.23, numpy 2.5, demucs 4.1.0, DiariZen 844f5555 with its pyannote.audio 3.1.1 fork. Revoice forced no
version change on the runner's packages and needs no code shim; scan and run give the same samples as the old
Python 3.11 child venv (Lost Lamb shot 1). The child still runs as its own process (`python -I`). Chatterbox
(phase 3) pins torch 2.6, transformers 5.2 and numpy < 2: not tried here yet.

- **Sync all four extras**: `uv sync --extra torch --extra revoice --extra seedvr2 --extra yue2` (`make -C runner_service test-torch`, the Mac app's
  runner venv). uv sync is exact: a sync with `--extra torch` alone removes Revoice's packages, and native.py then
  refuses with that command. (`uv run` is not exact; the Makefile's runner line passes them all anyway.)
- **audioop**: pydub (Seed-VC imports it) needs `audioop`, gone from the stdlib in 3.13: `audioop-lts` provides it.
- **A harmless warning on 3.14**: speechbrain calls `torch.jit.script`, which says it "is not supported in Python
  3.14+"; it runs (in `<work>/revoice.log`).
- **No Intel Macs**: demucs 4.1.0 wants numpy < 2 on darwin x86_64 (and torch 2.15 has no wheels there), so the
  runner's lock is limited to Apple Silicon, Linux and Windows (`[tool.uv] environments`).

`make revoice` fetches Seed-VC's source at commit 51383efd (git, the owner's fork janishar/seed-vc, upstream as
fallback, kept only at that commit; GitHub's tarballs are not byte-stable), into
`~/.cache/helmstudio-runner/revoice/src/seed-vc-<rev>` (the runner does it on the first Revoice too).
Seed-VC is GPL-3.0: it is never in the repo, never a dependency, never imported by the runner; only the child puts
it on `sys.path`. DiariZen's code is MIT (a git dependency on the owner's fork janishar/DiariZen, locked by commit; uv takes no
fallback URL); its weights are CC BY-NC 4.0.

## The fixes (all at run time in child/models.py; nothing fetched is edited)

- **torchaudio 2.9+ has no I/O** (`load`, `info`, `AudioMetaData`): pyannote 3.1 imports `AudioMetaData` at module
  level, so a stand-in type is set; DiariZen's `torchaudio.load` is replaced by one that hands back the waveform
  already in memory.
- **torch ≥ 2.6 loads `weights_only`**: the wespeaker checkpoint pickles pyannote's `Problem`, `Resolution`,
  `Specifications` and `TorchVersion`; those four are allow-listed, nothing else.
- **DiariZen's embedding loader** takes a pyannote model only when its path names "pyannote": the child links
  `<work>/pyannote_embedding.bin` to wespeaker's `pytorch_model.bin` (as the POC did).
- **DiariZen's batch of 32** windows peaked at about 28 GB on a 120 s take. Batch 2 holds about 3.6 GB at the same
  speed on MPS (CPU is 4× slower there, 48 s); the speakers are the same on CPU and MPS and every batch size. So
  diarize runs on the GPU, not on CPU as the plan said.
- **htdemucs `shifts=1`** picks a random offset: `random.seed(0)` first, so the same take always gives the same stems
  and speakers.
- **Seed-VC on transformers 5 and numpy 2**: runs as it is. huggingface_hub ≥ 1 no longer passes `proxies` /
  `resume_download`, which BigVGAN's `_from_pretrained` still requires: both are filled in. Its weights load from
  the local folders (`load_custom_model_from_hf` replaced), never the Hub (`HF_HUB_OFFLINE=1`).
- **Seed-VC returns the whole wave only with `stream_output=True`**, which mp3-encodes every chunk through pydub and
  ffmpeg: a stand-in encoder that returns no bytes.
- **The MPS crash** ("Output channels > 65536 not supported at the MPS device", in BigVGAN's resampler, on the POC's
  3.9 s segment): spans over 3 s are cut at their quietest 20 ms within 0.5 s before each 3 s mark, converted piece
  by piece and joined with 40 ms crossfades. The 3.9 s segment still failed on MPS for one piece: that piece reran on
  CPU (`1 piece ran on CPU` in the report), timing exact.
- **Silence**: DiariZen fails on a silent stem ("negative dimensions"): a dialogue stem with nothing above −60 dBFS
  is refused first, `No speech found in this take`.
- **Timing**: Seed-VC's raw output is a few ms off (−9.1 and −8.1 ms on Lost Lamb); each span is cut or padded to
  its exact sample count, loudness-matched to the original span, with 10 ms fades. Everything not converted keeps
  the original dialogue stem, so a sound not found as speech never drops out.

## The seams

The child names its models through three tables in child/models.py: `SEPARATORS` (htdemucs), `DIARIZERS` (DiariZen)
and `CONVERTERS` (Seed-VC v2), chosen by the job's `separator`, `diarizer` and `converter` (an unknown one is refused in
words). Another model is one entry there, its weights a component in model.yaml and its name an enum value.

## The child's CLI

`python -I child/revoice.py scan|run JOB.json` (native.py writes the job). Progress on stderr `separate|diarize|
convert|mix n/N`; a failure the user reads is one line `revoice: <words>`, exit 1; every library print goes to
`<work>/revoice.log`. Jobs: `audio` (48 kHz stereo WAV), `work` (kept per take and separator: the stems
`dialogue.wav`, `background.wav` are reused), `separator`, `max_speakers`, `models` (folders), `seedvc_src`, `out`;
run adds `spans` [{speaker, start, end, target (WAV path)}], `steps`, `background_db` and `report`.

## Measured (peak = phys_footprint of the child)

| Case | Step | Time | Peak |
|---|---|---|---|
| Lost Lamb shot 1 (5.2 s, 2 speakers) | scan (cold) | 9.5 s | 2.6 GB |
| | run after the scan | 13.2 s | 5.2 GB |
| | run with no stems (separates first) | 13.1 s | 5.3 GB |
| 120 s (the limit until alpha.10 row 49) | scan | 19.7 s | 4.1 GB |
| 600 s (the limit; Lost Lamb looped, 2 speakers, 346 spans) | scan | 159 s | 7.1 GB |
| | run, 8 of the spans | 49 s | 7.0 GB |
| POC's 3.9 s crash case | run, 1 of 2 pieces on CPU | 32.6 s | 6.9 GB |
| Hindi (`say -v Lekha`) + Hinglish (`say -v Rishi`), 11 s | scan | 4.8 s | 4.3 GB |
| | run | 16-24 s | 5.4 GB |

- Lost Lamb: speakers S1 0.013–1.752 s, S2 2.312–4.793 s (`tests/golden/revoice/lost-lamb-shot1.json`); video
  packets identical after `-c:v copy` (MD5 6d581e1e… both); background −57.2 dB, dialogue −22.0 dB. Pip's "Baa!"
  (1.8–2.3 s) is quiet in the dialogue stem and not reported as another sound on this take; it is kept anyway, as the
  original dialogue plays there.
- Hindi and Hinglish: 2 speakers found (0.013–4.133 s, 6.293–10.992 s); a lamb "Baa" put between them is reported
  as another sound (5.14–5.78 s); the run's spans fit exactly (raw −3.6 and −13.7 ms).
- `peak_gb`: scan 4.5, revoice 7 (the CPU retry's 6.9 GB).
