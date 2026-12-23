#!/usr/bin/env bash
# Clean up photos with puhasta.sh and combine them into one A4 PDF.
# Usage: ./puhasta_pdf.sh [-l BLACK,WHITE] [-o out.pdf] file.jpg [file2.jpg ...]
#
# Pages are ordered by number (hanon_2 before hanon_10), not plain alphabet.
# Default output name comes from the first file without its _N suffix,
# e.g. hanon_1.jpg -> hanon.pdf. The cleaned <name>_bw.jpg files are kept.
# -l is passed on to puhasta.sh (see its help for tuning).

set -euo pipefail

dir="$(dirname "$0")"
levels=()
out=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        -l) levels=(-l "$2"); shift 2 ;;
        -o) out="$2"; shift 2 ;;
        *) break ;;
    esac
done

if [[ $# -eq 0 ]]; then
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
fi

# Skip earlier outputs so that e.g. hanon_*.jpg doesn't pick up hanon_1_bw.jpg
mapfile -t files < <(printf '%s\n' "$@" | grep -v '_bw\.[^.]*$' | sort -V)

if [[ -z "$out" ]]; then
    base="${files[0]%.*}"
    out="${base%_[0-9]*}.pdf"
fi

"$dir/puhasta.sh" "${levels[@]}" "${files[@]}"

bw=()
for f in "${files[@]}"; do
    bw+=("${f%.*}_bw.jpg")
done

img2pdf --pagesize A4 --fit into "${bw[@]}" -o "$out"
echo "${#bw[@]} pages -> $out"
