// node compare.mjs > results.txt
// Puts the two runtimes' paths side by side for the hits both returned, since the rankings rarely agree.
import { readFileSync } from 'node:fs';

const { runtimes, cases } = JSON.parse(readFileSync('cases.json', 'utf8'));
const [js, hc] = runtimes;
const hitsOf = (id, runtime) =>
  JSON.parse(readFileSync(`results/${id}-${runtime}.json`, 'utf8')).data
    .__search;
const shortest = (paths) => Math.min(...paths.map((path) => path.length));
const show = (paths) => paths[0].join(' > ');

const total = { shared: 0, both: 0, same: 0, jsOnly: 0, hcOnly: 0 };
const most = { [js]: 0, [hc]: 0 };
const lines = [];
for (const { id, doc } of cases) {
  const query = readFileSync(doc, 'utf8').match(/query: "([^"]*)"/)[1];
  const mine = hitsOf(id, js);
  const theirs = new Map(hitsOf(id, hc).map((hit) => [hit.coordinate, hit]));
  let shared = 0;
  for (const runtime of runtimes) {
    for (const hit of hitsOf(id, runtime)) {
      most[runtime] = Math.max(most[runtime], hit.pathsToRoot.length);
    }
  }
  for (const hit of mine) {
    const other = theirs.get(hit.coordinate);
    if (!other) {
      continue;
    }
    shared++;
    const a = hit.pathsToRoot;
    const b = other.pathsToRoot;
    if (a.length > 0 && b.length > 0) {
      total.both++;
      if (shortest(a) === shortest(b)) {
        total.same++;
      } else {
        lines.push(
          `${id} ${hit.coordinate}: shortest ${shortest(a)} vs ${shortest(b)}`,
          `  ${js}: ${show(a)}`,
          `  ${hc}: ${show(b)}`,
        );
      }
    } else if (a.length > 0) {
      total.jsOnly++;
      lines.push(
        `${id} ${hit.coordinate}: no path from ${hc}`,
        `  ${js}: ${show(a)}`,
      );
    } else if (b.length > 0) {
      total.hcOnly++;
      lines.push(
        `${id} ${hit.coordinate}: no path from ${js}`,
        `  ${hc}: ${show(b)}`,
      );
    }
  }
  total.shared += shared;
  console.log(
    `${id} "${query}": ${mine.length} and ${theirs.size} hits, ${shared} shared`,
  );
}
console.log(`most paths for one hit: ${js} ${most[js]}, ${hc} ${most[hc]}`);
console.log(
  `shared hits ${total.shared}: both give paths ${total.both} (same shortest length ${total.same}), only ${js} ${total.jsOnly}, only ${hc} ${total.hcOnly}`,
);
console.log(lines.join('\n'));
