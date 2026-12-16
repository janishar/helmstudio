// Package config reads the service's environment (see .env.example).
package config

import (
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	helmgoconfig "github.com/helmstudio/helmgo/config"
)

// Env is the service's validated configuration.
type Env struct {
	Port          string
	DatabaseURL   string
	NatsURL       string
	NatsUser      string
	NatsPassword  string
	PublicBaseURL string // base of signed /files/… links (what clients reach: Kong)
	FileURLSecret string
	FileURLTTL    time.Duration
	MaxBodyMB     int64 // cap on any request body (Kong also caps)

	// the object store, read to check an upload and to remove deleted takes' objects (files_service's settings)
	StorageDriver string // s3 | memory
	S3Bucket      string
	S3Region      string
	S3Endpoint    string
	S3AccessKey   string
	S3SecretKey   string
	S3PathStyle   bool

	// RemoteModels is the deployment's switch for remote model providers (API 1.15): off unless 1, true, on or yes (SwitchOn)
	RemoteModels bool

	// PluginDirs are the read-only folders plugins/*/plugin.json are read from (API 1.61; STUDIO_PLUGINS_DIRS, `:`-separated)
	PluginDirs []string
	// MediaToolsURL is the media-tools container an Apple Lossless upload is converted at (API 1.160; STUDIO_MEDIA_TOOLS_URL)
	MediaToolsURL string
	// UserPluginDir is ~/.helm/plugins as mounted read-only (API 1.64; STUDIO_USER_PLUGINS_DIR; "" = none)
	UserPluginDir string
	// App-added hosts (API 1.173, plan 83): the callout user's URL and the callout account's seed, the hostkick user's
	// URL, the stack CA (PEM), all from *_FILE secrets; any missing = app hosts off. StackLink is the link address
	// (Direct), JoinRef the git ref the join command clones, HostsFake adds env fake (helmstudio-test only).
	// ConfigHostsFile is make-secrets' config_hosts (STUDIO_CONFIG_HOSTS_FILE: its path, read at every use).
	ConfigHostsFile string
	NatsCalloutURL  string
	NatsCalloutSeed string
	NatsHostkickURL string
	TLSCA           string
	StackLink       string
	JoinRef         string
	HostsFake       bool
	// CodeChunksTTL is how long a failed or cancelled code shot keeps its chunks (CODE_CHUNKS_DAYS, default 3)
	CodeChunksTTL time.Duration
}

// AppHostsOn says whether every secret app-added hosts need is set.
func (e Env) AppHostsOn() bool {
	return e.NatsCalloutURL != "" && e.NatsCalloutSeed != "" && e.NatsHostkickURL != "" && e.TLSCA != ""
}

// Load resolves *_FILE secrets, then reads every variable with its default. It fails when DATABASE_URL is missing,
// FILE_URL_SECRET is under 16 characters, or a number or duration is invalid.
// SwitchOn reads an on/off switch as pipelines_service does (config.REMOTE_MODELS): 1, true, on or yes, any case.
func SwitchOn(v string) bool {
	return slices.Contains([]string{"1", "true", "on", "yes"}, strings.ToLower(v))
}

func Load() (Env, error) {
	if err := helmgoconfig.LoadFileSecrets(); err != nil {
		return Env{}, err
	}
	e := Env{
		Port:          helmgoconfig.Get("PORT", "8080"),
		DatabaseURL:   os.Getenv("DATABASE_URL"),
		NatsURL:       helmgoconfig.Get("NATS_URL", "nats://nats:4222"),
		NatsUser:      os.Getenv("NATS_USER"),
		NatsPassword:  os.Getenv("NATS_PASSWORD"),
		PublicBaseURL: helmgoconfig.Get("PUBLIC_BASE_URL", "http://localhost:8300"),
		FileURLSecret: os.Getenv("FILE_URL_SECRET"),
		StorageDriver: helmgoconfig.Get("STORAGE_DRIVER", "s3"),
		S3Bucket:      helmgoconfig.Get("S3_BUCKET", "helmstudio"),
		S3Region:      helmgoconfig.Get("S3_REGION", "us-east-1"),
		S3Endpoint:    os.Getenv("S3_ENDPOINT"),
		S3AccessKey:   os.Getenv("S3_ACCESS_KEY_ID"),
		S3SecretKey:   os.Getenv("S3_SECRET_ACCESS_KEY"),
		S3PathStyle:   helmgoconfig.Get("S3_FORCE_PATH_STYLE", "true") == "true",
		RemoteModels:  SwitchOn(os.Getenv("STUDIO_REMOTE_MODELS")),
		PluginDirs:    strings.Split(helmgoconfig.Get("STUDIO_PLUGINS_DIRS", "/plugins"), ":"),
		UserPluginDir: helmgoconfig.Get("STUDIO_USER_PLUGINS_DIR", "/helm-plugins"),
		MediaToolsURL: helmgoconfig.Get("STUDIO_MEDIA_TOOLS_URL", "http://media-tools:8422"),

		NatsCalloutURL:  os.Getenv("NATS_CALLOUT_URL"),
		NatsCalloutSeed: os.Getenv("NATS_CALLOUT_SEED"),
		NatsHostkickURL: os.Getenv("NATS_HOSTKICK_URL"),
		TLSCA:           os.Getenv("STUDIO_TLS_CA"),
		StackLink:       strings.TrimSpace(os.Getenv("STUDIO_STACK_LINK")),
		JoinRef:         helmgoconfig.Get("STUDIO_JOIN_REF", "main"),
		HostsFake:       SwitchOn(os.Getenv("STUDIO_HOSTS_FAKE")),
		ConfigHostsFile: os.Getenv("STUDIO_CONFIG_HOSTS_FILE"),
	}
	var err error
	if e.FileURLTTL, err = time.ParseDuration(helmgoconfig.Get("FILE_URL_TTL", "1h")); err != nil {
		return e, fmt.Errorf("FILE_URL_TTL: %w", err)
	}
	if e.MaxBodyMB, err = strconv.ParseInt(helmgoconfig.Get("MAX_BODY_MB", "1"), 10, 64); err != nil {
		return e, fmt.Errorf("MAX_BODY_MB: %w", err)
	}
	days, err := strconv.ParseFloat(helmgoconfig.Get("CODE_CHUNKS_DAYS", "3"), 64)
	if err != nil || days < 0 {
		return e, fmt.Errorf("CODE_CHUNKS_DAYS: a number of days, 0 or more")
	}
	e.CodeChunksTTL = time.Duration(days * 24 * float64(time.Hour))
	if e.DatabaseURL == "" {
		return e, fmt.Errorf("DATABASE_URL is required")
	}
	if len(e.FileURLSecret) < 16 {
		return e, fmt.Errorf("FILE_URL_SECRET must be set to a random string of 16+ characters")
	}
	return e, nil
}
