package magic

import (
	"encoding/json"
	"slices"
	"strings"
)

// API 1.115: a video's own sound and turning things off (contracts/README.md, Sound of a video and Turn off).

func val2(p *bool) bool { return p != nil && *p }

// Shown is the take b shows: its pinned one, else its latest ("" none).
func (b *Block) Shown() string { return shown(b.Takes, b.Pinned) }

// IsOff is whether b is skipped: turned off, or on a turned-off lane.
func (d *Doc) IsOff(b *Block) bool {
	l := d.lane(b.Lane)
	return b.Off || l != nil && l.Off
}

// withoutOff is d as Send reads it: an off shot (or one on an off Shots lane) kept with no take, effects or joins (an
// empty slot of its length), every other off block left out, the joins and lane fades of off lanes gone; and the ids
// of the off shots.
func withoutOff(doc Doc) (Doc, map[string]bool) {
	d, off := doc.Clone(), map[string]bool{}
	gone := map[string]bool{}
	for _, b := range d.Blocks {
		if !d.IsOff(b) {
			continue
		}
		gone[b.ID] = true
		if l := d.lane(b.Lane); l != nil && l.Role == "shots" {
			off[b.ID] = true
			b.Takes, b.Pinned, b.Effects = []string{}, nil, []Effect{}
		}
	}
	if len(gone) == 0 && !slices.ContainsFunc(d.Lanes, func(l *Lane) bool { return l.Off }) {
		return d, off
	}
	d.without(func(b *Block) bool { return gone[b.ID] && !off[b.ID] })
	d.Transitions = slices.DeleteFunc(d.Transitions, func(t *Transition) bool {
		if t.Between != nil {
			return gone[t.Between[0]] || gone[t.Between[1]]
		}
		l := d.lane(cmpOr(t.Start, t.End))
		return l != nil && l.Off
	})
	tidy(&d)
	return d, off
}

// opDetach applies the detach op to d (Detach sound): the shot's own sound as a sound block at its place and length,
// on lane (free there) or the first Sound lane free over it, else a new Sound lane at the end (never over another
// block), its shown take pinned, its gain_db and speed, tied to it; the shot is muted and loses gain_db. Whether the
// take has sound is studio's to check (the ops know no take facts).
func opDetach(d *Doc, f fields, before map[string]Block) Applied {
	s := d.block(f.ID)
	if s == nil {
		return refused("That block is gone.")
	}
	if s.Kind != "video" || s.Shown() == "" {
		return refused(s.Name + " has no sound to detach")
	}
	id := d.FreshID("b")
	if f.NewID != nil {
		if slices.Contains(d.ids(), *f.NewID) {
			return refused("That id is taken.")
		}
		id = *f.NewID
	}
	free := func(l *Lane) bool {
		return !slices.ContainsFunc(d.Blocks, func(b *Block) bool { return b.Lane == l.ID && b.At < s.end() && b.end() > s.At })
	}
	var lane *Lane
	if len(f.Lane) > 0 {
		var lid string
		if json.Unmarshal(f.Lane, &lid) != nil {
			return refused("lane must be a lane id")
		}
		if lane = d.lane(lid); lane == nil {
			return refused("That lane is gone.")
		}
		if !free(lane) {
			return refused(lane.Name + " is taken there")
		}
	} else {
		for _, l := range d.Lanes {
			if l.Role == "sound" && free(l) {
				lane = l
				break
			}
		}
	}
	if lane == nil {
		lane = &Lane{ID: d.FreshID("l", id), Name: "Sound", Role: "sound"}
		d.Lanes = append(d.Lanes, lane)
	}
	name, _, _ := strings.Cut(s.Name, " · ")
	take := s.Shown()
	d.Blocks = append(d.Blocks, &Block{ID: id, Lane: lane.ID, At: s.At, Length: s.Length, Kind: "sound",
		Name: "Sound of " + name, Request: map[string]any{"kind": "sound"}, Takes: []string{take}, Pinned: &take,
		Effects: []Effect{}, GainDB: s.GainDB, Speed: s.Speed})
	d.Links = append(d.Links, &Link{Block: id, To: []string{s.ID}})
	s.Mute, s.GainDB = true, nil
	return done(d)
}
