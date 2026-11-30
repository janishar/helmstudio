# LTX-2.5 prompt guide (Lightricks, official)

Source: https://ltx.io/blog/ltx-2-5-prompt-guide (Rachel Luxemburg, August 10, 2026), as text.

## Key Takeaways

- LTX-2.5 prompts work best as one flowing, present-tense paragraph covering shot, scene, action, characters, camera movement and audio, with dialogue in quotation marks and emotion shown through physical cues.
- LTX-2.5 multi-shot prompts should use 2–4 shots, name every cut (hard cut, match cut, dissolve), re-establish framing and identity after each cut, and state whether audio continues across it.
- IC-LoRA workflows condition on a reference video: Union Control follows depth, canny or pose, Layout to Render turns a 3D layout plus an art-directed first frame into a finished shot, and Dub-It (validated on LTX-2.3) replaces dialogue. They run in ComfyUI and the ltx-pipelines Python package.

The best LTX-2.5 prompts read like a shot description for a cinematographer: one flowing, present-tense paragraph that covers the shot, the scene and lighting, the action, the characters, the camera movement and the audio. LTX-2.5 can also generate multi-shot scenes from a single prompt, as long as you name each cut and re-establish the new framing. For IC-LoRA workflows such as Dub-It, Union Control and Layout to Render, the prompt describes the result you want, while a reference video supplies the structure.

This guide covers what to include in an LTX-2.5 prompt, how to structure single-shot and multi-shot prompts, when to use the prompt enhancer, and how to prompt IC-LoRA workflows.

## What should an LTX-2.5 prompt include?

An LTX-2.5 prompt should include six elements: the shot, the scene, the action, the characters, the camera movement and the audio.

### 1. Establish the shot

Use cinematography terms that match your intended genre. Include shot scale or category-specific characteristics to refine the visual style.

### 2. Set the scene

Describe lighting conditions, color palette, surface textures and atmosphere to establish mood and tone.

### 3. Describe the action

Write the core action as a natural sequence, flowing clearly from beginning to end. Give each sentence a verb that does something, such as *walks*, *turns*, *exhales* or *reaches*, rather than only describing how things look. Appearance alone gives the model little to animate.

### 4. Define the character(s)

Include age, hairstyle, clothing and distinguishing features. Express emotion through **physical cues**, not abstract labels.

### 5. Identify camera movement(s)

Specify how and when the camera moves. Describing how subjects appear *after* the movement helps the model complete the motion accurately.

### 6. Describe the audio

LTX-2.5 generates synchronized video and audio in one model, so describe ambient sound, music, speech or singing clearly.

- Place spoken dialogue in **quotation marks**
- Specify language and accent if needed

## How should you structure an LTX-2.5 prompt?

Structure an LTX-2.5 prompt to match what you're describing: a single continuous take works best as a short flowing paragraph, while dialogue-heavy scenes can use a longer, screenplay-style format. LTX-2.5 responds best to cinematic, single-subject scenes with clear camera language, consistent lighting and well-described audio.

A few principles apply to any prompt:

- **Keep the scene focused.** A few clear characters and actions read better than a crowded frame.
- **Keep lighting consistent.** Use one coherent light logic per shot; mixed light sources confuse the result.
- **Start simple and layer.** Begin with the core shot, then add detail as you iterate.
- **Rewrite prompts from other models.** A prompt written for another video model usually carries over in content, but tag syntax and shot-list formatting tend to underperform. Rewrite it into a flowing paragraph or run it through the prompt enhancer.

### Simple / single-shot prompts

For a single continuous take, a short flowing description works best:

- Write your prompt as a **single flowing paragraph**
- Use **present tense** verbs for action and movement
- Match the level of detail to the shot scale (close-ups need more detail than wide shots)
- Describe camera movement relative to the subject
- Aim for roughly **4–8 descriptive sentences**
- Iterate freely; LTX-2.5 is designed for fast experimentation

### Longer / screenplay-style prompts

When a scene involves dialogue, multiple beats or precise timing, you can write it in a screenplay style, with scene headers, character cues and quoted dialogue, as the sample prompts in the LTX documentation do. Keep the same fundamentals: present tense, physical emotion cues (not labels like “sad”) and dialogue in quotation marks.

## How long should an LTX-2.5 prompt be?

An LTX-2.5 prompt should be as long as the scene's complexity requires. A simple single shot is often 4–8 sentences; a longer screenplay-style scene can run longer, provided every sentence adds concrete visual or audio detail.

Pace the action in the prompt itself. LTX-2.5's optional duration predictor sizes the clip to the action you describe and times it as written; it won't add a pause you didn't prompt for. Write the beats you want (“she pauses”, “a beat of silence”) into the prompt, or set an explicit duration.

## How do multi-shot prompts work in LTX-2.5?

LTX-2.5 can generate **multi-shot scenes**: several distinct shots joined by explicit cuts inside one prompt, with consistent character, lighting and voice. The guidance above describes a **single continuous shot** (one camera take).

Write the full multi-shot scene as **one chronological paragraph** (or a short sequence of sentences). Do **not** use a shot list, numbered beats or screenplay sluglines unless you also describe the cut in prose.

### How multi-shot differs from single-shot

| Aspect | Single-shot | Multi-shot |
| --- | --- | --- |
| Camera | One continuous take | New framing after each cut |
| Transitions | Camera moves only (pan, push-in, etc.) | Name the edit: hard cut, match cut, dissolve, etc. |
| Continuity | Same space / subjects throughout | Re-identify subjects when they reappear; say what carries across the cut |
| Audio | One continuous soundscape | At every cut, say whether music / dialogue / ambience continues or changes |

### What to include at every cut

- **Name the transition** in natural language, e.g. “A hard cut transitions to…”, “The view cuts to a close-up of…”, “A match cut connects…”, “The image dissolves into…”.
- **Re-establish the new shot:** shot scale, camera angle, who or what is in frame, and lighting if it changed.
- **Keep identity consistent:** reuse the same visual identifiers for recurring people or objects (“the woman in the red coat, earlier at the table, now…”).
- **State audio continuity,** e.g. “the piano score continues across the cut” or “the dialogue drops; only wind remains.”

### Tips for strong multi-shot prompts

- **Prefer 2–4 shots** in one generation; more cuts usually need clearer, shorter beats per shot.
- **Give each shot a clear job** (establish → detail → reaction, or wide → medium → close-up).
- **Keep action chronological:** “Initially…”, “A moment later…”, “Simultaneously…” still help.
- The **same rules as single-shot** apply: present tense, physical emotion cues, quoted dialogue, concrete camera language.
- **Avoid conflicting geography or unexplained costume changes** between cuts unless the cut is meant to jump time or place and you say so.

### Multi-shot example

> A wide shot frames a rainy city intersection at dusk, neon signs reflecting on wet asphalt. A young woman in a yellow raincoat walks toward camera, gripping a folded newspaper, while cars hiss past behind her. Soft synth music and distant traffic fill the air. A hard cut transitions to a medium close-up of her face under the hood, raindrops catching the neon as she looks off-screen left; the synth score continues across the cut, traffic muffled. She whispers, “He’s late.” Another hard cut jumps to a low-angle shot of a man’s scuffed boots stepping into a puddle at the curb; the music drops to a low drone. He lifts his head into frame — short dark hair, soaked jacket — and smiles toward her off-screen as a bus rumbles past.

### When to stay single-shot

Use a single continuous take when you want unbroken camera motion, intimate performance, or dialogue that must stay lip-synced in one framing. For image-to-video from a first frame, prefer a **single continuous take** unless you intentionally describe a cut away from that opening image.

## When should you use the LTX-2.5 prompt enhancer?

Use the LTX-2.5 prompt enhancer when your prompt is short, rough or was written for a different model. The enhancer is an optional rewrite pass (a Gemma 4 E2B model) that expands your prompt before generation in the local open-weights paths: the `ltx-pipelines` Python package (`--enhance-prompt`) and the official ComfyUI templates (a dedicated node).

- It helps least when your prompt already follows the structure in this guide.
- It adds an extra inference pass, so leave it off if you want your prompt submitted exactly as written.
- For direct LTX API requests, don't use `--enhance-prompt`.

## What does LTX-2.5 still handle unevenly?

LTX-2.5 still handles on-screen text and highly chaotic physics unevenly:

- **On-screen text:** LTX-2.5 improves short-text accuracy and preserves fine details better than earlier versions, but exact spelling and consistency across frames are not guaranteed. Keep text short and prominent, verify it throughout the clip, and add critical titles, labels or logos in post.
- **Complex physics:** highly chaotic motion can still introduce artifacts; simpler, plausible motion is more reliable. Everyday motion like dancing is fine.

## How do you prompt LTX IC-LoRA workflows?

LTX IC-LoRA (In-Context LoRA) adapters condition generation on a reference input, such as an existing video clip or a control signal extracted from one, so the prompt describes the visual result you want rather than the structure the reference already provides. IC-LoRAs are open-weights adapters that run in ComfyUI (through the ComfyUI-LTXVideo workflows) and in the `ltx-pipelines` Python package. See the IC-LoRA guide for setup.

- **Describe the look, not the control signal:** write “ornate stone architecture at dusk”, not “the depth map shows…”.
- **Don't contradict the reference:** align the prompt with the reference video's motion and composition.
- **Add trigger phrases where required:** some adapters expect a trigger phrase (for example `DEBLUR` or `COLORIZE`) before the scene description; check the adapter's model card.
- **Match versions:** an IC-LoRA only works with the model version it was trained on.

### Union Control (depth, canny, pose)

The Union Control IC-LoRA guides LTX-2.5 generation with depth maps, canny edges or pose skeletons extracted from a reference video, using one adapter for all three control types. The output follows the reference's layout, motion or pose sequence, and its resolution, length and frame rate follow the reference video. It supports text-to-video and image-to-video. The LTX-2.5 Union Control workflow reuses the LTX-2.3 Union Control IC-LoRA.

Prompt the style and content, not the motion: if the reference shows a person walking and you use pose control, write “a knight in silver armor walking through a misty forest”. See the Union Control guide.

### Layout to Render

The LTX-2.5 Layout to Render IC-LoRA turns a 3D layout video (a clay viewport render or a blocky playblast from Blender, Unreal or similar) into a finished shot. The layout video guides camera movement, framing, object placement and motion; an art-directed first frame and a short prompt define materials, lighting and color.

Keep the prompt short and descriptive of the finished render, for example: “A finished cinematic render with the materials, lighting, and palette of the reference image.” Layout to Render runs in ComfyUI and in Python (`ltx_pipelines.ic_lora`). See the Layout to Render guide.

### Dub-It (speech replacement)

The Dub-It IC-LoRA is a video-to-video tool that replaces spoken dialogue in existing video with lip-synced new speech. You provide a source video and write a prompt describing what the speaker should say instead. Dub-It is a beta validated on LTX-2.3; LTX-2.5 support is in development.

Dub-It can be used for dubbing into other languages or for rephrasing dialogue in the original language. It runs as a ComfyUI workflow or a Python script.

**Languages currently validated**: English, French, Spanish, German, Russian.

#### Dub-It prompt template

```text
[Speaker] is speaking [Language/Accent], saying: "[Dialogue]"
```

Example:

```text
A woman speaking in Russian saying: "Сегодня отличный день, чтобы протестировать рабочие процессы ComfyUI для дубляжа с использованием LTX."
```

You can add details about emotion or delivery style to the prompt.

#### Dub-It requirements

- **Provide the full dialogue text.** The model follows the content of the prompt. It does *not* translate dialogue for you.
- **Use native script.** Write dialogue in the alphabet of the target language (e.g., Cyrillic for Russian, Chinese characters for Mandarin).
- **Single speaker.** The beta IC-LoRA does not distinguish between multiple speakers.

#### Dub-It best practices

- **Match audio length:** keep your prompt at roughly the same timing and syllable length as the original dialogue. Slightly longer is better than too short.
  - Prompt too long: the model might skip words.
  - Prompt too short: the output might sound slow and unnatural.

## Which terms help shape LTX-2.5 results?

Genre, visual, sound and technical terms help shape LTX-2.5 results. This list is not exhaustive, but provides useful examples.

### Categories

- **Animation:** Stop-motion · 2D / 3D animation · Claymation · Hand-drawn
- **Stylized:** Comic book · Cyberpunk · 8-bit pixel · Surreal · Minimalist · Painterly · Illustrated
- **Cinematic:** Period drama · Film noir · Fantasy · Epic space opera · Thriller · Modern romance · Experimental film · Arthouse · Documentary

### Visual details

- **Lighting:** Flickering candles · Neon glow · Natural sunlight · Dramatic shadows
- **Textures:** Rough stone · Smooth metal · Worn fabric · Glossy surfaces
- **Color palette:** Vibrant · Muted · Monochromatic · High contrast
- **Atmosphere:** Fog · Rain · Dust · Smoke · Particles

### Sound and voice

- **Ambient settings:** Coffeeshop noise · Wind and rain · Forest ambience with birds
- **Dialogue style:** Energetic announcer · Resonant voice with gravitas · Distorted radio-style · Robotic monotone · Childlike curiosity
- **Volume:** Whisper · Mutter · Shout · Scream

### Technical style markers

- **Camera language:** Follows · Tracks · Pans across · Circles around · Tilts upward · Pushes in / pulls back · Overhead view · Handheld movement · Over-the-shoulder · Wide establishing shot · Static frame
- **Film characteristics:** Film grain · Lens flares · Pixelated edges · Jittery stop-motion
- **Scale indicators:** Expansive · Epic · Intimate · Claustrophobic
- **Pacing & temporal effects:** Slow motion · Time-lapse · Rapid cuts · Lingering shot · Continuous shot · Freeze-frame · Fade-in / fade-out · Seamless transition · Sudden stop
- **Visual effects:** Particle systems · Motion blur · Depth of field

## LTX-2.5 prompting FAQ

### Can I use LTX-2.3 prompts with LTX-2.5?

Yes, as a starting point. The core prompt structure for LTX-2.3 and LTX-2.5 is the same: shot, scene, action, characters, camera and audio in one flowing paragraph. LTX-2.5 adds native multi-shot generation, so you can also describe several cuts in one prompt. See the LTX-2.3 prompt guide for the previous model.

### What is an IC-LoRA workflow in LTX?

An LTX IC-LoRA workflow conditions generation on a reference video, either directly or through a control signal extracted from it. Union Control follows depth, canny edges or pose from a reference video; Layout to Render turns a 3D layout video plus an art-directed first frame into a finished shot; Dub-It replaces dialogue with lip-synced speech. IC-LoRA workflows run in ComfyUI and in the `ltx-pipelines` Python package.

### Does Dub-It work with LTX-2.5?

Dub-It is validated on LTX-2.3. LTX-2.5 support is in development, so use the LTX-2.3 Dub-It workflow for now.

## Summary

LTX-2.5 prompts work best as one flowing, present-tense paragraph covering shot, scene, action, characters, camera movement and audio, with dialogue in quotation marks and emotion shown through physical cues. For multi-shot scenes, keep to 2–4 shots, name every cut, re-establish the framing and state audio continuity. Use the prompt enhancer for short or rough prompts in the local pipelines. For IC-LoRA workflows such as Union Control (depth, canny, pose) and Layout to Render, the reference video supplies structure and the prompt describes the look; Dub-It is currently validated on LTX-2.3. Full reference: the LTX prompting guide.
