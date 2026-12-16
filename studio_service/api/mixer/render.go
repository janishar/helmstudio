package mixer

import (
	"cmp"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
)

// The offline render of a mix (contracts/README.md "Mixer: render", API 1.149; plan 64 phase 5 and its "Render
// mapping"): one ffmpeg filter graph per output file, built here and run by the runner as a media job of kind mix.
// Every effect maps to one ffmpeg filter the web engine matches (plan 64, Render mapping).

// SampleRate is every render's rate: stereo, 16-bit WAV.
const SampleRate = 48000

// Render modes: mix (the tracks, buses and the master fader), master (plus the reference match, the loudness target and
// the limiters), stems (each ungrouped track and top-level group alone, in one ZIP), send (the stems as takes, then a
// sequence), takes (API 1.154, Send to Magic: send's stems as takes, no sequence).
var RenderModes = []string{"mix", "master", "stems", "send", "takes"}

// perTrack is a mode that renders each stem alone.
func perTrack(mode string) bool { return mode == "stems" || mode == "send" || mode == "takes" }

// MaxTail is the longest ring-out a render adds after the last clip (reverb and delay tails).
const MaxTail = 10.0

// Reverb rooms: the bus's impulse decays by 60 dB over Decay seconds after PreDelay of silence.
var Rooms = map[string]struct{ Decay, PreDelay float64 }{"room": {0.8, 0.005}, "plate": {1.6, 0}, "hall": {2.5, 0.02}}

// MaxTaps is the most echoes one delay renders (a feedback that would ring longer is cut there).
const MaxTaps = 32

// MaxEcho is the latest echo, seconds: aecho refuses a delay over 90 000 ms.
const MaxEcho = 90.0

// Render is a mix job's plan (cmd.media.job `mix`).
type Render struct {
	Seconds    float64   `json:"seconds"`
	SampleRate int       `json:"sample_rate"`
	Outputs    []Output  `json:"outputs"`
	Loudness   *Loudness `json:"loudness,omitempty"`
	Match      *Match    `json:"match,omitempty"`
}

// Output is one file the job writes: name "mix" or a track id, and its ffmpeg arguments ({in:n}, {out}; a master's
// filter graph holds {match} and {loudness}, which the runner fills: README, Mixer: render).
type Output struct {
	Name string   `json:"name"`
	Args []string `json:"args"`
}

// Loudness is a master's two-pass target: LUFS nil is the reference's integrated loudness.
type Loudness struct {
	LUFS *float64 `json:"lufs"`
}

// Match is a master's reference match: the input index of the reference take and the strength 0-1.
type Match struct {
	Reference int     `json:"reference"`
	Strength  float64 `json:"strength"`
}

// RenderOptions are a render's choices: its mode, a master's target (nil: the document's, or the reference's
// loudness when it matches), and each take's index in the job's inputs.
type RenderOptions struct {
	Mode string
	LUFS *float64
	// NoTarget: a master with no loudness step (as mixed; the reference match and limiters kept)
	NoTarget bool
	Inputs   map[string]int
	// Versions are each stretched clip's ready stretch version, by clip id (API 1.174): the take it reads (in Inputs)
	Versions map[string]string
}

// Rendered are the tracks a render of mode plays: a mix or master the audible ones, stems and send every one not
// muted or off (nor a group it goes through); each with at least one clip.
func (d Doc) Rendered(mode string) []int {
	var out []int
	for i, t := range d.Tracks {
		if len(t.Clips) > 0 && (perTrack(mode) && d.unmuted(t) || d.Audible(t)) {
			out = append(out, i)
		}
	}
	return out
}

// unmuted is whether t is not muted or off, nor a group it goes through (solo aside: stems and send).
func (d Doc) unmuted(t *Track) bool {
	return !t.Mute && !t.Off && !slices.ContainsFunc(d.Chain(t.Out), func(g *Bus) bool { return g.Mute || g.Off })
}

// Stems are what stems and send write, a file each, in track order (API 1.158): each ungrouped track and each
// top-level group (its tracks and child groups in it), with the tracks of each.
func (d Doc) Stems() []Stem {
	var out []Stem
	for _, i := range d.Rendered("stems") {
		t := d.Tracks[i]
		id, name := t.ID, t.Name
		if chain := d.Chain(t.Out); len(chain) > 0 {
			id, name = chain[len(chain)-1].ID, chain[len(chain)-1].Name
		}
		k := slices.IndexFunc(out, func(s Stem) bool { return s.ID == id })
		if k < 0 {
			out, k = append(out, Stem{ID: id, Name: name}), len(out)
		}
		out[k].Tracks = append(out[k].Tracks, i)
	}
	return out
}

// Stem is one stems or send file: an ungrouped track or a top-level group, and the tracks in it.
type Stem struct {
	ID, Name string
	Tracks   []int
}

// BuildRender plans the render of d in opts.Mode. Refusals are in the mixer's words (a 422).
func BuildRender(d Doc, opts RenderOptions) (Render, error) {
	if !slices.Contains(RenderModes, opts.Mode) {
		return Render{}, errors.New("mode is mix, master, stems, send or takes")
	}
	tracks := d.Rendered(opts.Mode)
	if len(tracks) == 0 {
		return Render{}, errors.New("Nothing plays: add a clip, or unmute a track.")
	}
	for _, i := range d.Reads(opts.Mode) { // API 1.174 (studio answers 409 first)
		for k, c := range d.Tracks[i].Clips {
			if c.Stretch != nil && opts.Versions[c.ID] == "" {
				return Render{}, fmt.Errorf("Still stretching %s.", ClipName(d.Tracks[i], k))
			}
		}
	}
	seconds := round(d.Duration() + min(d.tail(tracks), MaxTail))
	r := Render{Seconds: seconds, SampleRate: SampleRate}
	total := int(math.Round(seconds * SampleRate))
	if perTrack(opts.Mode) {
		for _, s := range d.Stems() {
			g := newGraph(opts)
			outs := g.mixdown(d, s.Tracks, total)
			if len(outs) == 1 {
				g.add("[%s]atrim=end_sample=%d[out]", outs[0], total)
			} else {
				g.add("[%s]%s,atrim=end_sample=%d[out]", strings.Join(outs, "]["), sum(len(outs)), total)
			}
			r.Outputs = append(r.Outputs, Output{Name: s.ID, Args: g.args()})
		}
		return r, nil
	}
	g := newGraph(opts)
	outs := g.mixdown(d, tracks, total)
	m := d.Master
	steps := append([]string{sum(len(outs))}, eqSteps(m.EQ)...)
	if m.GainDB != 0 {
		steps = append(steps, "volume="+db(m.GainDB))
	}
	if opts.Mode == "master" {
		if ref := m.Reference; ref != nil && ref.Match {
			idx, ok := opts.Inputs[ref.TakeID]
			if !ok {
				return Render{}, errors.New("The reference take is gone.")
			}
			r.Match = &Match{Reference: idx, Strength: num3(ref.Strength / 100)}
			steps = append(steps, "{match}")
		}
		target := m.LUFS
		if opts.LUFS != nil {
			target = opts.LUFS
		}
		if !opts.NoTarget && (target != nil || r.Match != nil) {
			r.Loudness = &Loudness{LUFS: target}
			steps = append(steps, "{loudness}")
		}
		if l := m.Limiter; l != nil && l.On {
			steps = append(steps, limiter(l))
		}
		// the master's last stage: -1 dB, whatever came before (plan 64: alimiter -1 dBTP)
		steps = append(steps, limiter(&Limiter{On: true, CeilingDB: -1, ReleaseMS: 50}))
	}
	steps = append(steps, fmt.Sprintf("atrim=end_sample=%d", total)) // last: a limiter's look-ahead adds its latency at the end
	g.add("[%s]%s[out]", strings.Join(outs, "]["), strings.Join(steps, ","))
	r.Outputs = []Output{{Name: "mix", Args: g.args()}}
	return r, nil
}

// played are what the tracks (indices) play through: their groups (each that one of them goes through) and the FX
// buses their sends or their groups' reach, each passing sound (BusAudible); in bus order.
func (d Doc) played(tracks []int) (groups, fx []*Bus) {
	in := map[string]bool{}
	for _, i := range tracks {
		for _, g := range d.Chain(d.Tracks[i].Out) {
			in[g.ID] = true
		}
	}
	sends := func(m map[string]*Send) {
		for id, s := range m {
			if s != nil && s.On {
				in[id] = true
			}
		}
	}
	for _, i := range tracks {
		sends(d.Tracks[i].Sends)
	}
	for _, b := range d.Buses {
		if b.Kind == "group" && in[b.ID] {
			sends(b.Sends)
		}
	}
	for _, b := range d.Buses {
		if !in[b.ID] || !d.BusAudible(b) {
			continue
		}
		if b.Kind == "group" {
			groups = append(groups, b)
		} else {
			fx = append(fx, b)
		}
	}
	return groups, fx
}

// tail is how long the tracks ring after the last clip: the delays of the tracks and groups that play, each FX bus's
// ring-out (a reverb's room decay × size and pre-delay; a delay's last echo; a chorus's 30 ms).
func (d Doc) tail(tracks []int) float64 {
	out := 0.0
	delay := func(g *Delay) {
		if g != nil && g.On {
			step, decays := d.echoes(g)
			out = max(out, step*float64(len(decays)))
		}
	}
	for _, i := range tracks {
		delay(d.Tracks[i].Delay)
	}
	groups, fx := d.played(tracks)
	for _, b := range groups {
		delay(b.Delay)
	}
	for _, b := range fx {
		lane := func(name string, v float64) float64 { // the highest an effect lane goes, or v
			if l := b.Automation["fx:"+name]; len(l) > 0 {
				_, v = span(l)
			}
			return v
		}
		switch e := b.Effect; e.Type {
		case "reverb":
			room := Rooms[*e.Room]
			out = max(out, room.Decay*lane("size", *e.Size)/100+room.PreDelay)
		case "delay":
			dl := e.delay()
			if l := b.Automation["fx:time"]; len(l) > 0 {
				_, hi := span(l)
				dl.TimeMS = &hi
			}
			dl.Feedback = lane("feedback", dl.Feedback)
			delay(dl)
		default:
			out = max(out, 0.03)
		}
	}
	return out
}

// delay is a delay bus's effect as a delay at full wet (its echoes).
func (e *Effect) delay() *Delay {
	return &Delay{On: true, TimeMS: e.TimeMS, Note: e.Note, Feedback: *e.Feedback, Mix: 100, PingPong: *e.PingPong}
}

// echoes are a delay's step in seconds and each echo's level: the first at full, each next one × feedback, down to
// -60 dB, at most MaxTaps, none later than MaxEcho.
func (d Doc) echoes(g *Delay) (float64, []float64) {
	step := 0.0
	if g.TimeMS != nil {
		step = *g.TimeMS / 1000
	} else {
		bpm := 120.0
		if d.BPM != nil {
			bpm = *d.BPM
		}
		step = 60 / bpm * map[string]float64{"1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25}[*g.Note]
	}
	fb := g.Feedback / 100
	decays := []float64{1}
	for len(decays) < MaxTaps && fb > 0 && decays[len(decays)-1]*fb >= 0.001 && float64(len(decays)+1)*step <= MaxEcho {
		decays = append(decays, decays[len(decays)-1]*fb)
	}
	return step, decays
}

// graph is one ffmpeg run being built: its inputs (job input index, in -i order) and its filter chains; the stretched
// clips' versions; the keys (API 1.174): a keyed strip's key label by its prefix ("" a key that is silent), a key
// source's tap labels by its prefix.
type graph struct {
	jobInputs map[string]int
	versions  map[string]string
	inputs    []int
	chains    []string
	keyIn     map[string]string
	keyOut    map[string][]string
}

func newGraph(opts RenderOptions) *graph {
	return &graph{jobInputs: opts.Inputs, versions: opts.Versions, keyIn: map[string]string{}, keyOut: map[string][]string{}}
}

func (g *graph) add(format string, a ...any) { g.chains = append(g.chains, fmt.Sprintf(format, a...)) }

// input is take's stream label in this run, adding it as an input the first time.
func (g *graph) input(take string) string {
	n := g.jobInputs[take]
	i := slices.Index(g.inputs, n)
	if i < 0 {
		i = len(g.inputs)
		g.inputs = append(g.inputs, n)
	}
	return strconv.Itoa(i) + ":a:0"
}

func (g *graph) args() []string {
	args := []string{"-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-nostats"}
	for _, n := range g.inputs {
		args = append(args, "-i", "{in:"+strconv.Itoa(n)+"}")
	}
	return append(args, "-filter_complex", strings.Join(g.chains, ";"), "-map", "[out]", "-map_metadata", "-1",
		"-c:a", "pcm_s16le", "-ar", strconv.Itoa(SampleRate), "-ac", "2", "-f", "wav", "{out}")
}

// mixdown adds the tracks (indices), the groups they go through (children before parents) and the FX buses they
// reach: the labels to sum on top, the top-level tracks' and groups' outputs, then each FX return.
func (g *graph) mixdown(d Doc, tracks []int, total int) []string {
	groups, fx := d.played(tracks)
	xt, xg := d.keyExtras(tracks, groups)
	g.keys(d, append(slices.Clone(tracks), xt...), append(slices.Clone(groups), xg...))
	live := map[string]bool{}
	for _, b := range fx {
		live[b.ID] = true
	}
	var top []string
	ins := map[string][]string{}   // a group's inputs
	sends := map[string][]string{} // an FX bus's sends
	route := func(out *string, label string, s map[string]string) {
		if out == nil {
			top = append(top, label)
		} else {
			ins[*out] = append(ins[*out], label)
		}
		for _, b := range fx {
			if l, ok := s[b.ID]; ok {
				sends[b.ID] = append(sends[b.ID], l)
			}
		}
	}
	for _, i := range tracks {
		out, s := g.track(d, i, total, live)
		route(d.Tracks[i].Out, out, s)
	}
	// children first: the deepest groups, then up (a group's out is a parent)
	depth := func(b *Bus) int { return len(d.Chain(b.Out)) }
	order := slices.Clone(groups)
	slices.SortStableFunc(order, func(a, b *Bus) int { return depth(b) - depth(a) })
	for _, b := range order {
		j := slices.Index(d.Buses, b)
		out, s := g.strip(d, "g"+strconv.Itoa(j), ins[b.ID], []string{sum(len(ins[b.ID]))}, b.chain(), live)
		route(b.Out, out, s)
	}
	for k, b := range fx {
		top = append(top, g.fxReturn(d, b, k, sends[b.ID]))
	}
	g.unheard(d, xt, xg, total)
	return top
}

// keys labels the keys of what the graph builds (tracks, groups): each keyed compressor that is on takes the next tap
// of its source, <source prefix>y<n>, in document order; a source that is silent keys nothing ("").
func (g *graph) keys(d Doc, tracks []int, groups []*Bus) {
	built := map[string]bool{}
	for _, i := range tracks {
		built[d.Tracks[i].ID] = true
	}
	for _, b := range groups {
		built[b.ID] = true
	}
	for _, k := range d.keyed() {
		if !built[k.id] || !k.comp.On {
			continue
		}
		p, src := d.prefix(k.id), d.prefix(*k.comp.Key)
		if !d.keySounds(*k.comp.Key) {
			g.keyIn[p] = ""
			continue
		}
		label := src + "y" + strconv.Itoa(len(g.keyOut[src]))
		g.keyIn[p], g.keyOut[src] = label, append(g.keyOut[src], label)
	}
}

// unheard builds the key sources the graph does not play (keyExtras): their strips with no sends, each one's output
// into its group when that is built here for a key too, else to anullsink.
func (g *graph) unheard(d Doc, tracks []int, groups []*Bus, total int) {
	ins := map[string][]string{}
	route := func(out *string, label string) {
		if out != nil && slices.ContainsFunc(groups, func(b *Bus) bool { return b.ID == *out }) {
			ins[*out] = append(ins[*out], label)
		} else {
			g.add("[%s]anullsink", label)
		}
	}
	for _, i := range tracks {
		out, _ := g.track(d, i, total, nil)
		route(d.Tracks[i].Out, out)
	}
	depth := func(b *Bus) int { return len(d.Chain(b.Out)) }
	order := slices.Clone(groups)
	slices.SortStableFunc(order, func(a, b *Bus) int { return depth(b) - depth(a) })
	for _, b := range order {
		out, _ := g.strip(d, d.prefix(b.ID), ins[b.ID], []string{sum(len(ins[b.ID]))}, b.chain(), nil)
		route(b.Out, out)
	}
}

// chainOf is a strip's settings as the render reads them: a track's or a group's.
type chainOf struct {
	eq     *EQ
	comp   *Compressor
	delay  *Delay
	lim    *Limiter
	gainDB float64
	pan    float64
	sends  map[string]*Send
	lanes  map[string][]Point
}

func (b *Bus) chain() chainOf {
	return chainOf{b.EQ, b.Compressor, b.Delay, b.Limiter, b.GainDB, b.Pan, b.Sends, b.Automation}
}

// track adds track i's clips and strip, padded to total samples: its output label and its sends' labels by FX bus
// (only to live ones).
func (g *graph) track(d Doc, i, total int, live map[string]bool) (string, map[string]string) {
	t := d.Tracks[i]
	p := "t" + strconv.Itoa(i)
	var clips []string
	for k, c := range t.Clips {
		// API 1.155: a crossfade widens the clip by half of it at that edge, equal power (qsin) over all of it; while
		// it plays the clip's own fade there does not
		// API 1.174: a stretched clip reads its stretch version, its in and out × its ratio (the crossfades in mix seconds)
		xin, xout := Xfades(t, k)
		take, r := c.TakeID, c.Ratio()
		if c.Stretch != nil {
			take = g.versions[c.ID]
		}
		from, to := c.In*r-xin/2, c.Out*r+xout/2
		steps := []string{fmt.Sprintf("[%s]atrim=start=%s:end=%s", g.input(take), num(from), num(to)), "asetpts=PTS-STARTPTS",
			"aresample=" + strconv.Itoa(SampleRate), "aformat=sample_fmts=fltp:channel_layouts=stereo"}
		if c.GainDB != nil && *c.GainDB != 0 {
			steps = append(steps, "volume="+db(*c.GainDB))
		}
		if xin > 0 {
			steps = append(steps, "afade=t=in:st=0:d="+num(xin)+":curve=qsin")
		} else if f := ptr(c.FadeIn); f > 0 {
			steps = append(steps, "afade=t=in:st=0:d="+num(f)+":curve=tri")
		}
		if xout > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=qsin", num(to-from-xout), num(xout)))
		} else if f := ptr(c.FadeOut); f > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=tri", num(c.Len()-f), num(f)))
		}
		if at := int(math.Round((c.At - xin/2) * SampleRate)); at > 0 {
			steps = append(steps, fmt.Sprintf("adelay=delays=%dS:all=1", at))
		}
		label := fmt.Sprintf("%sc%d", p, k)
		g.add("%s[%s]", strings.Join(steps, ","), label)
		clips = append(clips, label)
	}
	steps := []string{fmt.Sprintf("apad=whole_len=%d", total)}
	if len(clips) > 1 {
		steps = slices.Insert(steps, 0, sum(len(clips)))
	}
	return g.strip(d, p, clips, steps,
		chainOf{t.EQ, t.Compressor, t.Delay, t.Limiter, t.GainDB, t.Pan, t.Sends, t.Automation}, live)
}

// strip adds a strip on ins (steps first: the clips summed and padded, or a group's inputs summed): EQ, compressor,
// delay, limiter, the pre sends, fader (or volume lane), pan (or pan lane), the post sends. Its output label and its
// sends' labels by FX bus; labels start with p.
func (g *graph) strip(d Doc, p string, ins, steps []string, c chainOf, live map[string]bool) (string, map[string]string) {
	steps = append(steps, eqSteps(c.eq)...)
	if cm := c.comp; cm != nil && cm.On {
		law := fmt.Sprintf("threshold=%s:ratio=%s:attack=3:release=250:makeup=%s:knee=8:link=maximum:detection=peak",
			num(max(lin(cm.ThresholdDB), 0.000976563)), num(cm.Ratio), num(lin(cm.MakeupDB)))
		// API 1.174: a key from another strip's tap (sidechaincompress: two inputs, the chain split around it); a key
		// that is silent leaves only the makeup
		switch key, keyed := g.keyIn[p]; {
		case !keyed:
			steps = append(steps, "acompressor="+law)
		case key == "":
			if cm.MakeupDB != 0 {
				steps = append(steps, "volume="+db(cm.MakeupDB))
			}
		default:
			g.add("[%s]%s[%sz]", strings.Join(ins, "]["), strings.Join(steps, ","), p)
			ins, steps = []string{p + "z", key}, []string{"sidechaincompress=" + law}
		}
	}
	cur := p + "s"
	g.add("[%s]%s[%s]", strings.Join(ins, "]["), strings.Join(steps, ","), cur)
	if dl := c.delay; dl != nil && dl.On {
		cur = g.delay(d, p, cur, dl, c.lanes["delay"])
	}
	var pre, post []string // FX bus ids, in bus order
	for _, b := range d.Buses {
		if s := c.sends[b.ID]; s != nil && s.On && live[b.ID] {
			if s.Pre {
				pre = append(pre, b.ID)
			} else {
				post = append(post, b.ID)
			}
		}
	}
	sends := map[string]string{}
	level := func(from, to, id string) {
		v := "volume=" + db(c.sends[id].SendDB)
		if lane := c.lanes["send:"+id]; len(lane) > 0 {
			v = fmt.Sprintf("volume=eval=frame:volume='pow(10,(%s)/20)'", laneExpr(lane))
		}
		g.add("[%s]%s[%s]", from, v, to)
		sends[id] = to
	}
	steps = nil
	if l := c.lim; l != nil && l.On {
		steps = append(steps, limiter(l))
	}
	if len(pre)+len(g.keyOut[p]) > 0 { // a pre-fader send or (API 1.174) key: after the limiter, before the fader, its lane and the pan
		labels := []string{p + "m"}
		for k := range pre {
			labels = append(labels, fmt.Sprintf("%sk%d", p, k))
		}
		labels = append(labels, g.keyOut[p]...)
		g.add("[%s]%s[%s]", cur, strings.Join(append(steps, fmt.Sprintf("asplit=%d", len(labels))), ","), strings.Join(labels, "]["))
		for k, id := range pre {
			level(labels[k+1], fmt.Sprintf("%sh%d", p, k), id)
		}
		cur, steps = p+"m", nil
	}
	if lane := c.lanes["volume"]; len(lane) > 0 {
		steps = append(steps, fmt.Sprintf("volume=eval=frame:volume='pow(10,(%s)/20)'", laneExpr(lane)))
	} else if c.gainDB != 0 {
		steps = append(steps, "volume="+db(c.gainDB))
	}
	if lane := c.lanes["pan"]; len(lane) > 0 {
		if len(steps) > 0 {
			g.add("[%s]%s[%sf]", cur, strings.Join(steps, ","), p)
			cur, steps = p+"f", nil
		}
		cur = g.pan(p, cur, "("+laneExpr(lane)+")/100")
	} else if a, b, cc, e := panGains(c.pan / 100); c.pan != 0 {
		steps = append(steps, fmt.Sprintf("pan=stereo|c0=%s*c0+%s*c1|c1=%s*c0+%s*c1", num(a), num(b), num(e), num(cc)))
	}
	if len(steps) == 0 {
		steps = []string{"anull"}
	}
	if len(post) == 0 {
		g.add("[%s]%s[%so]", cur, strings.Join(steps, ","), p)
		return p + "o", sends
	}
	// post sends after the pan, as the one reverb send before API 1.158: the first [<p>r] → [<p>v], then rs1 → v1 …
	// (not r1, r2: pan's own [<p>r2])
	labels := []string{p + "o"}
	for k := range post {
		l := p + "r"
		if k > 0 {
			l += "s" + strconv.Itoa(k)
		}
		labels = append(labels, l)
	}
	g.add("[%s]%s,asplit=%d[%s]", cur, strings.Join(steps, ","), len(labels), strings.Join(labels, "]["))
	for k, id := range post {
		level(labels[k+1], p+"v"+suffix(k), id)
	}
	return p + "o", sends
}

// suffix is k as a label's suffix: none for the first, then 1, 2 …
func suffix(k int) string {
	if k == 0 {
		return ""
	}
	return strconv.Itoa(k)
}

// eqSteps are an EQ's filters: one RBJ biquad per band that is on (a bell or shelf at 0 dB is none; a 48 dB/oct cut
// four); a shelf at Q 0.707 is slope 1, as the 3-band EQ before API 1.158.
func eqSteps(e *EQ) []string {
	if e == nil || !e.On {
		return nil
	}
	var out []string
	for _, b := range e.Bands {
		if !b.On {
			continue
		}
		w := "t=q:w=" + num(b.Q)
		switch b.Type {
		case "bell", "low_shelf", "high_shelf":
			if b.DB == 0 {
				continue
			}
			kind := map[string]string{"bell": "equalizer", "low_shelf": "lowshelf", "high_shelf": "highshelf"}[b.Type]
			if b.Type != "bell" && b.Q == ShelfQ {
				w = "t=s:w=1"
			}
			out = append(out, fmt.Sprintf("%s=f=%s:%s:g=%s", kind, num(b.Hz), w, num(b.DB)))
		case "low_cut", "high_cut":
			kind := map[string]string{"low_cut": "highpass", "high_cut": "lowpass"}[b.Type]
			if b.Slope == 48 { // four in series: three Butterworth, the band's Q on the last
				for range 3 {
					out = append(out, fmt.Sprintf("%s=f=%s:p=2:t=q:w=%s", kind, num(b.Hz), num(ShelfQ)))
				}
			}
			out = append(out, fmt.Sprintf("%s=f=%s:p=2:%s", kind, num(b.Hz), w))
		case "notch":
			out = append(out, fmt.Sprintf("bandreject=f=%s:%s", num(b.Hz), w))
		}
	}
	return out
}

// delay adds a delay on cur: the dry part (1 - mix) and the echoes (mix), its lane's mix over time when it has one.
func (g *graph) delay(d Doc, p, cur string, dl *Delay, lane []Point) string {
	mix := num(dl.Mix / 100)
	dry, wet := "volume="+num(1-dl.Mix/100), "volume="+mix
	if len(lane) > 0 {
		m := "(" + laneExpr(lane) + ")/100"
		dry, wet = "volume=eval=frame:volume='1-"+m+"'", "volume=eval=frame:volume='"+m+"'"
	}
	g.add("[%s]asplit=2[%sd][%sw]", cur, p, p)
	g.echo(d, p, p+"w", dl, ","+wet)
	g.add("[%sd]%s[%sy]", p, dry, p)
	g.add("[%sy][%sx]%s[%se]", p, p, sum(2), p)
	return p + "e"
}

// echo adds a delay's echoes of in (then the steps after, ",<filter>" or ""): its label <p>x. Ping-pong sends the
// mono sum's echoes left, right, left.
func (g *graph) echo(d Doc, p, in string, dl *Delay, after string) string {
	step, decays := d.echoes(dl)
	echo := func(from int, every int) string {
		var ds, gs []string
		for k := from; k < len(decays); k += every {
			ds, gs = append(ds, num(step*1000*float64(k+1))), append(gs, num(decays[k]))
		}
		return "aecho=0:1:" + strings.Join(ds, "|") + ":" + strings.Join(gs, "|")
	}
	if dl.PingPong && len(decays) > 1 {
		g.add("[%s]pan=mono|c0=0.5*c0+0.5*c1,asplit=2[%swl][%swr]", in, p, p)
		g.add("[%swl]%s[%sel]", p, echo(0, 2), p)
		g.add("[%swr]%s[%ser]", p, echo(1, 2), p)
		g.add("[%sel][%ser]join=inputs=2:channel_layout=stereo%s[%sx]", p, p, after, p)
	} else {
		g.add("[%s]%s%s[%sx]", in, echo(0, 1), after, p)
	}
	return p + "x"
}

// fxReturn adds FX bus b (the k-th that plays): its sends summed, its effect, EQ and fader; its return's label (the
// first's labels ir, bus and rev, as the one reverb bus before API 1.158).
func (g *graph) fxReturn(d Doc, b *Bus, k int, sends []string) string {
	sfx := suffix(k)
	e := b.Effect
	var sizes []float64     // a reverb's impulses: its size, or a Size lane's lowest and highest
	if e.Type == "reverb" { // its impulse first (as before API 1.158)
		sizes = []float64{*e.Size}
		if lane := b.Automation["fx:size"]; len(lane) > 0 {
			lo, hi := span(lane)
			sizes = []float64{lo}
			if hi > lo {
				sizes = append(sizes, hi)
			}
		}
		room := Rooms[*e.Room]
		for j, size := range sizes {
			decay := room.Decay * size / 100
			pre, dec := num(room.PreDelay), num(decay)
			noise := func(r string) string {
				return fmt.Sprintf("if(lt(t,%s),0,(%s)*exp(-6.907755*(t-%s)/%s))", pre, r, pre, dec)
			}
			g.add("aevalsrc=exprs='%s|%s':s=%d:d=%s[ir%s%s]", noise("2*random(0)-1"), noise("2*random(0)-1+0*random(0)"), SampleRate,
				num(room.PreDelay+decay), sfx, []string{"", "h"}[j])
		}
	}
	in := sends[0]
	if len(sends) > 1 {
		g.add("[%s]%s[bus%s]", strings.Join(sends, "]["), sum(len(sends)), sfx)
		in = "bus" + sfx
	}
	steps := eqSteps(b.EQ)
	if lane := b.Automation["volume"]; len(lane) > 0 {
		steps = append(steps, fmt.Sprintf("volume=eval=frame:volume='pow(10,(%s)/20)'", laneExpr(lane)))
	} else if b.GainDB != 0 {
		steps = append(steps, "volume="+db(b.GainDB))
	}
	after := ""
	if len(steps) > 0 {
		after = "," + strings.Join(steps, ",")
	}
	out, p := "rev"+sfx, "x"+strconv.Itoa(k)
	switch e.Type {
	case "reverb":
		mix := *e.Mix / 100
		if len(b.Automation["fx:size"]) > 0 || len(b.Automation["fx:mix"]) > 0 {
			g.reverbLanes(p, in, sfx, sizes, mix, b.Automation, after, out)
			return out
		}
		if mix >= 1 {
			g.add("[%s][ir%s]afir=irnorm=2:irfmt=input%s[%s]", in, sfx, after, out)
			return out
		}
		g.add("[%s]asplit=2[%sd][%sw]", in, p, p)
		g.add("[%sw][ir%s]afir=irnorm=2:irfmt=input,volume=%s[%sx]", p, sfx, num(mix), p)
		g.add("[%sd]volume=%s[%sy]", p, num(1-mix), p)
		g.add("[%sy][%sx]%s%s[%s]", p, p, sum(2), after, out)
	case "delay":
		x := g.delayLanes(d, p, in, e, b.Automation)
		g.add("[%s]%s[%s]", x, cmp.Or(strings.TrimPrefix(after, ","), "anull"), out)
	default: // chorus: a wet voice a channel, a delay its LFO moves (vibrato), the right's LFO half a cycle on
		if len(b.Automation["fx:rate"]) > 0 || len(b.Automation["fx:depth"]) > 0 {
			g.chorusLanes(p, in, e, b.Automation)
			g.add("[%sa][%sb]join=inputs=2:channel_layout=stereo%s[%s]", p, p, after, out)
			return out
		}
		half := 0.5 / *e.RateHz
		v := fmt.Sprintf("vibrato=f=%s:d=%s", num(*e.RateHz), num(*e.Depth/100))
		g.add("[%s]channelsplit=channel_layout=stereo[%sL][%sR]", in, p, p)
		g.add("[%sL]adelay=delays=20:all=1,%s[%sa]", p, v, p)
		g.add("[%sR]adelay=delays=%s:all=1,%s,atrim=start=%s,asetpts=PTS-STARTPTS[%sb]", p, num(20+half*1000), v, num(half), p)
		g.add("[%sa][%sb]join=inputs=2:channel_layout=stereo%s[%s]", p, p, after, out)
	}
	return out
}

// pan adds a pan that moves (expr: -1 to 1 over t) on cur, Web Audio's StereoPannerNode for a stereo input.
func (g *graph) pan(p, cur, expr string) string {
	at := func(f string) string { return fmt.Sprintf("volume=eval=frame:volume='st(0,%s);%s'", expr, f) }
	g.add("[%s]channelsplit=channel_layout=stereo[%sL][%sR]", cur, p, p)
	g.add("[%sL]asplit=2[%sL1][%sL2]", p, p, p)
	g.add("[%sR]asplit=2[%sR1][%sR2]", p, p, p)
	g.add("[%sL1]%s[%sa]", p, at("if(lte(ld(0),0),1,cos(ld(0)*PI/2))"), p)
	g.add("[%sR1]%s[%sb]", p, at("if(lte(ld(0),0),cos((ld(0)+1)*PI/2),0)"), p)
	g.add("[%sR2]%s[%sc]", p, at("if(lte(ld(0),0),sin((ld(0)+1)*PI/2),1)"), p)
	g.add("[%sL2]%s[%sq]", p, at("if(lte(ld(0),0),0,sin(ld(0)*PI/2))"), p)
	g.add("[%sa][%sb]%s[%sl]", p, p, sum(2), p)
	g.add("[%sc][%sq]%s[%sr2]", p, p, sum(2), p)
	g.add("[%sl][%sr2]join=inputs=2:channel_layout=stereo[%sp]", p, p, p)
	return p + "p"
}

// panGains are StereoPannerNode's gains for a stereo input at p (-1 to 1): out L = a·L + b·R, out R = e·L + c·R.
func panGains(p float64) (a, b, c, e float64) {
	if p <= 0 {
		x := (p + 1) * math.Pi / 2
		return 1, clean(math.Cos(x)), clean(math.Sin(x)), 0
	}
	x := p * math.Pi / 2
	return clean(math.Cos(x)), 0, 1, clean(math.Sin(x))
}

// laneExpr is an automation lane as an ffmpeg expression of t: the first value before the first point, the last
// after the last, straight lines between (v0 + Σ slope·clip(t - tk, 0, dk), summed as a balanced tree: ffmpeg refuses
// an expression nested past about 100 deep).
func laneExpr(points []Point) string {
	terms := []string{num(points[0].V)}
	for k := 1; k < len(points); k++ {
		a, b := points[k-1], points[k]
		if b.V != a.V {
			terms = append(terms, fmt.Sprintf("%s*clip(t-%s,0,%s)", num((b.V-a.V)/(b.T-a.T)), num(a.T), num(b.T-a.T)))
		}
	}
	var tree func([]string) string
	tree = func(r []string) string {
		if len(r) == 1 {
			return r[0]
		}
		return "(" + tree(r[:len(r)/2]) + "+" + tree(r[len(r)/2:]) + ")"
	}
	return tree(terms)
}

// LaneAt is a lane's value at t (laneExpr's line).
func LaneAt(points []Point, t float64) float64 {
	if t <= points[0].T {
		return points[0].V
	}
	for k := 1; k < len(points); k++ {
		if t < points[k].T {
			a, b := points[k-1], points[k]
			return a.V + (b.V-a.V)*(t-a.T)/(b.T-a.T)
		}
	}
	return points[len(points)-1].V
}

func limiter(l *Limiter) string {
	return fmt.Sprintf("alimiter=limit=%s:attack=5:release=%s:level=false:latency=true", num(lin(l.CeilingDB)), num(l.ReleaseMS))
}

// sum mixes n streams as they are (no normalising), as long as the longest.
func sum(n int) string { return fmt.Sprintf("amix=inputs=%d:normalize=0:duration=longest", n) }

func lin(dB float64) float64 { return math.Pow(10, dB/20) }

func db(v float64) string { return num(v) + "dB" }

// num writes a number the way ffmpeg reads it: 6 places, no exponent, no trailing zeros.
func num(v float64) string {
	if math.Abs(v) < 1e-9 {
		return "0"
	}
	return strings.TrimRight(strings.TrimRight(strconv.FormatFloat(v, 'f', 6, 64), "0"), ".")
}

func num3(v float64) float64 { return math.Round(v*1000) / 1000 }

// clean is v with float noise under 1e-9 taken off (cos(π/2)).
func clean(v float64) float64 {
	if math.Abs(v) < 1e-9 {
		return 0
	}
	return v
}

// span is a lane's lowest and highest value.
func span(lane []Point) (lo, hi float64) {
	lo, hi = lane[0].V, lane[0].V
	for _, p := range lane {
		lo, hi = min(lo, p.V), max(hi, p.V)
	}
	return lo, hi
}

// stepAt is a stepped lane's value at t: the last point's at or before t, the first's before it.
func stepAt(lane []Point, t float64) float64 {
	v := lane[0].V
	for _, p := range lane {
		if p.T <= t {
			v = p.V
		}
	}
	return v
}

// frame is a volume that moves: expr of t, evaluated each frame.
func frame(expr string) string { return "volume=eval=frame:volume='" + expr + "'" }

// reverbLanes adds a reverb with a Size or Mix lane (plan 68, effect lanes) on in, into out (then after): Size blends
// the impulses at the lane's lowest and highest (sizes: [ir<sfx>] and [ir<sfx>h]) by where the lane is between them
// (the engine's convolver pair); Mix (%) ramps the dry and wet branches.
func (g *graph) reverbLanes(p, in, sfx string, sizes []float64, mix float64, lanes map[string][]Point, after, out string) {
	m := num(mix)
	if lane := lanes["fx:mix"]; len(lane) > 0 {
		m = "(" + laneExpr(lane) + ")/100"
	}
	g.add("[%s]asplit=2[%sd][%sw]", in, p, p)
	if len(sizes) == 2 {
		w := fmt.Sprintf("clip(((%s)-%s)/%s,0,1)", laneExpr(lanes["fx:size"]), num(sizes[0]), num(sizes[1]-sizes[0]))
		g.add("[%sw]asplit=2[%sw0][%sw1]", p, p, p)
		g.add("[%sw0][ir%s]afir=irnorm=2:irfmt=input,%s[%sl]", p, sfx, frame("1-"+w), p)
		g.add("[%sw1][ir%sh]afir=irnorm=2:irfmt=input,%s[%sh]", p, sfx, frame(w), p)
		g.add("[%sl][%sh]%s[%sv]", p, p, sum(2), p)
	} else {
		g.add("[%sw][ir%s]afir=irnorm=2:irfmt=input[%sv]", p, sfx, p)
	}
	g.add("[%sv]%s[%sx]", p, frame(m), p)
	g.add("[%sd]%s[%sy]", p, frame("1-"+m), p)
	g.add("[%sy][%sx]%s%s[%s]", p, p, sum(2), after, out)
}

// delayLanes adds a delay bus's echoes of in (their label): as echo, or with a Time lane cut where the time steps
// (each part of the input echoed at its own time, so earlier echoes keep theirs), and with a Feedback lane a tap each,
// tap n at feedback(t)^n (as many taps as the lane's highest feedback rings).
func (g *graph) delayLanes(d Doc, p, in string, e *Effect, lanes map[string][]Point) string {
	timeLane, fbLane := lanes["fx:time"], lanes["fx:feedback"]
	if len(timeLane) == 0 && len(fbLane) == 0 {
		return g.echo(d, p, in, e.delay(), "")
	}
	dl := e.delay()
	if len(fbLane) > 0 {
		_, dl.Feedback = span(fbLane)
	}
	parts := []*Delay{dl}
	if len(timeLane) > 0 {
		parts = nil
		for _, pt := range timeLane {
			c, ms := *dl, pt.V
			c.TimeMS, c.Note = &ms, nil
			parts = append(parts, &c)
		}
	}
	ins := []string{in}
	if len(parts) > 1 {
		ins = nil
		for j := range parts {
			ins = append(ins, fmt.Sprintf("%sq%d", p, j))
		}
		g.add("[%s]asplit=%d[%s]", in, len(parts), strings.Join(ins, "]["))
	}
	var outs []string
	for j, dl := range parts {
		q, src := fmt.Sprintf("%st%d", p, j), ins[j]
		if len(parts) > 1 { // this part: from its point (the first from 0) to the next
			var gate []string
			if j > 0 {
				gate = append(gate, "gte(t,"+num(timeLane[j].T)+")")
			}
			if j < len(parts)-1 {
				gate = append(gate, "lt(t,"+num(timeLane[j+1].T)+")")
			}
			g.add("[%s]%s[%sg]", src, frame(strings.Join(gate, "*")), q)
			src = q + "g"
		}
		if len(fbLane) == 0 {
			outs = append(outs, g.echo(d, q, src, dl, ""))
		} else {
			outs = append(outs, g.taps(d, q, src, dl, "("+laneExpr(fbLane)+")/100"))
		}
	}
	if len(outs) == 1 {
		return outs[0]
	}
	g.add("[%s]%s[%sx]", strings.Join(outs, "]["), sum(len(outs)), p)
	return p + "x"
}

// taps adds a delay's echoes of in a tap each (label <p>x): tap n after n steps at fb(t)^(n-1), fb an expression of
// t; ping-pong as echo (the mono sum's taps left, right, left).
func (g *graph) taps(d Doc, p, in string, dl *Delay, fb string) string {
	step, decays := d.echoes(dl)
	pp := dl.PingPong && len(decays) > 1
	var labels, outs []string
	for k := range decays {
		labels, outs = append(labels, fmt.Sprintf("%sn%d", p, k)), append(outs, fmt.Sprintf("%so%d", p, k))
	}
	split := fmt.Sprintf("asplit=%d", len(decays))
	if pp {
		split = "pan=mono|c0=0.5*c0+0.5*c1," + split
	}
	g.add("[%s]%s[%s]", in, split, strings.Join(labels, "]["))
	for k := range decays {
		steps := []string{fmt.Sprintf("adelay=delays=%dS:all=1", int(math.Round(step*float64(k+1)*SampleRate)))}
		if k > 0 {
			steps = append(steps, frame(fmt.Sprintf("pow(%s,%d)", fb, k)))
		}
		if pp {
			steps = append(steps, []string{"pan=stereo|c0=c0|c1=0*c0", "pan=stereo|c0=0*c0|c1=c0"}[k%2])
		}
		g.add("[%s]%s[%s]", labels[k], strings.Join(steps, ","), outs[k])
	}
	g.add("[%s]%s[%sx]", strings.Join(outs, "]["), sum(len(outs)), p)
	return p + "x"
}

// ChorusStep is how finely a chorus's moving Depth is cut, seconds (vibrato's depth is fixed per run).
const ChorusStep = 0.25

// chorusLanes adds a chorus with a Rate or Depth lane on in: its voices <p>a (left) and <p>b (right). The bus is cut
// at each point of either lane and every ChorusStep along a Depth ramp (at most 40 cuts a ramp); each part runs
// vibrato at its middle's rate and depth with its LFO where the whole run's would be (phase carried across parts, the
// right's half a cycle on), fading in and out over 10 ms against its neighbours.
func (g *graph) chorusLanes(p, in string, e *Effect, lanes map[string][]Point) {
	rate, depth := lanes["fx:rate"], lanes["fx:depth"]
	cuts := []float64{0}
	for _, pt := range rate {
		cuts = append(cuts, pt.T)
	}
	for k, pt := range depth {
		cuts = append(cuts, pt.T)
		if k > 0 && pt.V != depth[k-1].V { // ponytail: at most 40 cuts a ramp; finer if a long ramp is heard to step
			a := depth[k-1].T
			n := min(int(math.Ceil((pt.T-a)/ChorusStep)), 40)
			for j := 1; j < n; j++ {
				cuts = append(cuts, a+(pt.T-a)*float64(j)/float64(n))
			}
		}
	}
	slices.Sort(cuts)
	cuts = slices.Compact(cuts)
	at := func(k int) (float64, float64) { // part k's rate and depth, at its middle
		mid := cuts[k]
		if k+1 < len(cuts) {
			mid = (cuts[k] + cuts[k+1]) / 2
		}
		f, dp := *e.RateHz, *e.Depth
		if len(rate) > 0 {
			f = stepAt(rate, mid)
		}
		if len(depth) > 0 {
			dp = LaneAt(depth, mid)
		}
		return f, dp
	}
	const xf, lead = 0.01, 0.05
	sr := float64(SampleRate)
	n := len(cuts)
	g.add("[%s]channelsplit=channel_layout=stereo[%sL][%sR]", in, p, p)
	for c, ch := range []string{"L", "R"} {
		var parts, voices []string
		for k := range n {
			parts = append(parts, fmt.Sprintf("%s%s%d", p, ch, k))
		}
		g.add("[%s%s]asplit=%d[%s]", p, ch, n, strings.Join(parts, "]["))
		phase := 0.5 * float64(c) // the LFO's cycles at cuts[k]
		for k := range n {
			f, dp := at(k)
			a := cuts[k]
			s := max(0, a-lead) // a little before the cut: the delay's history
			x := phase + f*(s-a)
			pad := int(math.Round((x - math.Floor(x)) / f * sr)) // the LFO run on so it is at phase when the part starts
			trim := fmt.Sprintf("atrim=start_sample=%d", int(math.Round(s*sr)))
			if k+1 < n {
				trim += fmt.Sprintf(":end_sample=%d", int(math.Round((cuts[k+1]+xf)*sr)))
			}
			steps := []string{trim, "asetpts=PTS-STARTPTS",
				fmt.Sprintf("adelay=delays=%dS:all=1", int(math.Round(0.02*sr))+pad),
				fmt.Sprintf("vibrato=f=%s:d=%s", num(f), num(dp/100)),
				fmt.Sprintf("atrim=start_sample=%d", pad), "asetpts=PTS-STARTPTS"}
			if k > 0 {
				steps = append(steps, fmt.Sprintf("afade=t=in:st=%s:d=%s", num(a-s), num(xf)))
			}
			if k+1 < n {
				steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s", num(cuts[k+1]-s), num(xf)))
				phase += f * (cuts[k+1] - a)
			}
			if s > 0 {
				steps = append(steps, fmt.Sprintf("adelay=delays=%dS:all=1", int(math.Round(s*sr))))
			}
			v := fmt.Sprintf("%sv%s%d", p, ch, k)
			g.add("[%s]%s[%s]", parts[k], strings.Join(steps, ","), v)
			voices = append(voices, v)
		}
		g.add("[%s]%s[%s%s]", strings.Join(voices, "]["), sum(n), p, []string{"a", "b"}[c])
	}
}
