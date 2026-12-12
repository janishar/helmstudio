package dto

import "encoding/json"

// Storage (API 1.167, contracts/README.md "Storage"): GET /storage and the admin's measure and clear-caches.

// Storage is GET /storage: the caller's takes (an admin's: every user's); admins also get the database and the hosts.
type Storage struct {
	Takes         StorageTakes  `json:"takes"`
	DatabaseBytes *int64        `json:"database_bytes,omitempty"`
	Hosts         []HostStorage `json:"hosts,omitempty"`
}

// StorageTakes is ready, not deleted takes by kind (video, audio, image, thumbnails, always in that order).
type StorageTakes struct {
	Count   int64         `json:"count"`
	Bytes   int64         `json:"bytes"`
	Kinds   []StorageKind `json:"kinds"`
	Deleted *StorageCount `json:"deleted,omitempty"`
}

// StorageKind is one kind's takes.
type StorageKind struct {
	Kind  string `json:"kind"`
	Count int64  `json:"count"`
	Bytes int64  `json:"bytes"`
}

// StorageCount is soft deleted takes the sweep has not removed yet.
type StorageCount struct {
	Count int64 `json:"count"`
	Bytes int64 `json:"bytes"`
}

// HostStorage is a host's `storage` report as studio passes it on, plus online, the app's net size and the total.
type HostStorage struct {
	Host       string          `json:"host"`
	Online     bool            `json:"online"`
	MeasuredAt *string         `json:"measured_at,omitempty"`
	Measuring  bool            `json:"measuring"`
	Disks      json.RawMessage `json:"disks"`
	Models     json.RawMessage `json:"models,omitempty"`
	Caches     *StorageCaches  `json:"caches,omitempty"`
	App        *StorageApp     `json:"app,omitempty"`
	Bytes      *int64          `json:"bytes,omitempty"`
}

// StorageCaches is what Clear caches deletes.
type StorageCaches struct {
	Bytes     int64   `json:"bytes"`
	Loras     int64   `json:"loras"`
	Downloads int64   `json:"downloads"`
	Path      *string `json:"path,omitempty"`
}

// StorageApp is the Mac app's files.
type StorageApp struct {
	Bytes  int64   `json:"bytes"`
	Home   *int64  `json:"home,omitempty"`
	Envs   *int64  `json:"envs,omitempty"`
	VM     *int64  `json:"vm,omitempty"`
	Bundle *int64  `json:"bundle,omitempty"`
	Path   *string `json:"path,omitempty"`
}

// StorageMeasure is POST /admin/storage/measure's body (host absent: every host with a report).
type StorageMeasure struct {
	Host *string `json:"host"`
}

// Validate checks host's length.
func (b *StorageMeasure) Validate() string {
	if b.Host != nil {
		return storageHost(*b.Host)
	}
	return ""
}

// StorageClear is POST /admin/storage/clear-caches's body.
type StorageClear struct {
	Host string `json:"host"`
}

// Validate checks host's length.
func (b *StorageClear) Validate() string { return storageHost(b.Host) }

// storageHost checks a host name: 1 to 64 characters.
func storageHost(host string) string {
	if host == "" || len(host) > 64 {
		return "host must be 1 to 64 characters"
	}
	return ""
}

// StorageAsked is the measure's and clear's 202: the hosts asked.
type StorageAsked struct {
	Hosts []string `json:"hosts"`
}
