package studio

import (
	"context"
	"image"
	_ "image/jpeg" // registers jpeg with image.Decode
	_ "image/png"  // registers png
	"log"
	"math"
	"slices"

	_ "golang.org/x/image/webp" // registers webp

	"github.com/helmstudio/helmgo/storage"

	"github.com/helmstudio/studio_service/api/magic"
)

// Cutting a drawn sheet (API 1.128, plan 57 "Cutting"): the panels' real edges are found on the picture and checked
// against the spec. A gutter is a thin white line: along it most pixels are brighter than the pixels a few
// steps to both sides (a ridge, at several widths), or pure white beside a white panel, which a plain
// threshold can't tell from a white background. Where no
// gutter was drawn, a line crossing nothing (even across its whole span) is a clean cut too. Rows first (lines across
// the whole width), then each row's panels (lines down that row only).

const (
	cutSide    = 1024  // the picture is read at this long side (each pixel the brightest of its block, so a 1 px gutter stays white)
	ridgeLight = 200.0 // a gutter pixel is at least this bright (0-255: a white line, never a lit horizon)
	ridgeStep  = 6.0   // and this much brighter than both sides,
	ridgeWhite = 248.0 // or this white, that much brighter than one side
	ridgeEven  = 3.0   // and no more than this darker than the other (a white panel beside it)
	ridgeCov   = 0.85  // of a line's pixels, for a gutter
	clearStd   = 5.0   // a line crossing nothing: its pixels' spread at most this
	cutTol     = 0.06  // a found edge within this of where the spec puts it (of the picture's side)
	cutEdge    = 0.04  // lines this close to the picture's sides are its frame, not gutters
)

var ridgeWidths = []int{1, 2, 3, 5, 8, 12}

// lumaGrid is a picture's brightness, shrunk to at most cutSide on its long side, each pixel its block's brightest: a
// gutter thinner than a block stays white on a dark picture (an average would grey it below ridgeLight).
type lumaGrid struct {
	w, h int
	px   []float32
}

func (g *lumaGrid) at(x, y int) float32 { return g.px[y*g.w+x] }

func readLuma(img image.Image) *lumaGrid {
	b := img.Bounds()
	f := max(1, int(math.Ceil(float64(max(b.Dx(), b.Dy()))/cutSide)))
	g := &lumaGrid{w: b.Dx() / f, h: b.Dy() / f}
	g.px = make([]float32, g.w*g.h)
	// ponytail: img.At per pixel (~0.2 s on a 2K sheet, once per sheet); a typed fast path if sheets get bigger
	for y := 0; y < g.h; y++ {
		for x := 0; x < g.w; x++ {
			var top float64
			for dy := 0; dy < f; dy++ {
				for dx := 0; dx < f; dx++ {
					r, gg, bb, _ := img.At(b.Min.X+x*f+dx, b.Min.Y+y*f+dy).RGBA()
					top = max(top, (0.299*float64(r)+0.587*float64(gg)+0.114*float64(bb))/257)
				}
			}
			g.px[y*g.w+x] = float32(top)
		}
	}
	return g
}

// lineFacts are a line's ridge cover (the share of its pixels on a white ridge) and its pixels' spread. pix(p, i) is
// the line's i-th pixel moved p across it; n its pixels.
func lineFacts(n int, pix func(p, i int) float32) (float64, float64) {
	ridge := 0
	far := 2 * ridgeWidths[len(ridgeWidths)-1]
	var sum, sq float64
	for i := 0; i < n; i++ {
		v := pix(0, i)
		sum += float64(v)
		sq += float64(v) * float64(v)
		if v < ridgeLight {
			continue
		}
		for _, k := range ridgeWidths {
			// brighter than both sides; or pure white, brighter than one side there and at twice the widest step (a
			// panel there, not a thin dark line such as a floor plan's wall) and no darker than the other (a gutter along a white panel)
			a, b := float64(v-pix(-k, i)), float64(v-pix(k, i))
			af, bf := float64(v-pix(-far, i)), float64(v-pix(far, i))
			if (a >= ridgeStep && b >= ridgeStep) || (v >= ridgeWhite && ((a >= ridgeStep && af >= ridgeStep && b >= -ridgeEven) ||
				(b >= ridgeStep && bf >= ridgeStep && a >= -ridgeEven))) {
				ridge++
				break
			}
		}
	}
	mean := sum / float64(n)
	return float64(ridge) / float64(n), math.Sqrt(math.Max(sq/float64(n)-mean*mean, 0))
}

// findCuts are the edges across a side of length size at the fractions want (sorted, inside 0-1): for each, the
// nearest gutter within cutTol, else the nearest line crossing nothing; ok false when one has neither, or a gutter lies
// near none of them (a panel the spec doesn't have). facts(p) are line p's ridge cover and spread.
func findCuts(size int, want []float64, facts func(p int) (float64, float64)) ([]float64, bool) {
	m := max(2*ridgeWidths[len(ridgeWidths)-1]+1, int(cutEdge*float64(size)))
	lo, hi := m, size-m
	ridge, clear := make([]bool, size), make([]bool, size)
	for p := lo; p < hi; p++ {
		cover, spread := facts(p)
		ridge[p], clear[p] = cover >= ridgeCov, spread <= clearStd
	}
	// gutters: runs of ridge lines (gaps of up to 3 joined), each at its middle
	var gutters []float64
	for p := lo; p < hi; p++ {
		if !ridge[p] {
			continue
		}
		end, gap := p, 0
		for q := p + 1; q < hi && gap <= 3; q++ {
			if ridge[q] {
				end, gap = q, 0
			} else {
				gap++
			}
		}
		gutters = append(gutters, float64(p+end)/2/float64(size))
		p = end
	}
	// as many gutters as edges asked: cut on them as drawn, even off where asked (a model widens a lying body's box;
	// owner, 2026-12-02: only a wrong count is layout off)
	if len(want) > 0 && len(gutters) == len(want) {
		return gutters, true
	}
	used := make([]bool, len(gutters))
	out := []float64{}
	for _, w := range want {
		best := -1
		for i, g := range gutters {
			if math.Abs(g-w) <= cutTol && (best < 0 || math.Abs(g-w) < math.Abs(gutters[best]-w)) {
				best = i
			}
		}
		if best >= 0 {
			used[best] = true
			out = append(out, gutters[best])
			continue
		}
		at := -1
		for p := lo; p < hi; p++ {
			if f := float64(p) / float64(size); clear[p] && math.Abs(f-w) <= cutTol && (at < 0 || math.Abs(f-w) < math.Abs(float64(at)/float64(size)-w)) {
				at = p
			}
		}
		if at < 0 {
			return nil, false
		}
		out = append(out, float64(at)/float64(size))
	}
	for _, u := range used {
		if !u {
			return nil, false
		}
	}
	return out, true
}

// findPanels are spec s's boxes as drawn on img (by box, in order): the rows' edges across the whole width, then each
// row's panels' edges down that row; ok false on a mismatch (layout off).
func findPanels(img image.Image, s *magic.SheetSpec) ([]magic.SheetRect, bool) {
	g := readLuma(img)
	if g.w < 64 || g.h < 64 {
		return nil, false
	}
	rows := s.SheetRows()
	var want []float64
	for _, row := range rows[1:] {
		want = append(want, s.Boxes[row[0]].Y)
	}
	ys, ok := findCuts(g.h, want, func(y int) (float64, float64) {
		return lineFacts(g.w, func(p, i int) float32 { return g.at(i, y+p) })
	})
	if !ok {
		return nil, false
	}
	ys = append(append([]float64{0}, ys...), 1)
	found := make([]magic.SheetRect, len(s.Boxes))
	inset := int(0.02 * float64(g.h))
	for r, row := range rows {
		y0, y1 := int(ys[r]*float64(g.h))+inset, int(ys[r+1]*float64(g.h))-inset
		if y1-y0 < 8 {
			return nil, false
		}
		var want []float64
		for _, i := range row[1:] {
			want = append(want, s.Boxes[i].X)
		}
		xs, ok := findCuts(g.w, want, func(x int) (float64, float64) {
			return lineFacts(y1-y0, func(p, i int) float32 { return g.at(x+p, y0+i) })
		})
		if !ok {
			return nil, false
		}
		xs = append(append([]float64{0}, xs...), 1)
		// every panel has something in it: a row cut on clear lines (no gutters drawn) with a figure fewer than its
		// boxes leaves one empty
		// ponytail: a figure more (5 where 4 were asked, no gutters) still passes; count figures per box if that shows up
		for j := range row {
			filled := false
			for x := int(xs[j]*float64(g.w)) + inset; x < int(xs[j+1]*float64(g.w))-inset && !filled; x++ {
				_, spread := lineFacts(y1-y0, func(_, i int) float32 { return g.at(x, y0+i) })
				filled = spread > clearStd
			}
			if !filled {
				return nil, false
			}
		}
		for j, i := range row {
			found[i] = magic.SheetRect{X: round4(xs[j]), Y: round4(ys[r]), W: round4(xs[j+1] - xs[j]), H: round4(ys[r+1] - ys[r])}
		}
	}
	return found, true
}

func round4(f float64) float64 { return math.Round(f*10000) / 10000 }

// sheetFound cuts spec, a sheet's spec, on its picture at key: its found boxes, or layout_off on a mismatch. A picture
// that can't be read leaves spec as it is (its boxes cut as drawn in the spec).
func sheetFound(ctx context.Context, store storage.Store, key string, spec *magic.SheetSpec) {
	spec.Found, spec.LayoutOff = nil, false
	if store == nil {
		return
	}
	body, err := store.Get(ctx, key)
	if err != nil {
		log.Printf("sheets: reading %s: %v", key, err)
		return
	}
	defer body.Close()
	img, _, err := image.Decode(body)
	if err != nil {
		log.Printf("sheets: decoding %s: %v", key, err)
		return
	}
	found, ok := findPanels(img, spec)
	spec.Found, spec.LayoutOff = found, !ok
}

// addSpec puts spec on asset id's specs for take (a take on its sheet only).
func addSpec(d magic.Doc, id, take string, spec *magic.SheetSpec) {
	a := findAsset(d, id)
	if a == nil || !slices.Contains(a.Sheet, take) || !slices.Contains(magic.SheetLayouts[a.Kind], spec.Layout) {
		return
	}
	if a.Specs == nil {
		a.Specs = map[string]*magic.SheetSpec{}
	}
	a.Specs[take] = spec
}
