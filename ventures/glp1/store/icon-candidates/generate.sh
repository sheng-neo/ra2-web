#!/bin/sh
set -eu

DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
swift "$DIR/a.swift" "$DIR/a.png"
swift "$DIR/b.swift" "$DIR/b.png"
swift "$DIR/c.swift" "$DIR/c.png"
