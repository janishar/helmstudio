# StorageBar

Settings › Storage's bars and size rows (plan 78, docs/mock/Storage.dc.html ST1-ST6). Board only, not built.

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
- Sizes in decimal GB (Finder's), one decimal under 1,000.

The consumer provides the kinds (label, colour token, bytes, count) and the disks.
