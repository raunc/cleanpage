#!/usr/bin/env bash
# Turn photos of sheet music into black notes on a clean white background.
# Usage: ./puhasta.sh [-l BLACK,WHITE] file.jpg [file2.jpg ...]
# Writes <name>_bw.jpg next to each input; originals are not touched.
#
# How it works: the paper brightness is estimated per region (notes are
# removed with a morphological close on a downscaled copy), and the image is
# divided by it, which evens out uneven lighting. Pure white areas you already
# cleaned up are excluded from that estimate so they don't cause gray bands.
# Then -level maps BLACK% and darker to black and WHITE% and lighter to white.
# Finally every non-white pixel connected to the image edge through other
# non-white pixels is turned white, to remove background around the page.
#
# Tuning: notes too faint -> raise BLACK (e.g. 55); background still grayish
# -> lower WHITE (e.g. 88).

set -euo pipefail

levels="45,92"
if [[ "${1:-}" == "-l" ]]; then
    levels="$2"
    shift 2
fi
black="${levels%,*}"
white="${levels#*,}"

if [[ $# -eq 0 ]]; then
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
fi

# PUHASTA_EXT=pgm writes lossless output; the web app's tests use it as reference.
ext="${PUHASTA_EXT:-jpg}"

for f in "$@"; do
    out="${f%.*}_bw.$ext"
    size=$(convert "$f[0]" -auto-orient -format '%wx%h' info:)
    convert "$f" -auto-orient -colorspace Gray \
        \( +clone -fuzz 4% -fill black -opaque white \
           -resize 12.5% -morphology Close Disk:6 -blur 0x3 -resize "${size}!" \) \
        -compose Divide_Src -composite \
        -level "${black}%,${white}%" \
        \( +clone -colorspace sRGB -fill black +opaque white \
           -compose Over -bordercolor black -border 1 \
           -fill red -draw "color 0,0 floodfill" -shave 1x1 \
           -fill black +opaque red -fill white -opaque red -colorspace Gray \) \
        -compose Lighten -composite \
        -quality 92 "$out"
    echo "$f -> $out"
done
