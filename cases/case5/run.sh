#!/bin/sh
# Regenerates results/ for one runtime: sh run.sh js <checkout> <commit> | sh run.sh hc
# Run from cases/case5 after prepare.mjs has written schema.graphql.
# hc builds the runner one level up and needs the .NET SDK.
set -e
if [ "$1" = hc ]; then
  (cd .. && dotnet build -c Release -v q >/dev/null)
fi
for q in q1 q2 q3 q4 q5; do
  if [ "$1" = hc ]; then
    dotnet ../bin/Release/net10.0/hc16.dll schema.graphql "$q.graphql" > "results/$q-hotchocolate-16.8.3.json"
  else
    node --experimental-strip-types ../run-js.mjs "$2" schema.graphql "$q.graphql" > "results/$q-graphql-js-$3.json"
  fi
done
