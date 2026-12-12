# StorageBar

Settings › Storage's bars and size rows (plan 78, docs/mock/Storage.dc.html ST1-ST6). Built in
`web_service/components/storage.tsx` (helpers `web_service/lib/storage.ts`; `.sbar`, `.shim`, `.rows > li.sub`, `.rows >
li.dash` in `globals.css`).

- Kind bar (`sbar`): 12px, radius 999 on `s4`, segments 2px apart, each at least 4px wide so a small kind still
  shows; a `lg` legend under it (8px squares, radius 3, 12px `t2`). Kinds: Models `a1`, Takes & media `kind-image`,
  Database `kind-sound`, Caches `kind-voice`, App `t2`. A user's bar is by take kind: Video `kind-video`, Audio
  `kind-music`, Images `kind-image`, Thumbnails `t2`.
- Its card: a `hc` panel, `sl` title ("helmstudio", "Your takes") and the total right in 15px mono.
- Disk card (`dk`): `s2`, radius 18 / 6, a 20px lucide `HardDrive` in `t2`, the name (13px 600), "229 GB free of
  994 GB" right in mono `sub`, then a bar: helmstudio `a1`, Other `ln`, free the track. Not connected: no bar, a 1px
  `ln` ring on no fill, "Not connected".
- Size rows: RowList rows with a kind square (10px, radius 3), the name, tags, a count (12px mono `t2`), the size
  (13px 500 mono, right, min 64px) and ⋯. An open row lists sub-rows 34px tall, 38px in; "34 more" and Thumbnails have
  no menu; a dashed row for what is not the app's ("Not helmstudio's").
- Measuring: the header says "Measuring…" with a 14px spinner (`a1` arc); unknown sizes are the shimmer (56 × 12,
  radius 6), the kind bar a shimmer track; known ones show at once.
- Sizes in decimal GB (Finder's), one decimal ("0.4 GB", "140.6 GB"); totals, kind rows and drive tags whole from 100 GB
  ("642 GB"); under 0.05 GB "<0.1 GB". Disks in whole GB cut down ("994 GB"), TB from 1,000 GB ("1 TB", "1.8 TB").
- Models tags only when its folders span more than one drive ("272 GB here", "370 GB on ALI T9", warn tone with
  " · not connected"); App opens to Runner envs, Home, VM (net of takes and the database), Bundle. "Deleted, not yet
  freed" is a row after the take kinds only when some wait for the sweep. Several hosts: a Disks card, bar and rows per
  host, titled "· <host>", this Mac first; Takes & media and Database in the first.

The consumer provides the kinds (label, colour token, bytes, count) and the disks.
