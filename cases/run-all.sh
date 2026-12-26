#!/bin/sh
# Regenerates results/ for one runtime: sh run-all.sh js | sh run-all.sh hc
# Run from cases/ with the repo root one level up. hc needs the .NET SDK.
set -e
if [ "$1" = hc ]; then
  dotnet build -c Release -v q >/dev/null
fi
node -e '
  for (const c of require("./cases.json").cases) {
    console.log([c.id, c.doc, ...c.flags].join(" "));
  }
' | while read -r id doc flags; do
  if [ "$1" = hc ]; then
    dotnet bin/Release/net10.0/hc16.dll schema.graphql "$doc" $flags > "results/$id-hotchocolate-16.8.3.json"
  else
    node --experimental-strip-types run-js.mjs .. schema.graphql "$doc" $flags > "results/$id-graphql-js-bb32daf.json"
  fi
done
