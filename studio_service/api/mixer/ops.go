package mixer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Op is one named edit as given (MixOp); Apply decodes its fields by its name.
type Op struct {
	Name string
	Raw  json.RawMessage
}

// UnmarshalJSON keeps the op whole and reads its name.
func (o *Op) UnmarshalJSON(data []byte) error {
	var head struct {
		Op string `json:"op"`
	}
	if err := json.Unmarshal(data, &head); err != nil {
		return err
	}
	o.Name, o.Raw = head.Op, slices.Clone(data)
	return nil
}

// MarshalJSON is the op as given.
func (o Op) MarshalJSON() ([]byte, error) { return o.Raw, nil }

// fields is every field an op may carry; each op reads its own (opFields).
type fields struct {
	Op      string          `json:"op"`
	ID      string          `json:"id"`
	IDs     []string        `json:"ids"`
	NewID   *string         `json:"new_id"`
	Track   json.RawMessage `json:"track"` // track_add: the new track; else a track's id
	Clip    json.RawMessage `json:"clip"`
	Section json.RawMessage `json:"section"`
	After   *string         `json:"after"`
	By      *int            `json:"by"`
	At      *float64        `json:"at"`
	In      *float64        `json:"in"`
	Out     *float64        `json:"out"`
	Lane    string          `json:"lane"`
	Points  json.RawMessage `json:"points"`
	Set     json.RawMessage `json:"set"`
	// API 1.158: buses, routes, sends, EQ bands
	Bus     json.RawMessage `json:"bus"` // bus_add: the new bus; send: an FX bus's id
	Tracks  []string        `json:"tracks"`
	To      json.RawMessage `json:"to"`
	From    string          `json:"from"`
	Band    *int            `json:"band"`
	BandSet json.RawMessage `json:"band_set"`
	Reset   *bool           `json:"reset"`
	// voice is whether a take is a voice take (API 1.174: a new stretch keeps its formants); never decoded
	voice func(takeID string) bool
}

// opFields is each op's fields (MixOp): the ones it takes, then the required ones.
var opFields = map[string][2][]string{
	"track_add":       {{"track", "after"}, {"track"}},
	"track":           {{"id", "set"}, {"id", "set"}},
	"track_move":      {{"id", "by"}, {"id", "by"}},
	"track_delete":    {{"id"}, {"id"}},
	"track_duplicate": {{"id", "new_id"}, {"id"}},
	"clip_add":        {{"track", "clip"}, {"track", "clip"}},
	"clip_move":       {{"id", "at", "track"}, {"id", "at"}},
	"clip_trim":       {{"id", "in", "out"}, {"id"}},
	"clip":            {{"id", "set"}, {"id", "set"}},
	"clip_split":      {{"id", "at", "new_id"}, {"id", "at"}},
	"clip_duplicate":  {{"id", "new_id"}, {"id"}},
	"clip_delete":     {{"ids"}, {"ids"}},
	"eq":              {{"track", "set", "band", "band_set", "reset"}, {"track"}},
	"compressor":      {{"track", "set"}, {"track", "set"}},
	"delay":           {{"track", "set"}, {"track", "set"}},
	"limiter":         {{"track", "set"}, {"track", "set"}},
	"automation":      {{"track", "lane", "points"}, {"track", "lane", "points"}},
	"master":          {{"set"}, {"set"}},
	"section_add":     {{"section"}, {"section"}},
	"section":         {{"id", "set"}, {"id", "set"}},
	"section_delete":  {{"id"}, {"id"}},
	"mix":             {{"set"}, {"set"}},
	"bus_add":         {{"bus", "after"}, {"bus"}},
	"bus":             {{"id", "set"}, {"id", "set"}},
	"bus_move":        {{"id", "by"}, {"id", "by"}},
	"bus_delete":      {{"id"}, {"id"}},
	"route":           {{"tracks", "to"}, {"tracks", "to"}},
	"send":            {{"from", "bus", "set"}, {"from", "bus", "set"}},
}

// lanePattern is a lane's name (API 1.158); which strip has it is checked when it applies.
var lanePattern = regexp.MustCompile(`^(volume|pan|delay|send:[A-Za-z0-9_-]{1,40}|fx:(size|mix|time|feedback|rate|depth))$`)

// OpNames are the ops, sorted.
func OpNames() []string {
	out := make([]string, 0, len(opFields))
	for k := range opFields {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// strict decodes data into v, refusing unknown fields.
func strict(data []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		if f, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			return fmt.Errorf("unknown field %s", strings.Trim(f, `"`))
		}
		return fmt.Errorf("invalid op: %v", strings.TrimPrefix(err.Error(), "json: "))
	}
	return nil
}

// Shape checks an op's name and fields (not whether it applies): "" or why not.
func Shape(op Op) string {
	spec, ok := opFields[op.Name]
	if !ok {
		return "unknown op " + strings.TrimSpace(fmt.Sprintf("%q", op.Name))
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(op.Raw, &keys); err != nil {
		return "an op is an object"
	}
	for k := range keys {
		if k != "op" && !slices.Contains(spec[0], k) {
			return "unknown field " + k
		}
	}
	for _, k := range spec[1] {
		if _, ok := keys[k]; !ok {
			return k + " is required"
		}
	}
	var f fields
	if err := strict(op.Raw, &f); err != nil {
		return err.Error()
	}
	if _, ok := keys["ids"]; ok && len(f.IDs) == 0 {
		return "ids must not be empty"
	}
	if f.By != nil && *f.By != 1 && *f.By != -1 {
		return "by must be -1 or 1"
	}
	if f.Op == "automation" && !lanePattern.MatchString(f.Lane) {
		return "lane is volume, pan, delay, send:<fx bus> or fx:<param>"
	}
	if _, ok := keys["tracks"]; ok && len(f.Tracks) == 0 {
		return "tracks must not be empty"
	}
	if f.Op == "eq" {
		_, set := keys["set"]
		_, bandSet := keys["band_set"]
		switch {
		case (f.Band == nil) == bandSet:
			return "band and band_set go together"
		case f.Band != nil && (*f.Band < 1 || *f.Band > 8):
			return "band is 1 to 8"
		case !set && !bandSet && f.Reset == nil:
			return "set, band_set or reset is required"
		case string(bytes.TrimSpace(f.Set)) == "null" && (bandSet || f.Reset != nil):
			return "set null takes the EQ off: nothing else with it"
		}
	}
	for _, t := range []*float64{f.At, f.In, f.Out} {
		if t != nil && !in(*t, 0, MaxSeconds) {
			return "times are seconds, 0 to 3600"
		}
	}
	return ""
}

// Applied is one op's result: the new document, or why it can't (the mixer's own words).
type Applied struct {
	Doc   Doc
	Error string
}

func refused(format string, a ...any) Applied { return Applied{Error: fmt.Sprintf(format, a...)} }

// Apply applies one op to doc, all or nothing; doc is not changed. The result holds every rule (Check), else the op
// is refused with the rule it breaks.
func Apply(doc Doc, op Op) Applied { return ApplyWith(doc, op, nil) }

// ApplyWith is Apply knowing which takes are voice takes (a new stretch on one keeps its formants; nil: none is).
func ApplyWith(doc Doc, op Op, voice func(takeID string) bool) Applied {
	if why := Shape(op); why != "" {
		return refused("%s", why)
	}
	var f fields
	_ = strict(op.Raw, &f)
	f.voice = voice
	d := doc.Clone()
	if why := opApply[op.Name](&d, f); why != "" {
		return refused("%s", why)
	}
	tidy(&d)
	dropCrossfades(&d)
	if why := Check(d); why != "" {
		return refused("%s", why)
	}
	return Applied{Doc: d.filled()}
}

// tidy rounds every time to the millisecond and puts clips and sections in time order.
func tidy(d *Doc) {
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			c.At, c.In, c.Out = round(c.At), round(c.In), round(c.Out)
			normStretch(c)
		}
		sort.SliceStable(t.Clips, func(i, j int) bool { return t.Clips[i].At < t.Clips[j].At })
		for lane, points := range t.Automation {
			for i := range points {
				points[i].T = round(points[i].T)
			}
			if len(points) == 0 {
				delete(t.Automation, lane)
			}
		}
	}
	for _, b := range d.Buses {
		for lane, points := range b.Automation {
			for i := range points {
				points[i].T = round(points[i].T)
			}
			if len(points) == 0 {
				delete(b.Automation, lane)
			}
		}
	}
	for i := range d.Sections {
		d.Sections[i].At = round(d.Sections[i].At)
	}
	sort.SliceStable(d.Sections, func(i, j int) bool { return d.Sections[i].At < d.Sections[j].At })
}

// opApply is each op's apply on d (the clone it edits): "" or why it can't.
var opApply = map[string]func(d *Doc, f fields) string{
	"track_add":       opTrackAdd,
	"track":           opTrack,
	"track_move":      opTrackMove,
	"track_delete":    opTrackDelete,
	"track_duplicate": opTrackDuplicate,
	"clip_add":        opClipAdd,
	"clip_move":       opClipMove,
	"clip_trim":       opClipTrim,
	"clip":            opClip,
	"clip_split":      opClipSplit,
	"clip_duplicate":  opClipDuplicate,
	"clip_delete":     opClipDelete,
	"eq":              opEQ,
	"compressor":      opEffect,
	"delay":           opEffect,
	"limiter":         opEffect,
	"automation":      opAutomation,
	"master":          opMaster,
	"section_add":     opSectionAdd,
	"section":         opSection,
	"section_delete":  opSectionDelete,
	"mix":             opMix,
	"bus_add":         opBusAdd,
	"bus":             opBus,
	"bus_move":        opBusMove,
	"bus_delete":      opBusDelete,
	"route":           opRoute,
	"send":            opSend,
}

const (
	goneTrack   = "That track is gone."
	goneClip    = "That clip is gone."
	goneSection = "That section is gone."
	goneBus     = "That bus is gone."
	takenID     = "That id is taken."
)

// setter decodes one key of a set object; null is n.
type setter func(v json.RawMessage, null bool) error

// applySet runs each key of a set object through its setter; an unknown key is refused.
func applySet(raw json.RawMessage, setters map[string]setter) string {
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(raw, &keys); err != nil || keys == nil {
		return "set is an object"
	}
	for _, k := range slices.Sorted(maps.Keys(keys)) {
		fn, ok := setters[k]
		if !ok {
			return "set: unknown field " + k
		}
		v := keys[k]
		if err := fn(v, string(bytes.TrimSpace(v)) == "null"); err != nil {
			return "set." + k + ": " + err.Error()
		}
	}
	return ""
}

var errNull = fmt.Errorf("must not be null")

// val sets *dst from v (null refused).
func val[T any](dst *T) setter {
	return func(v json.RawMessage, null bool) error {
		if null {
			return errNull
		}
		return json.Unmarshal(v, dst)
	}
}

// opt sets *dst from v, null (or zero, when zeroClears) clearing it.
func opt[T comparable](dst **T, zeroClears bool) setter {
	return func(v json.RawMessage, null bool) error {
		if null {
			*dst = nil
			return nil
		}
		var x T
		if err := json.Unmarshal(v, &x); err != nil {
			return err
		}
		var zero T
		if zeroClears && x == zero {
			*dst = nil
			return nil
		}
		*dst = &x
		return nil
	}
}

// fits is whether span [at, end) is free on t but for the clips in except.
func fits(t *Track, at, end float64, except ...string) bool {
	for _, c := range t.Clips {
		if !slices.Contains(except, c.ID) && at < c.End()-gap && c.At < end-gap {
			return false
		}
	}
	return true
}

// freshID is want (refused when taken) or a fresh one.
func freshID(d *Doc, want *string, prefix string, taken ...string) (string, string) {
	if want == nil {
		return d.FreshID(prefix, taken...), ""
	}
	if slices.Contains(append(d.ids(), taken...), *want) {
		return "", takenID
	}
	if !idPattern.MatchString(*want) {
		return "", "id must be 1-40 letters, digits, _ or -"
	}
	return *want, ""
}

// trackID reads the track field as an id.
func trackID(f fields) (string, string) {
	var id string
	if json.Unmarshal(f.Track, &id) != nil {
		return "", "track is a track's id"
	}
	return id, ""
}

// TrackNew is a track as track_add gives it (its id optional).
type TrackNew struct {
	ID     *string  `json:"id"`
	Name   string   `json:"name"`
	Stem   *string  `json:"stem"`
	Colour *string  `json:"colour"`
	GainDB *float64 `json:"gain_db"`
	Pan    *float64 `json:"pan"`
}

func opTrackAdd(d *Doc, f fields) string {
	var n TrackNew
	if err := strict(f.Track, &n); err != nil {
		return "track: " + err.Error()
	}
	if len(d.Tracks) >= MaxTracks {
		return fmt.Sprintf("A mix has at most %d tracks.", MaxTracks)
	}
	id, why := freshID(d, n.ID, "t")
	if why != "" {
		return why
	}
	t := &Track{ID: id, Name: strings.TrimSpace(n.Name), Stem: n.Stem, Colour: n.Colour, GainDB: ptr(n.GainDB), Pan: ptr(n.Pan),
		Clips: []*Clip{}}
	at := len(d.Tracks)
	if f.After != nil {
		i := slices.IndexFunc(d.Tracks, func(x *Track) bool { return x.ID == *f.After })
		if i < 0 {
			return goneTrack
		}
		at = i + 1
	}
	d.Tracks = slices.Insert(d.Tracks, at, t)
	return ""
}

func opTrack(d *Doc, f fields) string {
	t := d.track(f.ID)
	if t == nil {
		return goneTrack
	}
	return applySet(f.Set, map[string]setter{
		"name": func(v json.RawMessage, null bool) error {
			if err := val(&t.Name)(v, null); err != nil {
				return err
			}
			t.Name = strings.TrimSpace(t.Name)
			return nil
		},
		"stem": opt(&t.Stem, false), "colour": opt(&t.Colour, false),
		"gain_db": val(&t.GainDB), "pan": val(&t.Pan), "mute": val(&t.Mute), "solo": val(&t.Solo), "off": val(&t.Off),
	})
}

func opTrackMove(d *Doc, f fields) string {
	i := slices.IndexFunc(d.Tracks, func(x *Track) bool { return x.ID == f.ID })
	if i < 0 {
		return goneTrack
	}
	j := i + *f.By
	if j < 0 || j >= len(d.Tracks) {
		return "That track can't move further."
	}
	d.Tracks[i], d.Tracks[j] = d.Tracks[j], d.Tracks[i]
	return ""
}

func opTrackDelete(d *Doc, f fields) string {
	n := len(d.Tracks)
	d.Tracks = slices.DeleteFunc(d.Tracks, func(x *Track) bool { return x.ID == f.ID })
	if len(d.Tracks) == n {
		return goneTrack
	}
	d.dropKeys(f.ID) // API 1.174: the compressors it keyed key themselves again
	return ""
}

func opTrackDuplicate(d *Doc, f fields) string {
	i := slices.IndexFunc(d.Tracks, func(x *Track) bool { return x.ID == f.ID })
	if i < 0 {
		return goneTrack
	}
	if len(d.Tracks) >= MaxTracks {
		return fmt.Sprintf("A mix has at most %d tracks.", MaxTracks)
	}
	id, why := freshID(d, f.NewID, "t")
	if why != "" {
		return why
	}
	t := clone(d.Tracks[i])
	t.ID, t.Name = id, trimTo(t.Name+" copy", 80)
	var taken []string
	for _, c := range t.Clips {
		c.ID = d.FreshID("c", append(taken, id)...)
		taken = append(taken, c.ID)
	}
	d.Tracks = slices.Insert(d.Tracks, i+1, t)
	return ""
}

// ClipNew is a clip as clip_add gives it (its id optional; in absent: 0).
type ClipNew struct {
	ID      *string  `json:"id"`
	TakeID  string   `json:"take_id"`
	At      float64  `json:"at"`
	In      *float64 `json:"in"`
	Out     float64  `json:"out"`
	GainDB  *float64 `json:"gain_db"`
	FadeIn  *float64 `json:"fade_in"`
	FadeOut *float64 `json:"fade_out"`
}

func opClipAdd(d *Doc, f fields) string {
	tid, why := trackID(f)
	if why != "" {
		return why
	}
	t := d.track(tid)
	if t == nil {
		return goneTrack
	}
	var n ClipNew
	if err := strict(f.Clip, &n); err != nil {
		return "clip: " + err.Error()
	}
	id, why := freshID(d, n.ID, "c")
	if why != "" {
		return why
	}
	c := &Clip{ID: id, TakeID: n.TakeID, At: n.At, In: ptr(n.In), Out: n.Out, GainDB: nonZero(n.GainDB), FadeIn: nonZero(n.FadeIn),
		FadeOut: nonZero(n.FadeOut)}
	if c.Out <= c.In {
		return "A clip's out is after its in."
	}
	if !fits(t, c.At, c.End()) {
		return t.Name + " is taken there."
	}
	t.Clips = append(t.Clips, c)
	return ""
}

func opClipMove(d *Doc, f fields) string {
	c, t := d.clip(f.ID)
	if c == nil {
		return goneClip
	}
	to := t
	if len(f.Track) > 0 {
		tid, why := trackID(f)
		if why != "" {
			return why
		}
		if to = d.track(tid); to == nil {
			return goneTrack
		}
	}
	end := *f.At + c.Len()
	if !fits(to, *f.At, end, c.ID) {
		return to.Name + " is taken there."
	}
	c.At = *f.At
	if to != t {
		t.Clips = slices.DeleteFunc(t.Clips, func(x *Clip) bool { return x.ID == c.ID })
		to.Clips = append(to.Clips, c)
	}
	return ""
}

// opClipTrim moves a clip's in (its head: the sound stays where it plays) or its out (its tail); a stretched clip's
// edges move by the take's seconds × its ratio.
func opClipTrim(d *Doc, f fields) string {
	c, t := d.clip(f.ID)
	if c == nil {
		return goneClip
	}
	in, out := c.In, c.Out
	if f.In != nil {
		in = *f.In
	}
	if f.Out != nil {
		out = *f.Out
	}
	r := c.Ratio()
	at := c.At + (in-c.In)*r
	switch {
	case out-in < 0.01:
		return "A clip's out is after its in."
	case at < -gap:
		return "A clip can't start before 0:00."
	case !fits(t, at, at+(out-in)*r, c.ID):
		return t.Name + " is taken there."
	}
	c.At, c.In, c.Out = max(at, 0), in, out
	fitFades(c)
	return ""
}

// fitFades takes off the fades (both) and the crossfade that no longer fit a clip made shorter (a trim, a stretch).
func fitFades(c *Clip) {
	if ptr(c.FadeIn)+ptr(c.FadeOut) > c.Len() {
		c.FadeIn, c.FadeOut = nil, nil
	}
	if c.Crossfade != nil && *c.Crossfade > c.Len() {
		c.Crossfade = nil
	}
}

func opClip(d *Doc, f fields) string {
	c, t := d.clip(f.ID)
	if c == nil {
		return goneClip
	}
	was := c.End()
	why := applySet(f.Set, map[string]setter{"stretch": func(v json.RawMessage, null bool) error { // API 1.174
		if null {
			c.Stretch = nil
			return nil
		}
		var p struct {
			Ratio     *float64 `json:"ratio"`
			Semitones *float64 `json:"semitones"`
			Formants  *bool    `json:"formants"`
		}
		if err := strict(v, &p); err != nil {
			return err
		}
		s := Stretch{Ratio: 1, Formants: t.Stem != nil && *t.Stem == "vocals" || f.voice != nil && f.voice(c.TakeID)}
		if c.Stretch != nil {
			s = *c.Stretch
		}
		if p.Ratio != nil {
			s.Ratio = *p.Ratio
		}
		if p.Semitones != nil {
			s.Semitones = *p.Semitones
		}
		if p.Formants != nil {
			s.Formants = *p.Formants
		}
		if !in(s.Ratio, 0.5, 2) || !in(s.Semitones, -12, 12) {
			return fmt.Errorf("ratio is 0.5 to 2, semitones -12 to 12")
		}
		c.Stretch = &s
		normStretch(c)
		fitFades(c) // a shorter clip keeps no fade longer than it, as a trim
		return nil
	}, "gain_db": opt(&c.GainDB, true), "fade_in": opt(&c.FadeIn, true),
		"fade_out": opt(&c.FadeOut, true), "crossfade": opt(&c.Crossfade, true), // API 1.155: crossfade, take_id
		"take_id": func(v json.RawMessage, null bool) error { // a version of its take: studio checks (Mix.versions)
			if err := val(&c.TakeID)(v, null); err != nil {
				return err
			}
			if !uuidPattern.MatchString(c.TakeID) {
				return fmt.Errorf("a take's UUID")
			}
			return nil
		}})
	if why == "" && c.End() > was+gap && !fits(t, c.At, c.End(), c.ID) { // a longer stretch runs into the next clip
		return t.Name + " is taken there."
	}
	return why
}

func opClipSplit(d *Doc, f fields) string {
	c, t := d.clip(f.ID)
	if c == nil {
		return goneClip
	}
	at := *f.At
	if at < c.At+0.01 || at > c.End()-0.01 {
		return "Split inside the clip."
	}
	id, why := freshID(d, f.NewID, "c")
	if why != "" {
		return why
	}
	// a stretched clip (API 1.174) is cut in its take at in + (at − its at) ÷ ratio, kept to the millisecond; the
	// second starts where the first then ends
	r := c.Ratio()
	cut := round(c.In + (at-c.At)/r)
	second := clone(c)
	second.ID, second.At, second.In, second.FadeIn = id, c.At+(cut-c.In)*r, cut, nil
	c.Out, c.FadeOut, c.Crossfade = cut, nil, nil // its crossfade (API 1.155) stays on the second
	t.Clips = append(t.Clips, second)
	if ptr(c.FadeIn) > c.Len() {
		c.FadeIn = nil
	}
	if ptr(second.FadeOut) > second.Len() {
		second.FadeOut = nil
	}
	return ""
}

func opClipDuplicate(d *Doc, f fields) string {
	c, t := d.clip(f.ID)
	if c == nil {
		return goneClip
	}
	id, why := freshID(d, f.NewID, "c")
	if why != "" {
		return why
	}
	copied := clone(c)
	copied.ID, copied.At = id, c.End()
	if !fits(t, copied.At, copied.End()) {
		return "No room after it on " + t.Name + "."
	}
	t.Clips = append(t.Clips, copied)
	return ""
}

func opClipDelete(d *Doc, f fields) string {
	for _, id := range f.IDs {
		c, t := d.clip(id)
		if c == nil {
			return goneClip
		}
		t.Clips = slices.DeleteFunc(t.Clips, func(x *Clip) bool { return x.ID == id })
	}
	return ""
}

// opEffect sets a track's or group's effect (compressor, delay, limiter): the fields given over what it has (a new one
// starts from its defaults); null takes it off (Reset).
func opEffect(d *Doc, f fields) string {
	id, why := trackID(f)
	if why != "" {
		return why
	}
	s := d.strip(id)
	if s == nil {
		return goneTrack
	}
	null := string(bytes.TrimSpace(f.Set)) == "null"
	switch f.Op {
	case "compressor":
		if s.comp == nil {
			return s.name + " has no compressor."
		}
		if null {
			*s.comp = nil
			return ""
		}
		c := orNew(*s.comp, newCompressor)
		*s.comp = c
		return applySet(f.Set, map[string]setter{"on": val(&c.On), "threshold_db": val(&c.ThresholdDB), "ratio": val(&c.Ratio),
			"makeup_db": val(&c.MakeupDB), "key": opt(&c.Key, false)}) // API 1.174: a sidechain (Check: its rules)
	case "delay":
		if s.delay == nil {
			return s.name + " has no delay."
		}
		if null {
			*s.delay = nil
			return ""
		}
		g := orNew(*s.delay, newDelay)
		*s.delay = g
		return applySet(f.Set, map[string]setter{"on": val(&g.On), "feedback": val(&g.Feedback), "mix": val(&g.Mix),
			"ping_pong": val(&g.PingPong),
			"time_ms": func(v json.RawMessage, null bool) error { // a time unsyncs it
				g.Note = nil
				return opt(&g.TimeMS, false)(v, null)
			},
			"note": func(v json.RawMessage, null bool) error { // a note syncs it
				g.TimeMS = nil
				return opt(&g.Note, false)(v, null)
			}})
	}
	if s.lim == nil { // limiter
		return s.name + " has no limiter."
	}
	if null {
		*s.lim = nil
		return ""
	}
	l := orNew(*s.lim, newLimiter)
	*s.lim = l
	return limiterSet(l, f.Set)
}

func limiterSet(l *Limiter, raw json.RawMessage) string {
	return applySet(raw, map[string]setter{"on": val(&l.On), "ceiling_db": val(&l.CeilingDB), "release_ms": val(&l.ReleaseMS)})
}

// opEQ sets an 8-band EQ (a track's, group's, FX bus's or the master's): set {on} (null takes it off), reset (the new
// EQ's bands), one band's fields over what it has (band, band_set); an EQ absent starts as a new one.
func opEQ(d *Doc, f fields) string {
	id, why := trackID(f)
	if why != "" {
		return why
	}
	s := d.strip(id)
	if s == nil {
		return goneTrack
	}
	if string(bytes.TrimSpace(f.Set)) == "null" {
		*s.eq = nil
		return ""
	}
	e := orNew(*s.eq, newEQ)
	*s.eq = e
	if f.Reset != nil && *f.Reset {
		e.Bands = NewBands()
	}
	if len(f.Set) > 0 {
		if why := applySet(f.Set, map[string]setter{"on": val(&e.On)}); why != "" {
			return why
		}
	}
	if f.Band == nil {
		return ""
	}
	b := &e.Bands[*f.Band-1]
	why = applySet(f.BandSet, map[string]setter{"type": val(&b.Type), "hz": val(&b.Hz), "db": val(&b.DB), "q": val(&b.Q),
		"on": val(&b.On), "slope": val(&b.Slope)})
	if b.Slope == 12 {
		b.Slope = 0 // 12 is the default: stored absent
	}
	return strings.Replace(why, "set", "band_set", 1)
}

// strip is what an op on id edits: a track's, a group's or an FX bus's strip, or the master's (its EQ); nil: gone.
// A field nil is one that strip lacks (an FX bus has no compressor, delay, limiter or sends; the master only its EQ).
type strip struct {
	name, kind string // kind: track, group, fx, master
	eq         **EQ
	comp       **Compressor
	delay      **Delay
	lim        **Limiter
	sends      *map[string]*Send
	auto       *map[string][]Point
}

func (d *Doc) strip(id string) *strip {
	if t := d.track(id); t != nil {
		return &strip{t.Name, "track", &t.EQ, &t.Compressor, &t.Delay, &t.Limiter, &t.Sends, &t.Automation}
	}
	if b := d.bus(id); b != nil {
		s := &strip{name: b.Name, kind: b.Kind, eq: &b.EQ, auto: &b.Automation}
		if b.Kind == "group" {
			s.comp, s.delay, s.lim, s.sends = &b.Compressor, &b.Delay, &b.Limiter, &b.Sends
		}
		return s
	}
	if id == MasterID {
		return &strip{name: "Master", kind: "master", eq: &d.Master.EQ}
	}
	return nil
}

func opAutomation(d *Doc, f fields) string {
	id, why := trackID(f)
	if why != "" {
		return why
	}
	s := d.strip(id)
	if s == nil {
		return goneTrack
	}
	if s.auto == nil {
		return "The master has no lanes."
	}
	var points []Point
	if err := strict(f.Points, &points); err != nil {
		return "points: " + err.Error()
	}
	if len(points) > 0 {
		if _, why := d.laneRange(id, f.Lane); why != "" {
			return why
		}
	}
	if *s.auto == nil {
		*s.auto = map[string][]Point{}
	}
	(*s.auto)[f.Lane] = points // none (or null) clears the lane; tidy drops it
	return ""
}

func opMaster(d *Doc, f fields) string {
	m := &d.Master
	return applySet(f.Set, map[string]setter{
		"gain_db": val(&m.GainDB),
		"lufs":    opt(&m.LUFS, false),
		"limiter": func(v json.RawMessage, null bool) error {
			if null {
				m.Limiter = nil
				return nil
			}
			m.Limiter = orNew(m.Limiter, newLimiter)
			if why := limiterSet(m.Limiter, v); why != "" {
				return fmt.Errorf("%s", why)
			}
			return nil
		},
		"reference": func(v json.RawMessage, null bool) error {
			if null {
				m.Reference = nil
				return nil
			}
			r := orNew(m.Reference, func() *Reference { return &Reference{Strength: 70, Match: true} })
			if why := applySet(v, map[string]setter{"take_id": val(&r.TakeID), "strength": val(&r.Strength),
				"match": val(&r.Match)}); why != "" {
				return fmt.Errorf("%s", why)
			}
			if r.TakeID == "" {
				return fmt.Errorf("take_id is required")
			}
			m.Reference = r
			return nil
		},
	})
}

// SectionNew is a section as section_add gives it (its id optional).
type SectionNew struct {
	ID   *string `json:"id"`
	Name string  `json:"name"`
	At   float64 `json:"at"`
}

func opSectionAdd(d *Doc, f fields) string {
	var n SectionNew
	if err := strict(f.Section, &n); err != nil {
		return "section: " + err.Error()
	}
	id, why := freshID(d, n.ID, "s")
	if why != "" {
		return why
	}
	if slices.ContainsFunc(d.Sections, func(s Section) bool { return round(s.At) == round(n.At) }) {
		return "A section starts there already."
	}
	d.Sections = append(d.Sections, Section{ID: id, Name: strings.TrimSpace(n.Name), At: n.At})
	return ""
}

func opSection(d *Doc, f fields) string {
	i := slices.IndexFunc(d.Sections, func(s Section) bool { return s.ID == f.ID })
	if i < 0 {
		return goneSection
	}
	s := &d.Sections[i]
	return applySet(f.Set, map[string]setter{"name": func(v json.RawMessage, null bool) error {
		err := val(&s.Name)(v, null)
		s.Name = strings.TrimSpace(s.Name)
		return err
	}, "at": val(&s.At)})
}

func opSectionDelete(d *Doc, f fields) string {
	n := len(d.Sections)
	d.Sections = slices.DeleteFunc(d.Sections, func(s Section) bool { return s.ID == f.ID })
	if len(d.Sections) == n {
		return goneSection
	}
	return ""
}

func opMix(d *Doc, f fields) string {
	return applySet(f.Set, map[string]setter{"bpm": opt(&d.BPM, false)})
}

// orNew is p, else a fresh one.
func orNew[T any](p *T, fresh func() *T) *T {
	if p == nil {
		return fresh()
	}
	return p
}

func nonZero(p *float64) *float64 {
	if p == nil || *p == 0 {
		return nil
	}
	return p
}

func trimTo(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func clone[T any](v *T) *T {
	data, _ := json.Marshal(v)
	out := new(T)
	_ = json.Unmarshal(data, out)
	return out
}
