package gallery

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func box(typ string, parts ...[]byte) []byte {
	body := bytes.Join(parts, nil)
	b := binary.BigEndian.AppendUint32(nil, uint32(8+len(body)))
	return append(append(b, typ...), body...)
}

func be(vs ...uint32) []byte {
	var b []byte
	for _, v := range vs {
		b = binary.BigEndian.AppendUint32(b, v)
	}
	return b
}

// testMP4: an MP4's boxes (no real samples) with a video track of codec, w × h (turned 90° when rot), frames over
// 2 s, and a sound track when audio; moov after mdat when late.
func testMP4(codec string, w, h uint32, rot bool, frames uint32, audio, late bool) []byte {
	matrix := be(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
	if rot {
		matrix = be(0, 0x10000, 0, 0xffff0000, 0, 0, 0, 0, 0x40000000)
	}
	track := func(handler, codec string, frames uint32) []byte {
		return box("trak",
			box("tkhd", be(0, 0, 0, 1, 0, 2000, 0, 0, 0, 0), matrix, be(w<<16, h<<16)),
			box("mdia", box("mdhd", be(0, 0, 0, 12800, 25600, 0)), box("hdlr", be(0, 0), []byte(handler), be(0, 0, 0), []byte{0}),
				box("minf", box("stbl", box("stsd", be(0, 1), box(codec, make([]byte, 78))), box("stsz", be(0, 0, frames))))))
	}
	moov := box("moov", box("mvhd", be(0, 0, 0, 1000, 2000), make([]byte, 80)), track("vide", codec, frames))
	if audio {
		moov = append(moov[:0:0], box("moov", moov[8:], track("soun", "mp4a", 94))...)
	}
	ftyp, mdat := box("ftyp", []byte("isom"), be(0x200), []byte("isomavc1")), box("mdat", make([]byte, 100))
	if late {
		return bytes.Join([][]byte{ftyp, mdat, moov}, nil)
	}
	return bytes.Join([][]byte{ftyp, moov, mdat}, nil)
}

func TestReadMP4(t *testing.T) {
	for name, c := range map[string]struct {
		file []byte
		want mp4Facts
		err  bool
	}{
		"moov first":   {testMP4("avc1", 64, 36, false, 48, true, false), mp4Facts{"avc1", 64, 36, 2, 48, 24, true}, false},
		"moov at end":  {testMP4("avc1", 64, 36, false, 48, false, true), mp4Facts{"avc1", 64, 36, 2, 48, 24, false}, false},
		"portrait":     {testMP4("avc1", 1920, 1080, true, 60, false, false), mp4Facts{"avc1", 1080, 1920, 2, 60, 30, false}, false},
		"hevc":         {testMP4("hvc1", 64, 36, false, 48, false, false), mp4Facts{"hvc1", 64, 36, 2, 48, 24, false}, false},
		"ftyp + junk":  {[]byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2\x00\x00\x00\x08free"), mp4Facts{}, true},
		"no frames":    {testMP4("avc1", 64, 36, false, 0, false, false), mp4Facts{}, true},
		"cut in moov":  {testMP4("avc1", 64, 36, false, 48, false, true)[:150], mp4Facts{}, true},
		"text, no box": {[]byte("plain text, not an mp4 at all"), mp4Facts{}, true},
	} {
		got, err := readMP4(bytes.NewReader(c.file))
		if (err != nil) != c.err || got != c.want {
			t.Errorf("%s: %+v %v", name, got, err)
		}
	}
}

// API 1.160: an m4a's sound codec tells Apple Lossless from AAC; a flac's header is fLaC.
func TestSoundCodec(t *testing.T) {
	for codec, file := range map[string][]byte{"alac": testM4A("alac"), "mp4a": testM4A("mp4a"),
		"": testMP4("avc1", 64, 36, false, 48, false, false)} {
		if got, err := soundCodec(bytes.NewReader(file)); err != nil || got != codec {
			t.Error(codec, got, err)
		}
	}
	if _, err := soundCodec(bytes.NewReader([]byte("plain text"))); err == nil {
		t.Error("text has a codec")
	}
	if checkAudio(append([]byte("fLaC"), make([]byte, 8)...), "audio/flac") != "" ||
		checkAudio([]byte("RIFF\x00\x00\x00\x00WAVE"), "audio/flac") != "not a valid flac file" {
		t.Error("flac header")
	}
	if sec, ok := flacSeconds(testFLAC(2*44100+22050, 0)); !ok || sec != 2.5 {
		t.Error("flac length", sec, ok)
	}
	if _, ok := flacSeconds(testFLAC(0, 0)); ok {
		t.Error("an unknown length")
	}
}
