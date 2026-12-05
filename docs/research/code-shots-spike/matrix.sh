#!/bin/sh
# Plan 59 phase 0: the worker / size matrix. Appends JSON lines to $R (default results.jsonl).
R=${R:-results.jsonl}; PY=${PY:-python}
run() { "$PY" "$S/render.py" "$@" --out "r/m" | tail -1 >> "$R"; }
for w in 1 2 4 6 8 10 12; do run --page page2d.html --size 1920x1080 --fps 24 --dur 10 --workers $w --chunk-s $(echo "10/$w" | bc -l); done
for w in 1 4 6 8 12; do run --page page2d.html --size 3840x2160 --fps 60 --dur 10 --workers $w --chunk-s $(echo "10/$w" | bc -l); done
for w in 1 2 3 4 6; do run --page page3d.html --size 1920x1080 --fps 24 --dur 10 --workers $w --ss 2 --chunk-s $(echo "10/$w" | bc -l); done
for w in 1 2 3 4 6; do run --page page3d.html --size 3840x2160 --fps 60 --dur 10 --workers $w --ss 1.5 --chunk-s $(echo "10/$w" | bc -l); done
