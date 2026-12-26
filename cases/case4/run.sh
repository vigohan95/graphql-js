#!/bin/sh
# Regenerates */results/ for one runtime: sh run.sh js | sh run.sh hc
# Run from cases/case4. hc builds the runner one level up and needs the .NET SDK.
set -e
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
      node --experimental-strip-types ../run-js.mjs ../.. "$order/schema.graphql" "$doc.graphql" > "${out}graphql-js-bb32daf.json"
    fi
  done
done
