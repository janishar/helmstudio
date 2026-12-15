package dto

import (
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// App-added hosts (API 1.173, plan 83; contracts/README.md "App-added hosts").

var (
	// AppHostName is an app-added host's name (its id for good).
	AppHostName = regexp.MustCompile(`^[a-z][a-z0-9]{1,15}$`)
	sshTarget   = regexp.MustCompile(`^[A-Za-z0-9._-]+@[A-Za-z0-9.:_-]+$`)
)

// HostSSH is where the stack's machine reaches a new machine by SSH (the tunnel line).
type HostSSH struct {
	Target string `json:"target"`
	Port   int    `json:"port"` // absent (0) = 22
}

func (s *HostSSH) validate() string {
	if s == nil {
		return ""
	}
	if len(s.Target) < 3 || len(s.Target) > 200 || !sshTarget.MatchString(s.Target) {
		return "ssh.target must be user@address"
	}
	if s.Port < 0 || s.Port > 65535 {
		return "ssh.port must be 1-65535"
	}
	if s.Port == 0 {
		s.Port = 22
	}
	return ""
}

// LabelOf trims a label; blank is nil.
func LabelOf(label *string) *string {
	if label == nil || strings.TrimSpace(*label) == "" {
		return nil
	}
	l := strings.TrimSpace(*label)
	return &l
}

func labelValid(label *string) string {
	if l := LabelOf(label); l != nil && utf8.RuneCountInString(*l) > 40 {
		return "label must be at most 40 characters"
	}
	return ""
}

func linkValid(link string, ssh *HostSSH) string {
	switch {
	case link != "tunnel" && link != "direct":
		return "link must be tunnel or direct"
	case link == "tunnel" && ssh == nil:
		return "ssh is needed for a tunnel"
	}
	return ssh.validate()
}

// HostAdd is POST /admin/hosts.
type HostAdd struct {
	Name    string   `json:"name"`
	Label   *string  `json:"label"`
	Machine string   `json:"machine"`
	Link    string   `json:"link"`
	SSH     *HostSSH `json:"ssh"`
}

// Validate checks the name, label, machine and link.
func (b *HostAdd) Validate() string {
	switch {
	case !AppHostName.MatchString(b.Name):
		return "name must be 2-16 lower-case letters and digits, starting with a letter"
	case b.Name == "mac" || b.Name == "fake":
		return b.Name + " is reserved"
	case b.Machine != "nvidia" && b.Machine != "mac":
		return "machine must be nvidia or mac"
	}
	if why := labelValid(b.Label); why != "" {
		return why
	}
	return linkValid(b.Link, b.SSH)
}

// HostCommandPost is POST /admin/hosts/{host}/command (optional): link and ssh change, absent = as before.
type HostCommandPost struct {
	Link *string  `json:"link"`
	SSH  *HostSSH `json:"ssh"`
}

// Validate checks the link and ssh given.
func (b *HostCommandPost) Validate() string {
	if b.Link != nil && *b.Link != "tunnel" && *b.Link != "direct" {
		return "link must be tunnel or direct"
	}
	return b.SSH.validate()
}

// HostLabelPut is PATCH /admin/hosts/{host}.
type HostLabelPut struct {
	Label *string `json:"label"`
}

// Validate checks the label's length.
func (b *HostLabelPut) Validate() string { return labelValid(b.Label) }

// HostLabel answers PATCH /admin/hosts/{host}.
type HostLabel struct {
	Host  string  `json:"host"`
	Label *string `json:"label"`
}

// HostMachine is an app-added host (HostList.machines, HostCommand.host).
type HostMachine struct {
	Host      string     `json:"host"`
	Label     *string    `json:"label"`
	Machine   string     `json:"machine"`
	Link      string     `json:"link"`
	SSH       *HostSSH   `json:"ssh"`
	Join      *string    `json:"join"` // waiting | joining | expired | null = joined
	ExpiresAt *time.Time `json:"expires_at"`
	JoinedAt  *time.Time `json:"joined_at"`
	CreatedAt time.Time  `json:"created_at"`
}

// HostCommand answers Add and Copy command, once: the command holds the one-time token, never a key.
type HostCommand struct {
	Host         HostMachine `json:"host"`
	Command      string      `json:"command"`
	StackCommand *string     `json:"stack_command"`
	ExpiresAt    time.Time   `json:"expires_at"`
}

// LinkValid checks a link kind with its ssh (HostCommandPost after merging with the row).
func LinkValid(link string, ssh *HostSSH) string { return linkValid(link, ssh) }
