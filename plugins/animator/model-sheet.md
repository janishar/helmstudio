# Character design and the model sheet

## Design for animation

- Simple shapes: build the character from a few big shapes (a pear body, a round head, tube arms). Video models keep
  big shapes steady; small detail (patterns, many buttons, fine hair) flickers and changes between frames.
- A clear silhouette: the character should be readable filled black. Big ears, a tail, a hat, a scarf help.
- Limited colours: 3 to 5 main colours, named plainly ("orange fur, cream belly, dark brown paws, red scarf").
  Name the same colours, in the same order, in every prompt and in the element's text.
- Clear proportions: say them ("big head, about a third of the body", "short legs", "large round eyes").
- Different characters, different shapes: round vs. tall vs. square, so a wide shot still reads who is who.
- Write the design as one line and keep it: "@pip: a small fox, round head, big pointed ears, large round eyes,
  orange fur, cream belly, dark brown paws, red scarf". This line goes in the element's text.

On a Magic board, the turnaround is the asset's sheet: make_views with no views (studio writes the prompt, at 2K,
first on the sheet; a reference only). The style line goes in the board's Look book there (studio adds its words to the sheet), not in the note. The recipes below are for
Create; an expression on a board is a named view ("smiling").

## Sheet 1: turnaround

Qwen Image (recipes cartoon-sheet-draft, then cartoon-sheet), or MiniMax H3 Image (cartoon-sheet-h3) for more detail.

Every multi-panel picture says its grid in words (plan 57, the grid wording rule): the rows, each row's panels as
simple fractions (a half, a third, a quarter, two thirds), the rows' heights the same way, then "Exactly N panels, no
more. No borders, no labels or letters.", then each panel by its place with its pose. Never pixels, percentages or a
guide picture.

Prompt pattern:
"<style line>. Character model sheet of <design line>, the same character in every panel. The sheet is four panels
in one row, split by thin white lines. The row has exactly four panels, each one quarter of the width. Exactly four
panels, no more. No borders, no labels or letters. First panel from the left: front view, full body. Second panel
from the left: three-quarter view, full body. Third panel from the left: side view, full body. Fourth panel from the
left: back view, full body. The natural resting pose for its body, the same size and height in every panel, plain
white background, clean."

- Make 2 to 4 seeds. Ask the user to pick one design.
- "the same size and height" keeps the views comparable; "no labels or letters" stops fake labels.

## Sheet 2: expressions

Make it as an edit of the picked turnaround (put it in as a reference) so the design holds:
"Expression sheet of the character in <image1>, same design and style, head close-ups. The sheet is six panels in
two rows, split by thin white lines. Each row has exactly three panels, each one third of the width. The two rows are
the same height. Exactly six panels, no more. No borders, no labels or letters. Top row, left panel: happy. Top row,
middle panel: sad. Top row, right panel: angry. Bottom row, left panel: surprised. Bottom row, middle panel: scared.
Bottom row, right panel: sly grin. Plain white background."

- Expressions that read in cartoons are big and clear: wide eyes, a big open mouth, brows that move.
- Add a poses sheet the same way for an action-heavy film (running, jumping, sitting, pointing): four panels, each
  one quarter of the width, each pose by its place.

## Clean view for the element

- Make one clean image: "The character in <image1>, front view, full body, neutral pose, centred, plain white
  background, same design and style." Transparent (Qwen Image Options) gives a cut-out if the user wants one.
- saveAsElement with that take and a handle (`@pip`), group Character. Put the design line and the style line in
  its text.
- Give the element the character's voice once it is saved (editItem opens the element's Edit). Only a Character
  element keeps a voice; a Location or Prop has none, and a dialogue line for it fails.

## Places and props

- A place: "<style line>. Background painting of <place>, <time of day and light>, empty, no characters, wide
  shot." Save as `@orchard`, group Location.
- A prop that matters to the story: a small sheet like a character (front, side, in a hand for scale). Save as
  `@red-apple`, group Prop.
