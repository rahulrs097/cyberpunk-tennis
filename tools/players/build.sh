#!/bin/sh
# Rebuilds models/players. Usage: MAKEHUMAN_PACKS=<ara3d-data>/assets tools/players/build.sh [python with bpy]
# (about two minutes; see README.md for what it needs)
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
PY=${1:-python3}
export PLAYERS_WORK=${PLAYERS_WORK:-/tmp/players-work}
"$PY" -I "$HERE/phil_cloth.py" 22
"$PY" -I "$HERE/phil_parts.py"
"$PY" -I "$HERE/phil_export.py"
"$PY" -I "$HERE/octo.py"
"$PY" -I "$HERE/octo_parts.py"
cp "$PLAYERS_WORK"/out/* "$HERE/../../models/players/"
