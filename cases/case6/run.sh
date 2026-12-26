#!/bin/sh
# Regenerates results/ for one runtime: sh run.sh js <checkout> <commit> | sh run.sh hc
# Run from cases/case6 after ../case5/prepare.mjs has written schema.graphql here.
# hc builds the runner one level up and needs the .NET SDK.
set -e
if [ "$1" = hc ]; then
  (cd .. && dotnet build -c Release -v q >/dev/null)
  dotnet ../bin/Release/net10.0/hc16.dll schema.graphql search.graphql > results/search-hotchocolate-16.8.3.json
else
  node --experimental-strip-types ../run-js.mjs "$2" schema.graphql search.graphql > "results/search-graphql-js-$3.json"
fi
