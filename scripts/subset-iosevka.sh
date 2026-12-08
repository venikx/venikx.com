#!/usr/bin/env nix-shell
#! nix-shell -i bash -p "python3.withPackages (p: [p.fonttools p.brotli])"
# The fontsource Iosevka "latin" file is the whole font (~1 MB per weight).
# Keep the ranges code blocks use: Latin-1, punctuation, arrows, math, box
# drawing, block elements and shapes. Anything else falls back to monospace.
set -euo pipefail
cd "$(dirname "$0")/.."
for weight in 400 700; do
  pyftsubset "node_modules/@fontsource/iosevka/files/iosevka-latin-$weight-normal.woff2" \
    --unicodes='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2190-22FF,U+2500-25FF,U+FFFD' \
    --flavor=woff2 \
    --output-file="src/assets/fonts/iosevka-$weight.woff2"
done
