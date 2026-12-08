package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The Mac app's studio signs /files/ links with PUBLIC_BASE_URL (https, self-signed): the CLI sends them to its own
// address instead.
func TestPutAbsoluteFilesLink(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Method + " " + r.URL.RequestURI()
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()
	c := &client{cfg: config{URL: srv.URL}, http: srv.Client()}
	if err := c.put(context.Background(), "https://127.0.0.1:8320/files/u/o/a.png?sig=x%2By&exp=1", strings.NewReader("hi"), 2, "image/png"); err != nil {
		t.Fatal(err)
	}
	if got != "PUT /files/u/o/a.png?sig=x%2By&exp=1" {
		t.Fatal(got)
	}
	if l, _ := c.fileLink("https://cdn.example/other.png"); l != "https://cdn.example/other.png" {
		t.Fatal(l)
	}
}
