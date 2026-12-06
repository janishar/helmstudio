# Code shot examples

Worked examples of `make_code_shot` arguments. Adjust size and fps to the sequence or board.

## Opening title card (Cutline, 8 s)

- style `cutline`, length_s 8, stills_first false
- prompt: "Opening titles for a harbour mystery at night: the title slides in on cut paper, two credits follow."
- texts: title "North Pier", credits ["Directed by: Mara Okafor", "Music: Ines Calder"]

## Filler between two scenes (free, 5 s)

- style `free`, length_s 5, stills_first false
- prompt: "A calm filler: soft dawn light moving across drifting fog, slow parallax, no text."

## Lower-third overlay on a clip (free)

- style `free`, inputs.under = the clip's take id, no length_s (the clip's length is used)
- prompt: "A lower third at the bottom left from 1 s to 5 s: the name, then the role, white on a dark band, slides in
  and out."
- texts: title "Dr. Asha Rao", lines ["Marine biologist"]

## Travel map (Routeworn, 15 s)

- style `routeworn`, length_s 15
- prompt: "A trip from Japan to India on a real map of Asia: the route inks itself, a pin and a stamp at each stop."
- texts: title "East to West", stops ["Japan", "Vietnam", "India"]

## Lesson (Chalkline, 30 s, stills first)

- style `chalkline`, length_s 30, stills_first true
- prompt: "How rain forms: the sun warms the sea, vapour rises, clouds form, rain falls; draw each step as a simple
  diagram."
- texts: title "How Rain Forms", steps ["Sun warms the sea", "Vapour rises", "Clouds form", "Rain falls"]
