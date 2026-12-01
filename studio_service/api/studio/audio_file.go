package studio

import (
	"context"
	"errors"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
)

// storedFormat is the download format an audio take's file already is ("" for another, such as m4a).
func storedFormat(contentType string) string {
	switch strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0])) {
	case "audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave":
		return "wav"
	case "audio/mpeg", "audio/mp3":
		return "mp3"
	}
	return ""
}

// fileName is the name to save a take as (README, Audio downloads): its title (else its id), unsafe characters as
// "-", at most 200 characters, then the format's extension.
func fileName(title, id, format string) string {
	name := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, strings.TrimSpace(title))
	if name == "" {
		name = id
	}
	if r := []rune(name); len(r) > 200 {
		name = string(r[:200])
	}
	return name + "." + format
}

// audioKey is an audio job's one output (API 1.131).
func audioKey(job mediaRow) string {
	return common.OwnerPrefix(job.OwnerID) + "audio/" + job.ID + "/audio." + deref(job.Format)
}

// TakeFile answers POST /takes/{id}/file (API 1.131): an audio take's file as MP3 or WAV: the stored file when it
// already is that format, else the converted one, else the open job that converts it (a new one when none).
func (s *Service) TakeFile(ctx context.Context, caller common.Caller, id string, body *dto.TakeFileRequest) (dto.TakeFile, error) {
	if !utility.IsUUID(id) {
		return dto.TakeFile{}, errNotFound
	}
	out := dto.TakeFile{Format: body.Format}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, rows, err := loadTakes(ctx, tx, caller.ID, []string{id})
		if err != nil {
			return err
		}
		take, ok := rows[id]
		if !ok {
			return errNotFound
		} else if take.Kind != "audio" {
			return network.NewUnprocessableError("take "+id+" is not audio", nil)
		}
		out.Name = fileName(take.Title, take.ID, body.Format)
		if storedFormat(take.ContentType) == body.Format {
			out.URL = s.signer.Sign(take.Key)
			return nil
		}
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('audio:' || $1 || ':' || $2))`, id, body.Format); err != nil {
			return err
		}
		job, err := one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE kind = 'audio' AND source_take_id = $1
			AND format = $2 AND status IN ('queued', 'running', 'succeeded') ORDER BY created_at DESC LIMIT 1`, id, body.Format)
		if errors.Is(err, errNotFound) {
			env, live := s.mediaEnv(nil)
			if !live {
				return network.NewConflictError(noHost, nil)
			}
			jobID := utility.NewID()
			job, err = insertMediaJob(ctx, tx, mediaRow{ID: jobID, OwnerID: caller.ID, Kind: "audio", Host: env.Host, Env: env.Env,
				SourceTakeID: &take.ID, Format: &body.Format},
				mediaCommand{Kind: "audio", Inputs: []timeline.MediaInput{{Key: take.Key, Kind: "audio"}},
					OutputPrefix: common.OwnerPrefix(caller.ID) + "audio/" + jobID + "/", Audio: &mediaAudio{Format: body.Format}})
		}
		if err != nil {
			return err
		}
		if job.Status == "succeeded" {
			out.URL = s.signer.Sign(audioKey(job))
		} else {
			j := job.dto()
			out.Job = &j
		}
		return nil
	})
	return out, err
}
