#!/bin/sh
# Regenerates results/ for one implementation. Run from cases/case7.
#   sh run.sh ours <vigohan95/graphql-js checkout at 7111974>
#   sh run.sh draco <draconitic-labs/graphql-js checkout at e069713>
#   sh run.sh hive <graphql-hive/gateway#2387 checkout at d395e94>  (needs graphql@16 and tsx)
#   sh run.sh hc  (needs the .NET SDK; builds the runner one level up)
set -e
case "$1" in
  ours) out=graphql-js-7111974 ;;
  draco) out=draconitic-e069713 ;;
  hive) out=hive-d395e94 ;;
  hc) out=hotchocolate-16.8.3; (cd .. && dotnet build -c Release -v q >/dev/null) ;;
esac
want=${out##*-}
if [ "$1" != hc ] && [ "$(git -C "$2" rev-parse --short=7 HEAD)" != "$want" ]; then
  echo "$2 is not at $want" >&2
  exit 1
fi
for c in nested:nested renamed:renamed shared:shared control:nested; do
  q=${c%%:*} s=${c#*:}
  case "$1" in
    hc) dotnet ../bin/Release/net10.0/hc16.dll "$s.graphql" "$q.search.graphql" ;;
    hive) npx tsx run-hive.ts "$2/packages/semantic-introspection" "$s.graphql" "$q.search.graphql" ;;
    *) node --experimental-strip-types run-js.mjs "$1" "$2" "$s.graphql" "$q.search.graphql" ;;
  esac > "results/$q-$out.json.tmp"
  mv "results/$q-$out.json.tmp" "results/$q-$out.json"
done
