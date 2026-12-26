#!/bin/sh
# Regenerates */results/ for one runtime: sh run.sh js [checkout commit] | sh run.sh hc
# Run from cases/case4. js defaults to this checkout at bb32daf; pass another
# checkout of the prototype and its commit to save that one's answers next to it.
# hc builds the runner one level up and needs the .NET SDK.
set -e
repo="${2:-../..}"
commit="${3:-bb32daf}"
if [ "$1" = hc ]; then
  (cd .. && dotnet build -c Release -v q >/dev/null)
fi
for order in lr rl wide; do
  for doc in search types; do
    out="$order/results/$doc-"
    [ "$doc" = search ] && out="$order/results/case4-"
    if [ "$1" = hc ]; then
      dotnet ../bin/Release/net10.0/hc16.dll "$order/schema.graphql" "$doc.graphql" > "${out}hotchocolate-16.8.3.json"
    else
      node --experimental-strip-types ../run-js.mjs "$repo" "$order/schema.graphql" "$doc.graphql" > "${out}graphql-js-$commit.json"
    fi
  done
done
