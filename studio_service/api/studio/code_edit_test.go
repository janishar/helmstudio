package studio

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"

	"github.com/helmstudio/studio_service/api/studio/model"
)

// copyStore copies keys it holds (else ErrNotFound) and records deletes.
type copyStore struct {
	storage.Store
	have    map[string]bool
	copied  []string
	deleted []string
}

func (s *copyStore) Copy(_ context.Context, src, dst string) error {
	if !s.have[src] {
		return storage.ErrNotFound
	}
	s.copied = append(s.copied, dst)
	return nil
}

func (s *copyStore) Delete(_ context.Context, keys ...string) error {
	s.deleted = append(s.deleted, keys...)
	return nil
}

// An Edit copies the earlier run's inputs by key; one gone since is 422 "inputs: <name> is gone" and the copies made
// before it are dropped; a video key outside the owner's code folder is refused.
func TestCopyEditInputs(t *testing.T) {
	var m codeManifest
	if err := json.Unmarshal([]byte(`{"inputs": [
		{"take_id": "t1", "path": "inputs/logo.png", "kind": "image"},
		{"take_id": "t2", "path": "inputs/song.wav", "kind": "audio"}]}`), &m); err != nil {
		t.Fatal(err)
	}
	from := model.Run{ID: "r1", OwnerID: "o1"}
	store := &copyStore{have: map[string]bool{"u/o1/code/r1/in/logo.png": true}}
	s := &Service{store: store}
	_, err := s.copyEditInputs(context.Background(), from, m, "r2")
	var ae *network.APIError
	if !errors.As(err, &ae) || ae.Code != 422 || ae.Message != "inputs: song is gone: make it again" {
		t.Fatalf("err %v", err)
	}
	if len(store.deleted) != 1 || store.deleted[0] != "u/o1/code/r2/in/logo.png" {
		t.Fatalf("deleted %v", store.deleted)
	}
	store.have["u/o1/code/r1/in/song.wav"] = true
	got, err := s.copyEditInputs(context.Background(), from, m, "r3")
	if err != nil || len(got) != 2 || got[1].Name != "song" || got[1].Key != "u/o1/code/r3/in/song.wav" {
		t.Fatalf("got %v %v", got, err)
	}
	m.Inputs[0].Kind, m.Inputs[0].Key = "video", "u/o2/code/x/in/clip.mp4"
	if _, err := s.copyEditInputs(context.Background(), from, m, "r4"); err == nil || err.Error() != "inputs: logo is not yours" {
		t.Fatalf("another owner's video: %v", err)
	}
}
