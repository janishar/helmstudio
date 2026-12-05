#!/bin/sh
# Plan 59 phase 0: capture, encoder and supersample variants at the chosen worker counts.
R=${R:-results2.jsonl}; PY=${PY:-python}
run() { "$PY" "$S/render.py" "$@" --out "r/m2" | tail -1 >> "$R"; }
K="--size 3840x2160 --fps 60 --dur 10 --workers 6 --chunk-s 1.67"
run --page page2d.html $K --enc none
run --page page2d.html $K --preset veryfast
run --page page2d.html $K --preset medium
run --page page2d.html $K --enc vt
run --page page2d.html $K --cap blob
run --page page2d.html --size 1920x1080 --fps 24 --dur 10 --workers 6 --chunk-s 1.67 --enc none
run --page page2d.html --size 1920x1080 --fps 24 --dur 10 --workers 6 --chunk-s 1.67 --cap blob
run --page page3d.html --size 3840x2160 --fps 60 --dur 10 --workers 4 --chunk-s 2.5 --ss 1.5 --enc none
run --page page3d.html --size 3840x2160 --fps 60 --dur 10 --workers 4 --chunk-s 2.5 --ss 2
run --page page3d.html --size 1920x1080 --fps 24 --dur 10 --workers 4 --chunk-s 2.5 --ss 2 --enc none
run --page page2d.html --size 3840x2160 --fps 60 --dur 60 --workers 6 --chunk-s 10
run --page page3d.html --size 3840x2160 --fps 60 --dur 60 --workers 4 --chunk-s 15 --ss 1.5
