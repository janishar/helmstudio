package studio

import (
	"testing"

	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
)

// API 1.151 (contracts/README.md, Image to SVG): an SVG output is an image whose key is <prefix><n>.png, with format
// svg and its <prefix><n>.svg; anything else carrying either is dropped. A plain output has neither.
func TestBadSvg(t *testing.T) {
	prefix, w := "u/a/runs/r/1/", 64
	svg, png := "svg", "png"
	ok := func() message.Output {
		return message.Output{Index: 2, Key: prefix + "2.png", Kind: "image", Width: &w, Height: &w, Format: &svg,
			Svg: &gallerydto.SvgFile{Key: prefix + "2.svg", Bytes: 9}}
	}
	if badSvg(ok(), prefix) || badSvg(message.Output{Index: 2, Key: prefix + "2.png", Kind: "image"}, prefix) {
		t.Fatal("a good SVG output, or a plain image, was refused")
	}
	for name, change := range map[string]func(*message.Output){
		"no svg":          func(o *message.Output) { o.Svg = nil },
		"no format":       func(o *message.Output) { o.Format = nil },
		"format png":      func(o *message.Output) { o.Format = &png },
		"a video":         func(o *message.Output) { o.Kind = "video" },
		"another index":   func(o *message.Output) { o.Svg.Key = prefix + "3.svg" },
		"outside":         func(o *message.Output) { o.Svg.Key = "u/b/x/2.svg" },
		"key not the png": func(o *message.Output) { o.Key = prefix + "2.webp" },
		"empty":           func(o *message.Output) { o.Svg.Bytes = 0 },
		"no size":         func(o *message.Output) { o.Width = nil },
	} {
		o := ok()
		change(&o)
		if !badSvg(o, prefix) {
			t.Errorf("%s: kept", name)
		}
	}
}
