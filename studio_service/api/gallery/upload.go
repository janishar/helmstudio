package gallery

import (
	"bytes"
	"cmp"
	"context"
	"crypto/md5"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	_ "image/jpeg" // registers jpeg with image.DecodeConfig
	_ "image/png"  // registers png
	"io"
	"log"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	_ "golang.org/x/image/webp" // registers webp

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// MaxSide is the largest width or height an upload may have.
const MaxSide = 16384

// MaxPixels is the most pixels an upload may have: the runner decodes no more (runner_service core/images.py
// MAX_PIXELS); a small file can hold a huge flat image.
const MaxPixels = 50_000_000

// headBytes is how much of an upload is read to check its header. The contract names 64 KB; a JPEG's frame header can
// sit behind up to ~64 KB of EXIF plus ICC segments, so a little more is read.
const headBytes = 1 << 20

// formats maps an upload's content type to the name image.DecodeConfig reports.
var formats = map[string]string{"image/png": "png", "image/jpeg": "jpeg", "image/webp": "webp"}

// CreateUpload stores a pending take and signs the PUT link for its key u/<caller>/uploads/<take_id>.<ext>; a video
// (API 1.152) keeps its declared facts as an import's (import_wait) and gets its poster's link too.
func (s *Service) CreateUpload(ctx context.Context, caller common.Caller, body *dto.UploadCreate) (dto.Upload, error) {
	id := utility.NewID()
	ext := dto.UploadTypes[body.ContentType]
	var expiry time.Time
	kind, audio, sound, wait := "image", (*dto.AudioInfo)(nil), (*string)(nil), (*importWait)(nil)
	switch {
	case body.Audio(): // API 1.19: its length as declared; the runner reads the file itself
		class := cmp.Or(body.Sound, "voice") // API 1.79: the tab's or filter's class
		kind, audio, sound = "audio", &dto.AudioInfo{DurationS: *body.DurationS}, &class
	case body.IsVideo():
		ext, kind, wait = "mp4", "video", &importWait{Width: body.Width, Height: body.Height, Video: body.Video}
	}
	key := common.OwnerPrefix(caller.ID) + "uploads/" + id + "." + ext
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, audio, sound,
			import_wait) VALUES ($1, $2, $3, 'upload', $4, $5, $6, $7, false, $8, $9, $10) RETURNING created_at`,
			id, caller.ID, kind, body.Title(), key, body.ContentType, body.Bytes, audio, sound, wait).Scan(&expiry)
		expiry = expiry.Add(UploadLink)
		return err
	})
	if err != nil {
		return dto.Upload{}, err
	}
	out := dto.Upload{TakeID: id, UploadURL: s.signer.SignPut(key, body.Bytes, body.ContentType, expiry),
		ContentType: body.ContentType, Bytes: body.Bytes, ExpiresAt: expiry.UTC()}
	if wait != nil {
		p := body.Video.Poster
		out.PosterUploadURL = s.signer.SignPut(posterKey(key, p), p.Bytes, p.ContentType, expiry)
	}
	return out, nil
}

// CompleteUpload checks the uploaded object (size, a real image of the declared type, at most MaxSide a side and
// MaxPixels) and shows the take, upright: a JPEG's EXIF orientation 5-8 swaps the stored width and height. 409 while the object is not there; a failed check discards the upload (404 from then on) and is a 422.
// A take already completed is answered as it is.
func (s *Service) CompleteUpload(ctx context.Context, caller common.Caller, id string) (dto.Take, error) {
	if !utility.IsUUID(id) {
		return dto.Take{}, errNotFound
	}
	var row model.Take
	var wait importWait
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		row, err = take(ctx, tx, `SELECT `+model.TakeCols+` FROM takes t WHERE t.id = $1 AND t.source = 'upload'
			AND t.deleted_at IS NULL AND (t.ready OR t.created_at > clock_timestamp() - make_interval(secs => $2))`,
			id, UploadTTL.Seconds())
		if err == nil && row.Kind == "video" { // API 1.152: its declared facts
			var raw json.RawMessage
			err = tx.QueryRow(ctx, `SELECT import_wait FROM takes WHERE id = $1`, id).Scan(&raw)
			_ = json.Unmarshal(raw, &wait)
		}
		return err
	})
	if err != nil || row.Ready {
		return s.takeDTO(row), err
	}
	var width, height int
	var etag, detail string
	if row.Kind == "video" && wait.Video != nil && wait.Video.Poster != nil { // the MP4's ftyp box and its poster, as an import's
		width, height, etag, detail, err = s.inspectImport(ctx, row, wait)
		if err == nil && detail == "" { // then its facts, from the file's moov box (the client's are not trusted)
			width, height, detail, err = s.videoFacts(ctx, row.Key, wait.Video)
		}
	} else {
		width, height, etag, detail, err = s.inspect(ctx, row)
	}
	old := row.Key
	if err == nil && detail == "" && row.ContentType == "audio/mp4" { // API 1.160: Apple Lossless becomes FLAC
		etag, detail, err = s.losslessToFLAC(ctx, &row, etag)
	}
	if err != nil {
		return dto.Take{}, err
	}
	if detail != "" { // discarded: the sweep removes the object
		err = s.tx(ctx, caller, func(tx pgx.Tx) error {
			tag, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1 AND NOT ready`, id)
			if err == nil && tag.RowsAffected() == 0 { // completed by a call that ran alongside: its take
				row, err = take(ctx, tx, `SELECT `+model.TakeCols+` FROM takes t WHERE t.id = $1 AND `+visible, id)
				detail = ""
			}
			return err
		})
		if err == nil && detail != "" {
			err = network.NewUnprocessableError(detail, nil)
		}
		if err != nil {
			return dto.Take{}, err
		}
		return s.takeDTO(row), nil
	}
	var video any
	if v := wait.Video; row.Kind == "video" && v != nil {
		video = dto.Video{DurationS: v.DurationS, FPS: v.FPS, Frames: v.Frames, HasAudio: v.HasAudio,
			Poster: dto.Poster{Key: posterKey(row.Key, v.Poster), Width: v.Poster.Width, Height: v.Poster.Height, Bytes: v.Poster.Bytes}}
	}
	err = s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		row, err = take(ctx, tx, `UPDATE takes t SET ready = true, width = nullif($2, 0), height = nullif($3, 0),
			etag = nullif($4, ''), video = $5, import_wait = NULL, created_at = clock_timestamp(), key = $6,
			content_type = $7, bytes = $8, audio = $9
			WHERE t.id = $1 AND NOT t.ready AND t.deleted_at IS NULL RETURNING `+model.TakeCols, id, width, height, etag, video,
			row.Key, row.ContentType, row.Bytes, row.Audio)
		if errors.Is(err, errNotFound) { // completed (or deleted) by a call that ran alongside
			row, err = take(ctx, tx, `SELECT `+model.TakeCols+` FROM takes t WHERE t.id = $1 AND `+visible, id)
		}
		return err
	})
	if err == nil && row.Key != old { // the m4a converted to FLAC: nothing points at it now
		if derr := s.store.Delete(ctx, old); derr != nil {
			log.Printf("upload %s: delete the converted m4a: %v", id, derr) // only leaks it
		}
	}
	return s.takeDTO(row), err
}

// errLossless is the refusal of an Apple Lossless m4a that cannot be converted (API 1.160); errConvert a conversion
// that failed on the way (media-tools or the store not reachable, its time limit): 503, the upload kept for a retry.
const errLossless = "Couldn't convert Apple Lossless"

var errConvert = network.NewServiceUnavailableError(errLossless+"; try again", nil)

// ConvertWait is the longest an Apple Lossless conversion may take (a var so tests can shorten it).
var ConvertWait = 5 * time.Minute

// losslessToFLAC converts row's m4a to FLAC when its sound is Apple Lossless (API 1.160; browsers cannot play ALAC):
// media-tools' POST /convert/flac (ffmpeg -c:a flac) gets the object, its answer is stored beside it as
// <take_id>.flac and row points at it (key, content type, bytes, audio.duration_s from the FLAC's STREAMINFO, never
// the declared one; the etag returned). An AAC m4a is left as it is. media-tools' 422 or an answer that is not a FLAC
// is the 422 detail errLossless (the upload discarded); anything on the way is errConvert.
// ponytail: two completes of one upload at once both convert (same key, same bytes); a per-take lock if that matters.
func (s *Service) losslessToFLAC(ctx context.Context, row *model.Take, etag string) (string, string, error) {
	body, err := s.store.Get(ctx, row.Key)
	if err != nil {
		return "", "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	}
	codec, err := soundCodec(body)
	body.Close()
	if errors.Is(err, errMP4) {
		return "", "not a valid m4a file", nil
	} else if err != nil {
		return "", "", network.NewServiceUnavailableError("could not read the upload; try again", err)
	}
	if codec != "alac" {
		return etag, "", nil
	}
	if body, err = s.store.Get(ctx, row.Key); err != nil {
		return "", "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	}
	defer body.Close()
	ctx, cancel := context.WithTimeout(ctx, ConvertWait)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.mediaTools+"/convert/flac", body)
	if err != nil {
		return "", "", err
	}
	req.ContentLength = row.Bytes
	req.Header.Set("Content-Type", "audio/mp4")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Printf("upload %s: media-tools convert: %v", row.ID, err)
		return "", "", errConvert
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusUnprocessableEntity:
		return "", errLossless, nil
	case resp.StatusCode != http.StatusOK:
		log.Printf("upload %s: media-tools convert: %s", row.ID, resp.Status)
		return "", "", errConvert
	}
	head := make([]byte, 42) // fLaC, then the STREAMINFO block
	if _, err := io.ReadFull(resp.Body, head); err != nil {
		return "", "", errConvert
	}
	seconds, ok := flacSeconds(head)
	switch {
	case !ok || resp.ContentLength < int64(len(head)) || resp.ContentLength > dto.MaxAudioBytes:
		log.Printf("upload %s: media-tools convert: not a FLAC (%d bytes)", row.ID, resp.ContentLength)
		return "", errLossless, nil
	case seconds > dto.MaxAudioS:
		return "", "audio is longer than 600 s", nil
	}
	var audio dto.AudioInfo
	_ = json.Unmarshal(row.Audio, &audio)
	audio.DurationS = seconds
	hash := md5.New()
	key := strings.TrimSuffix(row.Key, ".m4a") + ".flac"
	if err := s.store.Put(ctx, key, io.TeeReader(io.MultiReader(bytes.NewReader(head), resp.Body), hash),
		resp.ContentLength, "audio/flac"); err != nil {
		log.Printf("upload %s: store the FLAC: %v", row.ID, err)
		return "", "", errConvert
	}
	row.Key, row.ContentType, row.Bytes = key, "audio/flac", resp.ContentLength
	row.Audio, _ = json.Marshal(audio)
	return hex.EncodeToString(hash.Sum(nil)), "", nil
}

// flacSeconds is a FLAC's length from its STREAMINFO (fLaC, a block header of type 0, then 34 bytes: the sample rate
// in 20 bits at byte 10, the total samples in 36 bits after the channels and bits); false when b is not one or the
// total is unknown.
func flacSeconds(b []byte) (float64, bool) {
	if len(b) < 42 || string(b[:4]) != "fLaC" || b[4]&0x7f != 0 {
		return 0, false
	}
	info := b[8:]
	rate := uint64(info[10])<<12 | uint64(info[11])<<4 | uint64(info[12])>>4
	total := uint64(info[13]&0x0f)<<32 | uint64(binary.BigEndian.Uint32(info[14:18]))
	if rate == 0 || total == 0 {
		return 0, false
	}
	return round3(float64(total) / float64(rate)), true
}

// inspect reads the object's size and header: the image's size and the object's content hash (md5 hex, the etag of
// cmd.run.execute's image values), or the 422 detail of the failed check. A missing object is a 409.
func (s *Service) inspect(ctx context.Context, row model.Take) (width, height int, etag, detail string, err error) {
	info, err := s.store.Stat(ctx, row.Key)
	if errors.Is(err, storage.ErrNotFound) {
		return 0, 0, "", "", network.NewConflictError("upload not received", nil)
	} else if err != nil {
		return 0, 0, "", "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	}
	if info.Size != row.Bytes {
		return 0, 0, "", "size differs from the declared bytes", nil
	}
	body, err := s.store.Get(ctx, row.Key)
	if err != nil {
		return 0, 0, "", "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	}
	defer body.Close()
	hash := md5.New()
	head, err := io.ReadAll(io.LimitReader(io.TeeReader(body, hash), headBytes))
	if err == nil {
		_, err = io.Copy(hash, body) // the rest, for the hash (at most 300 MB, streamed)
	}
	if err != nil {
		return 0, 0, "", "", network.NewServiceUnavailableError("could not read the upload; try again", err)
	}
	if row.Kind == "audio" {
		detail = checkAudio(head, row.ContentType)
	} else {
		width, height, detail = checkImage(head, row.ContentType)
	}
	return width, height, hex.EncodeToString(hash.Sum(nil)), detail, nil
}

// UploadLimits is GET /uploads/limits (API 1.38): the largest max of a width or height param over the node schemas
// with a Canvas output (contract check.py upload_limits), MaxSide when none is published.
func (s *Service) UploadLimits() dto.UploadLimits {
	side := 0
	for _, schema := range s.registry.Schemas() {
		if !slices.ContainsFunc(schema.Outputs, func(o registry.Port) bool { return o.Type == "Canvas" }) {
			continue
		}
		for _, p := range schema.Params {
			if (p.Name == "width" || p.Name == "height") && p.Max != nil {
				side = max(side, int(*p.Max))
			}
		}
	}
	if side == 0 {
		side = MaxSide
	}
	return dto.UploadLimits{ImageMaxSide: side}
}

// checkAudio checks an audio upload's header (API 1.19): RIFF….WAVE for a wav; an ID3v2 tag or an MPEG audio frame
// sync for an mp3; (1.38) an ftyp box whose major or a compatible brand is M4A for an m4a. Its length is the
// client's (the runner reads the file itself). (1.160) fLaC at 0 for a flac.
func checkAudio(head []byte, contentType string) string {
	if contentType == "audio/mp4" {
		if len(head) < 16 || string(head[4:8]) != "ftyp" {
			return "not a valid m4a file"
		}
		size := min(int(binary.BigEndian.Uint32(head)), len(head))
		for i := 8; i+4 <= size; i += 4 { // the major brand, the minor version (never M4A), the compatible brands
			if string(head[i:i+4]) == "M4A " {
				return ""
			}
		}
		return "not a valid m4a file"
	}
	if contentType == "audio/flac" { // API 1.160
		if len(head) < 4 || string(head[:4]) != "fLaC" {
			return "not a valid flac file"
		}
		return ""
	}
	if contentType == "audio/wav" {
		if len(head) < 12 || string(head[:4]) != "RIFF" || string(head[8:12]) != "WAVE" {
			return "not a valid wav file"
		}
		return ""
	}
	if len(head) < 3 || (string(head[:3]) != "ID3" && (head[0] != 0xFF || head[1]&0xE0 != 0xE0)) {
		return "not a valid mp3 file"
	}
	return ""
}

// checkImage decodes an image header: its upright size, or why it is not a valid image of contentType at most MaxSide
// a side and MaxPixels.
func checkImage(head []byte, contentType string) (int, int, string) {
	config, format, err := image.DecodeConfig(bytes.NewReader(head))
	if err != nil || format != formats[contentType] {
		return 0, 0, "not a valid " + formats[contentType] + " image"
	}
	if config.Width < 1 || config.Height < 1 {
		return 0, 0, "not a valid " + formats[contentType] + " image"
	}
	if config.Width > MaxSide || config.Height > MaxSide {
		return 0, 0, "image is larger than 16384 px"
	}
	if config.Width*config.Height > MaxPixels {
		return 0, 0, "image is larger than 50 MP"
	}
	if format == "jpeg" && jpegOrientation(head) >= 5 { // shown (and decoded by the runner) turned a quarter
		return config.Height, config.Width, ""
	}
	return config.Width, config.Height, ""
}

// jpegOrientation is the EXIF Orientation (1-8) of a JPEG header, 1 without one: the first APP1 Exif segment's IFD0
// tag 0x0112, as Pillow's exif_transpose reads it.
func jpegOrientation(head []byte) int {
	for i := 2; i+4 <= len(head) && head[i] == 0xFF; {
		marker, size := head[i+1], int(binary.BigEndian.Uint16(head[i+2:]))
		if marker == 0xDA || size < 2 { // start of scan: no more header segments
			break
		}
		segment := head[i+4 : min(i+2+size, len(head))]
		if marker == 0xE1 && bytes.HasPrefix(segment, []byte("Exif\x00\x00")) {
			return exifOrientation(segment[6:])
		}
		i += 2 + size
	}
	return 1
}

// exifOrientation reads the Orientation tag of a TIFF structure's first IFD, 1 when absent or out of range.
func exifOrientation(tiff []byte) int {
	if len(tiff) < 8 {
		return 1
	}
	var order binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		order = binary.LittleEndian
	case "MM":
		order = binary.BigEndian
	default:
		return 1
	}
	ifd := int64(order.Uint32(tiff[4:]))
	if ifd+2 > int64(len(tiff)) {
		return 1
	}
	for e, n := int(ifd)+2, int(order.Uint16(tiff[ifd:])); n > 0 && e+12 <= len(tiff); e, n = e+12, n-1 {
		if order.Uint16(tiff[e:]) == 0x0112 {
			if v := int(order.Uint16(tiff[e+8:])); v >= 1 && v <= 8 {
				return v
			}
			return 1
		}
	}
	return 1
}

// videoFacts reads an uploaded MP4's moov box into v (duration, fps, frames, sound) and its display size; the 422
// detail when it is not an H.264 MP4 of at most 600 s.
func (s *Service) videoFacts(ctx context.Context, key string, v *dto.ImportVideo) (int, int, string, error) {
	body, err := s.store.Get(ctx, key)
	if err != nil {
		return 0, 0, "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	}
	defer body.Close()
	f, err := readMP4(body)
	switch {
	case errors.Is(err, errMP4):
		return 0, 0, err.Error(), nil
	case err != nil:
		return 0, 0, "", network.NewServiceUnavailableError("could not reach the object store; try again", err)
	case f.Codec != "avc1" && f.Codec != "avc3":
		return 0, 0, "not an H.264 MP4", nil
	case f.DurationS > dto.MaxAudioS:
		return 0, 0, "video is longer than 600 s", nil
	case f.Width < 1 || f.Height < 1:
		return 0, 0, errMP4.Error(), nil
	}
	v.DurationS, v.FPS, v.Frames, v.HasAudio = f.DurationS, f.FPS, f.Frames, f.HasAudio
	return f.Width, f.Height, "", nil
}
