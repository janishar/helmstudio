package gallery

import (
	"encoding/binary"
	"errors"
	"io"
	"math"
)

// mp4Facts is what an MP4's moov box says of its first video track (API 1.152: an upload's facts come from the file,
// not the client).
type mp4Facts struct {
	Codec         string // the sample entry's fourcc: avc1 / avc3 for H.264
	Width, Height int    // display size: tkhd's, swapped when its matrix turns it ±90°
	DurationS     float64
	Frames        int // stsz sample count
	FPS           float64
	HasAudio      bool
}

// maxMoov caps the moov box read into memory (a 10-minute clip's tables are a few MB).
const maxMoov = 64 << 20

var errMP4 = errors.New("not an MP4 file")

// readMP4 reads r's moov box (readMoov) and its first video track.
func readMP4(r io.Reader) (mp4Facts, error) {
	moov, err := readMoov(r)
	if err != nil {
		return mp4Facts{}, err
	}
	return parseMoov(moov)
}

// soundCodec is the sample entry fourcc of r's first sound track (API 1.160: "alac" for Apple Lossless, "mp4a" for
// AAC); errMP4 when r has no moov.
func soundCodec(r io.Reader) (string, error) {
	moov, err := readMoov(r)
	if err != nil {
		return "", err
	}
	codec := ""
	children(moov, func(typ string, b []byte) {
		if typ == "trak" && codec == "" {
			if t := readTrak(b); t.handler == "soun" {
				codec = t.codec
			}
		}
	})
	return codec, nil
}

// readMoov walks the top-level boxes of r (skipping mdat, wherever moov is) and reads moov.
// ponytail: streams the whole object to find a moov at the end; ranged reads if large uploads make complete slow.
func readMoov(r io.Reader) ([]byte, error) {
	for {
		typ, size, err := boxHeader(r)
		if err == io.EOF {
			return nil, errMP4 // no moov
		} else if err != nil {
			return nil, err
		}
		if typ != "moov" {
			if size < 0 { // to the end
				return nil, errMP4
			}
			if _, err := io.CopyN(io.Discard, r, size); err != nil {
				return nil, errMP4
			}
			continue
		}
		if size < 0 || size > maxMoov {
			return nil, errMP4
		}
		b := make([]byte, size)
		if _, err := io.ReadFull(r, b); err != nil {
			return nil, errMP4
		}
		return b, nil
	}
}

// boxHeader reads a box's type and body size (-1: to the end of the file).
func boxHeader(r io.Reader) (string, int64, error) {
	var h [8]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		if err == io.ErrUnexpectedEOF {
			err = errMP4
		}
		return "", 0, err
	}
	size, typ := int64(binary.BigEndian.Uint32(h[:4])), string(h[4:8])
	switch size {
	case 0:
		return typ, -1, nil
	case 1:
		var l [8]byte
		if _, err := io.ReadFull(r, l[:]); err != nil {
			return "", 0, errMP4
		}
		size = int64(binary.BigEndian.Uint64(l[:])) - 16
	default:
		size -= 8
	}
	if size < 0 {
		return "", 0, errMP4
	}
	return typ, size, nil
}

// children yields the boxes inside b.
func children(b []byte, yield func(typ string, body []byte)) bool {
	for len(b) >= 8 {
		size, typ, head := uint64(binary.BigEndian.Uint32(b[:4])), string(b[4:8]), uint64(8)
		if size == 1 {
			if len(b) < 16 {
				return false
			}
			size, head = binary.BigEndian.Uint64(b[8:16]), 16
		} else if size == 0 {
			size = uint64(len(b))
		}
		if size < head || size > uint64(len(b)) {
			return false
		}
		yield(typ, b[head:size])
		b = b[size:]
	}
	return len(b) == 0
}

func u32(b []byte, at int) uint64 {
	if at+4 > len(b) {
		return 0
	}
	return uint64(binary.BigEndian.Uint32(b[at:]))
}

func u64(b []byte, at int) uint64 {
	if at+8 > len(b) {
		return 0
	}
	return binary.BigEndian.Uint64(b[at:])
}

// timing reads a full box's timescale and duration (mvhd and mdhd share the layout).
func timing(b []byte) (scale, dur uint64) {
	if len(b) > 0 && b[0] == 1 {
		return u32(b, 20), u64(b, 24)
	}
	return u32(b, 12), u32(b, 16)
}

func parseMoov(moov []byte) (mp4Facts, error) {
	var f mp4Facts
	var movie float64
	video := false
	ok := children(moov, func(typ string, b []byte) {
		switch typ {
		case "mvhd":
			if s, d := timing(b); s > 0 {
				movie = float64(d) / float64(s)
			}
		case "trak":
			t := readTrak(b)
			switch {
			case t.handler == "soun":
				f.HasAudio = true
			case t.handler == "vide" && !video:
				video = true
				f.Codec, f.Width, f.Height, f.Frames, f.DurationS = t.codec, t.width, t.height, t.frames, t.durationS
			}
		}
	})
	if !ok || !video || f.Frames == 0 || f.DurationS <= 0 {
		return mp4Facts{}, errMP4
	}
	f.FPS = round3(float64(f.Frames) / f.DurationS)
	if movie > 0 {
		f.DurationS = movie
	}
	f.DurationS = round3(f.DurationS)
	return f, nil
}

type trak struct {
	handler, codec string
	width, height  int
	frames         int
	durationS      float64
}

func readTrak(b []byte) trak {
	var t trak
	var walk func(b []byte)
	walk = func(b []byte) {
		children(b, func(typ string, c []byte) {
			switch typ {
			case "mdia", "minf", "stbl":
				walk(c)
			case "tkhd":
				at := 76 // version 0: matrix at 40, width at 76
				if len(c) > 0 && c[0] == 1 {
					at = 88
				}
				t.width, t.height = int(u32(c, at)>>16), int(u32(c, at+4)>>16)
				// matrix a, b (16.16): a == 0 and b != 0 is a ±90° turn
				if m := at - 36; u32(c, m) == 0 && u32(c, m+4) != 0 {
					t.width, t.height = t.height, t.width
				}
			case "mdhd":
				if s, d := timing(c); s > 0 {
					t.durationS = float64(d) / float64(s)
				}
			case "hdlr":
				if len(c) >= 12 {
					t.handler = string(c[8:12])
				}
			case "stsd":
				if len(c) >= 16 {
					t.codec = string(c[12:16])
				}
			case "stsz":
				t.frames = int(u32(c, 8))
			}
		})
	}
	walk(b)
	return t
}

func round3(x float64) float64 { return math.Round(x*1000) / 1000 }
