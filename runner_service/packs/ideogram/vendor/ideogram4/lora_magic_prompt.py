"""The local magic prompt's prompt building and answer parsing, as the LoRA was trained.

Changed by helmstudio (packs/ideogram/vendor/VENDORED.md, patches/magic_prompt.diff): a subset of upstream's
lora_magic_prompt.py with the three helpers it imports from magic_prompt.py inlined (extract_instruction_caption,
_strip_code_fences, strip_aspect_ratio_and_bboxes). Left out: the model classes (Qwen3VlLoraMagicPrompt, the server
one), HookedLora and the hub download (../torch.py loads the adapter through the runner's loader and hooks it
itself), and so the imports of peft, accelerate, requests and huggingface_hub. Nothing here sends data anywhere.

Prompts are built the way the LoRA was trained:

- text-to-image is two calls: the prompt is expanded into a brief, then the
  brief into the caption. Each call has its own system prompt and the user turn
  ``Aspect ratio: {ar}\\nPrompt: {text}``.
- image-to-image shows the reference images first, then a text part listing each reference's
  aspect ratio in lowest terms (clamped to 1:6..6:1), then the edit request.
"""

from __future__ import annotations

import io
import json
import math
import os
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from PIL import Image

from ideogram4.caption_verifier import CaptionVerifier

LORA_MAGIC_PROMPT = "qwen3-vl-lora"
SYSTEM_PROMPTS_FILENAME = "system_prompts.json"

TEXT_TO_IMAGE_BRIEF = "text_to_image_brief"
TEXT_TO_IMAGE_CAPTION = "text_to_image_caption"
IMAGE_TO_IMAGE = "image_to_image"
SYSTEM_PROMPT_KEYS = (TEXT_TO_IMAGE_BRIEF, TEXT_TO_IMAGE_CAPTION, IMAGE_TO_IMAGE)

# The online model is served with this cap; long captions run past 2k tokens.
DEFAULT_MAX_NEW_TOKENS = 4096

# Training shrank larger references to this longest side, re-encoded as JPEG at this quality.
REFERENCE_MAX_SIDE_PX = 1024
REFERENCE_JPEG_QUALITY = 90
MAX_ASPECT_QUOTIENT = 6


def load_system_prompts(lora_dir: str) -> dict[str, str]:
  """The three system prompts the adapter was trained with, verbatim."""
  with open(os.path.join(lora_dir, SYSTEM_PROMPTS_FILENAME), encoding="utf-8") as f:
    stored = json.load(f)
  missing = [key for key in SYSTEM_PROMPT_KEYS if key not in stored]
  if missing:
    raise ValueError(f"{SYSTEM_PROMPTS_FILENAME} is missing {missing}")
  return {key: stored[key]["text"] for key in SYSTEM_PROMPT_KEYS}


def extract_instruction_caption(response: str) -> str:
  """Turn an image-to-image magic-prompt response into the pipeline's prompt.

  The LLM answers ``{"target_canvas": {...}, "instruction_caption": {...}}``.
  Only the instruction caption is a prompt for the model, so ``target_canvas``
  (the output aspect ratio the LLM suggests) is dropped: the output size is
  whatever ``height`` and ``width`` the pipeline is called with. Keys are put
  in the order ``CaptionVerifier`` expects and anything outside the schema is
  removed. Returns ``{"instruction_caption": {...}}`` as minified JSON.
  """
  data = json.loads(response)
  caption = data.get("instruction_caption") if isinstance(data, dict) else None
  if not isinstance(caption, dict):
    raise RuntimeError(  # noqa: TRY004
      f"magic prompt returned no instruction_caption object: {response[:500]}"
    )
  verifier = CaptionVerifier()
  ordered: dict[str, Any] = {}
  for key in verifier.instruction_caption_key_order:
    if key not in caption:
      continue  # left missing for the verifier to flag
    value = caption[key]
    if isinstance(value, list):
      value = [
        {k: entry[k] for k in verifier.instruction_entry_key_order if k in entry}
        if isinstance(entry, dict)
        else entry
        for entry in value
      ]
    ordered[key] = value
  return json.dumps(
    {"instruction_caption": ordered}, ensure_ascii=False, separators=(",", ":")
  )


def _strip_code_fences(text: str) -> str:
  """Drop a surrounding ```` ```json ... ``` ```` fence if a model adds one."""
  text = text.strip()
  if not text.startswith("```"):
    return text
  lines = text.splitlines()
  if lines and lines[0].startswith("```"):
    lines = lines[1:]
  if lines and lines[-1].strip() == "```":
    lines = lines[:-1]
  return "\n".join(lines).strip()


def strip_aspect_ratio_and_bboxes(caption: str, *, strip_bboxes: bool = True) -> str:
  data = json.loads(caption)
  data.pop("aspect_ratio", None)
  if strip_bboxes:
    elements = data.get("compositional_deconstruction", {}).get("elements", [])
    for element in elements:
      if isinstance(element, dict):
        element.pop("bbox", None)
  return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def order_element_keys(caption: str) -> str:
  """Put each element's keys in the order the caption verifier expects.

  The LLM sometimes writes an element's keys in another order (``desc`` before ``text``),
  which the pipeline would reject. Keys outside the schema are kept, after the known ones.
  """
  data = json.loads(caption)
  composition = data.get("compositional_deconstruction")
  elements = composition.get("elements") if isinstance(composition, dict) else None
  if isinstance(elements, list):
    verifier = CaptionVerifier()
    known = [*verifier.element_key_order_text, *verifier.element_key_order_obj]
    composition["elements"] = [
      {k: element[k] for k in [*known, *element] if k in element}
      if isinstance(element, dict)
      else element
      for element in elements
    ]
  return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def lowest_terms_aspect(width: int, height: int) -> str:
  """``width:height`` reduced by their gcd and clamped to 1:6..6:1, as in training."""
  if width <= 0 or height <= 0:
    raise ValueError(f"image size must be positive, got {width}x{height}")
  if width > MAX_ASPECT_QUOTIENT * height:
    return f"{MAX_ASPECT_QUOTIENT}:1"
  if height > MAX_ASPECT_QUOTIENT * width:
    return f"1:{MAX_ASPECT_QUOTIENT}"
  divisor = math.gcd(width, height)
  return f"{width // divisor}:{height // divisor}"


def text_to_image_user_turn(aspect_ratio: str, text: str) -> str:
  return f"Aspect ratio: {aspect_ratio}\nPrompt: {text}"


def image_to_image_user_text(
  prompt: str, reference_sizes: Sequence[tuple[int, int]]
) -> str:
  """The text part after the reference images; ratios come from the original sizes."""
  lines = [
    f"  image {i}: {lowest_terms_aspect(width, height)}"
    for i, (width, height) in enumerate(reference_sizes, start=1)
  ]
  return (
    "REFERENCE IMAGE ASPECT RATIOS:\n"
    + "\n".join(lines)
    + "\n\nUSER PROMPT:\n"
    + prompt
  )


def shrink_reference(image: Image.Image) -> Image.Image:
  """Downscale a reference the way training did; smaller images pass through unchanged."""
  if max(image.size) <= REFERENCE_MAX_SIDE_PX:
    return image
  image = image.copy()
  image.thumbnail((REFERENCE_MAX_SIDE_PX, REFERENCE_MAX_SIDE_PX))
  buffer = io.BytesIO()
  image.convert("RGB").save(buffer, format="JPEG", quality=REFERENCE_JPEG_QUALITY)
  buffer.seek(0)
  return Image.open(buffer)


def parse_brief(response: str) -> str:
  """The ``prompt`` string of a brief ``{"aspect_ratio": ..., "prompt": ...}``."""
  try:
    data = json.loads(_strip_code_fences(response))
  except json.JSONDecodeError:
    data = None
  brief = data.get("prompt") if isinstance(data, dict) else None
  if not isinstance(brief, str) or not brief.strip():
    raise RuntimeError(f"{LORA_MAGIC_PROMPT} returned no brief: {response[:500]}")
  return brief


def parse_text_to_image_caption(response: str) -> str:
  """The caption the pipeline reads: no aspect ratio, no bboxes, keys in verifier order."""
  response = _strip_code_fences(response)
  try:
    is_json_object = isinstance(json.loads(response), dict)
  except json.JSONDecodeError:
    is_json_object = False
  if not is_json_object:
    raise RuntimeError(
      f"{LORA_MAGIC_PROMPT} did not return a JSON caption: {response[:500]}"
    )
  return order_element_keys(strip_aspect_ratio_and_bboxes(response))


@dataclass(frozen=True)
class Expansion:
  """One expansion: the caption for the pipeline, and the brief it was written from."""

  caption: str
  brief: str | None


def expand_as_trained(
  generate: Callable[[str, list[dict[str, Any]]], str],
  system_prompts: dict[str, str],
  image_part: Callable[[Image.Image], dict[str, Any]],
  prompt: str,
  aspect_ratio: str,
  reference_images: Sequence[Image.Image] | None,
) -> Expansion:
  """Run the calls the LoRA was trained on, through ``generate(system_prompt, user_content)``.

  ``image_part`` turns a reference (already shrunk as in training) into the content part the
  generator takes.
  """
  if reference_images:
    sizes = [image.size for image in reference_images]
    content = [image_part(shrink_reference(image)) for image in reference_images]
    content.append({"type": "text", "text": image_to_image_user_text(prompt, sizes)})
    response = generate(system_prompts[IMAGE_TO_IMAGE], content)
    return Expansion(
      caption=extract_instruction_caption(_strip_code_fences(response)), brief=None
    )

  brief = parse_brief(
    generate(
      system_prompts[TEXT_TO_IMAGE_BRIEF],
      [{"type": "text", "text": text_to_image_user_turn(aspect_ratio, prompt)}],
    )
  )
  response = generate(
    system_prompts[TEXT_TO_IMAGE_CAPTION],
    [{"type": "text", "text": text_to_image_user_turn(aspect_ratio, brief)}],
  )
  return Expansion(caption=parse_text_to_image_caption(response), brief=brief)
