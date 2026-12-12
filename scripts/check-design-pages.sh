#!/usr/bin/env bash
# Render DESIGN.md with pandoc and headless Chrome (11 pt Helvetica, 0.75 in margins) and
# fail if it exceeds two pages on Letter or A4. Requires pandoc and Google Chrome locally.
set -euo pipefail
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
status=0
for size in Letter A4; do
  cat > "$work/style.css" <<CSS
@page { size: $size; margin: 0.75in; }
html, body { max-width: none !important; margin: 0 !important; padding: 0 !important; }
body { font-family: Helvetica, Arial, sans-serif; font-size: 11pt; line-height: 1.35; }
header#title-block-header { display: none; }
h1 { font-size: 18pt; margin: 0 0 6pt; } h2 { font-size: 13pt; margin: 10pt 0 4pt; } p, ul { margin: 4pt 0; }
table { border-collapse: collapse; font-size: 10pt; } td, th { border: 1px solid #999; padding: 2px 4px; }
code { font-size: 9.5pt; }
CSS
  pandoc DESIGN.md -s --metadata title=" " -c "$work/style.css" -o "$work/design.html"
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="$work/design.pdf" "file://$work/design.html" 2>/dev/null
  pages=$(python3 -c "import re,sys; print(len(re.findall(rb'/Type\s*/Page[^s]', open(sys.argv[1],'rb').read())))" "$work/design.pdf")
  echo "DESIGN.md $size: $pages page(s)"
  [ "$pages" -le 2 ] || status=1
done
exit $status
