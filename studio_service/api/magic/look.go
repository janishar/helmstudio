package magic

import "encoding/json"

// A block's own Look (API 1.127, plan 51 "Own Look"; contracts/README.md "Magic: sheets and the Look book"): a frame,
// image or video block's request.look_book is false (none), absent (the board's) or a Look of its own; a scene's own
// Look reaches the blocks under it that have none.

// OwnLook is block b's own Look (request.look_book as a Look), nil when it has none or it is not one.
func OwnLook(b *Block) *LookBook {
	m, ok := b.Request["look_book"].(map[string]any)
	if !ok {
		return nil
	}
	raw, _ := json.Marshal(m)
	var l LookBook
	if strict(raw, &l) != nil {
		return nil
	}
	if l.Palette == nil {
		l.Palette = []Colour{}
	}
	if l.Pictures == nil {
		l.Pictures = []string{}
	}
	return &l
}

// LookFor is the Look block b's runs take: none with request.look_book false; its own; the own Look of the scene
// over its start; else the board's (nil none).
func (d *Doc) LookFor(b *Block) *LookBook {
	switch v := b.Request["look_book"]; {
	case v == false:
		return nil
	case v != nil && v != true:
		return OwnLook(b)
	}
	if b.Kind != "scene" {
		if s := d.SceneAt(b.At); s != nil {
			if l := OwnLook(s); l != nil {
				return l
			}
		}
	}
	return d.LookBook
}

// checkOwnLook is "" or why block b's request.look_book is not true, false or a Look (a scene's only a Look).
func checkOwnLook(b *Block) string {
	v, ok := b.Request["look_book"]
	if !ok {
		return ""
	}
	if _, isBool := v.(bool); isBool && b.Kind != "scene" {
		return ""
	}
	if _, isLook := v.(map[string]any); !isLook {
		if b.Kind == "scene" {
			return "a scene's look_book is a Look"
		}
		return "request.look_book is true, false or a Look"
	}
	l := OwnLook(b)
	if l == nil {
		return "look_book: words, palette, pictures and key only"
	}
	if why := checkLook(l); why != "" {
		return "look_book: " + why
	}
	return ""
}

// LookPictures are every Look's mood pictures on d: the board's and each block's own.
func (d *Doc) LookPictures() []string {
	var out []string
	if d.LookBook != nil {
		out = append(out, d.LookBook.Pictures...)
	}
	for _, b := range d.Blocks {
		if l := OwnLook(b); l != nil {
			out = append(out, l.Pictures...)
		}
	}
	return out
}
