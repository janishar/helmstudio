// Package model: the gallery's rows, as read (the service maps them to dto; the key never leaves it).
package model

import (
	"encoding/json"
	"time"
)

// Take is a takes row with its parents.
type Take struct {
	ID          string
	Kind        string
	Source      string
	Title       string
	Key         string
	ContentType string
	Width       *int
	Height      *int
	Bytes       int64
	Starred     bool
	SessionID   *string
	RunID       *string
	MadeWith    json.RawMessage // null for an upload
	Ready       bool
	CreatedAt   time.Time
	Parents     []string
	BatchID     *string
	Video       json.RawMessage // a video's metadata and poster (dto.Video); null for an image
	Legacy      json.RawMessage // source import: {settings, imported_at}; null otherwise (API 1.16)
	FrameOf     json.RawMessage // source frame: {take_id, at}; null otherwise (API 1.17)
	Export      json.RawMessage // source export: {timeline_id, timeline_name, revision, job_id, mode} (API 1.17)
	Audio       json.RawMessage // kind audio: {duration_s} (API 1.19)
	SourceMap   json.RawMessage // a video made from a media take: evt.run.output's source_map (API 1.19)
	Thumb       json.RawMessage // API 1.48: its thumbnail {key, width, height, bytes}; null until made
	Tool        json.RawMessage // API 1.70, source tool: {plugin, tool, input, call}; null otherwise
	Sound       *string         // API 1.79, kind audio: music, sound or voice; null otherwise
	StackID     string          // API 1.126: its stack (contracts/README.md, Stacks)
	Place       json.RawMessage // API 1.126: {kind, id, title} or null (contracts/README.md, Places; PlaceCol)
	Code        json.RawMessage // API 1.137: a code shot's {style, dim, writer, tokens, run_id} or null (CodeCol)
	Svg         json.RawMessage // API 1.153: an SVG take's {key, bytes} (its .svg; Key is the PNG poster) or null
	Score       json.RawMessage // API 1.162: a YuE2 take's {key, bytes, plan} (its .abc) or null
	Retake      bool            // API 1.170: it keeps a Retake state (takes.state): an ACE Music take
	Stretch     json.RawMessage // API 1.174: a Mixer stretch version's {of, ratio, semitones, formants} or null
}

// TakeCols are the columns Take scans, in order, from takes aliased t.
const TakeCols = `t.id::text, t.kind, t.source, t.title, t.key, t.content_type, t.width, t.height, t.bytes, t.starred,
	t.session_id::text, t.run_id::text, t.made_with, t.ready, t.created_at,
	coalesce((SELECT array_agg(p.parent_id::text ORDER BY p.idx) FROM take_parents p
		JOIN takes pt ON pt.id = p.parent_id AND pt.deleted_at IS NULL WHERE p.take_id = t.id), '{}'),
	t.batch_id::text, t.video, t.legacy, t.frame_of, t.export, t.audio, t.source_map, t.thumb, t.tool, t.sound,
	t.stack_id::text, ` + PlaceCol + `, ` + CodeCol + `, t.svg, t.score, t.state IS NOT NULL, t.stretch`

// CodeCol is a code shot take's Take.code from takes aliased t (API 1.137): its run's style, dim, writer and tokens
// (plan 59 phase 6: and its sound, absent when off).
const CodeCol = `(SELECT jsonb_build_object('style', r.code->'style', 'title', r.code->'title', 'dim', r.code->'dim', 'writer', r.code->'writer',
		'tokens', coalesce((r.code->>'tokens_in')::int, 0) + coalesce((r.code->>'tokens_out')::int, 0), 'run_id', r.id,
		'sound', r.code->'sound')
		FROM runs r WHERE r.id = t.run_id AND r.code IS NOT NULL)`

// PlaceCol is a take's place from takes aliased t (API 1.126; contracts/README.md, Places): a pipeline take's batch,
// else a Create take's session as its Magic board's (not a deleted board's) or as a project; null otherwise.
const PlaceCol = `CASE WHEN t.source = 'pipeline' THEN (SELECT jsonb_build_object('kind', 'batch', 'id', b.id, 'title',
		left(b.title, 200)) FROM batches b WHERE b.id = t.batch_id)
	WHEN t.source = 'create' THEN (SELECT CASE WHEN m.id IS NULL THEN jsonb_build_object('kind', 'create', 'id', s.id, 'title',
		left(s.title, 200)) WHEN m.deleted_at IS NULL THEN jsonb_build_object('kind', 'magic', 'id', m.id, 'title', left(m.name, 200))
		END FROM sessions s LEFT JOIN magic_boards m ON m.session_id = s.id WHERE s.id = t.session_id LIMIT 1) END`

// ThumbKey is the key of a take's thumbnail, from takes aliased t: its thumbnail (API 1.48), else a video's poster,
// else the image itself (contracts/README.md, Thumbnails).
const ThumbKey = `coalesce(t.thumb->>'key', t.video->'poster'->>'key', t.key)`
