package studio

import (
	"context"
	"net"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/common"
)

// Plan 63 row 3: a local server reserves its memory only while its port answers. probeServers runs beside the
// dispatcher's ticks (never inside its transaction): every ProbeEvery it TCP-connects to each enabled server's base_url
// host:port; one that refuses or does not answer within ProbeTimeout holds nothing until it answers again. A server
// never probed (studio just started, or just added) counts as up.
const (
	ProbeEvery   = 5 * time.Second
	ProbeTimeout = 300 * time.Millisecond
)

// probeServers probes until ctx ends.
func (d *Dispatcher) probeServers(ctx context.Context) {
	tick := time.NewTicker(ProbeEvery)
	defer tick.Stop()
	for {
		d.ProbeServers(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// ProbeServers probes each enabled server once and keeps the answers for the next admissions (tests call it alone).
// The dials run after the read's transaction ended; a failed read keeps the last answers.
func (d *Dispatcher) ProbeServers(ctx context.Context) {
	var servers []struct{ Name, BaseURL string }
	err := common.System(ctx, d.pool, func(tx pgx.Tx) (err error) {
		servers, err = collect[struct{ Name, BaseURL string }](ctx, tx, `SELECT name, base_url FROM providers
			WHERE kind = 'server' AND enabled AND host IS NOT NULL AND memory_gb IS NOT NULL`)
		return err
	})
	if err != nil {
		return
	}
	down := map[string]bool{}
	for _, s := range servers {
		if !portAnswers(ctx, s.BaseURL) {
			down[s.Name] = true
		}
	}
	d.mu.Lock()
	d.down = down
	d.mu.Unlock()
}

// downServers is the enabled servers (by provider name) whose port did not answer the last probe (nil before any).
func (d *Dispatcher) downServers() map[string]bool {
	if d == nil {
		return nil
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.down // replaced whole by each probe, never written in place
}

// portAnswers says whether base_url's host:port (80 or 443 by scheme when it names none) takes a TCP connection
// within ProbeTimeout. An unparsable base_url counts as up (it is checked when saved).
func portAnswers(ctx context.Context, baseURL string) bool {
	u, err := url.Parse(baseURL)
	if err != nil || u.Hostname() == "" {
		return true
	}
	port := u.Port()
	if port == "" {
		port = "80"
		if u.Scheme == "https" {
			port = "443"
		}
	}
	dialer := net.Dialer{Timeout: ProbeTimeout}
	conn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
	if err != nil {
		return false
	}
	conn.Close()
	return true
}
