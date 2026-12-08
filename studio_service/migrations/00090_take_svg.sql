-- +goose Up
-- Image to SVG (API 1.151, plan 65; contracts/README.md "Image to SVG"): an SVG take is an image take whose key is
-- its PNG poster; svg {key, bytes} is its sanitised .svg under the same owner prefix (Take.format svg, Take.svg). The
-- sweep deletes it with the take. Null for every other take.
ALTER TABLE takes ADD COLUMN svg jsonb;
CREATE INDEX takes_svg ON takes (owner_id, created_at DESC) WHERE svg IS NOT NULL;

-- +goose Down
DROP INDEX takes_svg;
ALTER TABLE takes DROP COLUMN svg;
