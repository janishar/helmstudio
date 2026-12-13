"""ACE Music V1 Flash on NVIDIA (plan 81 decision 5: declared, untested): upstream's PyTorch DiT and decoder with its
transformers LM backend (no vLLM), the variant flash-cuda. The torch env has no `ace-music` extra yet, so the stage
says so until an NVIDIA host adds it. The stages are common.py's."""

from packs.ace_music.common import offered, retake, score, song, transcribe

__all__ = ["offered", "retake", "score", "song", "transcribe"]
