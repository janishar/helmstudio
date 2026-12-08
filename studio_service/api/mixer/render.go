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
// sequence).
var RenderModes = []string{"mix", "master", "stems", "send"}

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
}

// Rendered are the tracks a render of mode plays: a mix or master the audible ones, stems and send every one not
// muted or off (nor a group it goes through); each with at least one clip.
func (d Doc) Rendered(mode string) []int {
	var out []int
	for i, t := range d.Tracks {
		if len(t.Clips) > 0 && ((mode == "stems" || mode == "send") && d.unmuted(t) || d.Audible(t)) {
			out = append(out, i)
		}
	}
	return out
}

// unmuted is whether t is not muted or off, nor a group it goes through (solo aside: stems and send).
func (d Doc) unmuted(t *Track) bool {
	return !t.Mute && !t.Off && !slices.ContainsFunc(d.Chain(t.Out), func(g *Bus) bool { return g.Mute || g.Off })
}

// Stems are what stems and send write, a file each, in track order (API 1.156): each ungrouped track and each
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
		return Render{}, errors.New("mode is mix, master, stems or send")
	}
	tracks := d.Rendered(opts.Mode)
	if len(tracks) == 0 {
		return Render{}, errors.New("Nothing plays: add a clip, or unmute a track.")
	}
	seconds := round(d.Duration() + min(d.tail(tracks), MaxTail))
	r := Render{Seconds: seconds, SampleRate: SampleRate}
	total := int(math.Round(seconds * SampleRate))
	if opts.Mode == "stems" || opts.Mode == "send" {
		for _, s := range d.Stems() {
			g := newGraph(opts.Inputs)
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
	g := newGraph(opts.Inputs)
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
		switch e := b.Effect; e.Type {
		case "reverb":
			room := Rooms[*e.Room]
			out = max(out, room.Decay**e.Size/100+room.PreDelay)
		case "delay":
			delay(e.delay())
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

// graph is one ffmpeg run being built: its inputs (job input index, in -i order) and its filter chains.
type graph struct {
	jobInputs map[string]int
	inputs    []int
	chains    []string
}

func newGraph(inputs map[string]int) *graph { return &graph{jobInputs: inputs} }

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
	return top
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
		steps := []string{fmt.Sprintf("[%s]atrim=start=%s:end=%s", g.input(c.TakeID), num(c.In), num(c.Out)), "asetpts=PTS-STARTPTS",
			"aresample=" + strconv.Itoa(SampleRate), "aformat=sample_fmts=fltp:channel_layouts=stereo"}
		if c.GainDB != nil && *c.GainDB != 0 {
			steps = append(steps, "volume="+db(*c.GainDB))
		}
		if f := ptr(c.FadeIn); f > 0 {
			steps = append(steps, "afade=t=in:st=0:d="+num(f)+":curve=tri")
		}
		if f := ptr(c.FadeOut); f > 0 {
			steps = append(steps, fmt.Sprintf("afade=t=out:st=%s:d=%s:curve=tri", num(c.Out-c.In-f), num(f)))
		}
		if at := int(math.Round(c.At * SampleRate)); at > 0 {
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
		steps = append(steps, fmt.Sprintf("acompressor=threshold=%s:ratio=%s:attack=3:release=250:makeup=%s:knee=8:link=maximum:detection=peak",
			num(max(lin(cm.ThresholdDB), 0.000976563)), num(cm.Ratio), num(lin(cm.MakeupDB))))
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
	if len(pre) > 0 { // a pre-fader send: after the limiter, before the fader, its lane and the pan
		labels := []string{p + "m"}
		for k := range pre {
			labels = append(labels, fmt.Sprintf("%sk%d", p, k))
		}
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
	// post sends after the pan, as the one reverb send before API 1.156: the first [<p>r] → [<p>v], then r1 → v1 …
	labels := []string{p + "o"}
	for k := range post {
		labels = append(labels, p+"r"+suffix(k))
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

// eqSteps are an EQ's filters: one RBJ biquad per band that is on (a bell or shelf at 0 dB is none); a shelf at Q
// 0.707 is slope 1, as the 3-band EQ before API 1.156.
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
		case "low_cut":
			out = append(out, fmt.Sprintf("highpass=f=%s:p=2:%s", num(b.Hz), w))
		case "high_cut":
			out = append(out, fmt.Sprintf("lowpass=f=%s:p=2:%s", num(b.Hz), w))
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
// first's labels ir, bus and rev, as the one reverb bus before API 1.156).
func (g *graph) fxReturn(d Doc, b *Bus, k int, sends []string) string {
	sfx := suffix(k)
	e := b.Effect
	if e.Type == "reverb" { // its impulse first (as before API 1.156)
		room := Rooms[*e.Room]
		decay := room.Decay * *e.Size / 100
		pre, dec := num(room.PreDelay), num(decay)
		noise := func(r string) string {
			return fmt.Sprintf("if(lt(t,%s),0,(%s)*exp(-6.907755*(t-%s)/%s))", pre, r, pre, dec)
		}
		g.add("aevalsrc=exprs='%s|%s':s=%d:d=%s[ir%s]", noise("2*random(0)-1"), noise("2*random(0)-1+0*random(0)"), SampleRate,
			num(room.PreDelay+decay), sfx)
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
		if mix >= 1 {
			g.add("[%s][ir%s]afir=irnorm=2:irfmt=input%s[%s]", in, sfx, after, out)
			return out
		}
		g.add("[%s]asplit=2[%sd][%sw]", in, p, p)
		g.add("[%sw][ir%s]afir=irnorm=2:irfmt=input,volume=%s[%sx]", p, sfx, num(mix), p)
		g.add("[%sd]volume=%s[%sy]", p, num(1-mix), p)
		g.add("[%sy][%sx]%s%s[%s]", p, p, sum(2), after, out)
	case "delay":
		x := g.echo(d, p, in, e.delay(), "")
		g.add("[%s]%s[%s]", x, cmp.Or(strings.TrimPrefix(after, ","), "anull"), out)
	default: // chorus: a wet voice a channel, a delay its LFO moves (vibrato), the right's LFO half a cycle on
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
