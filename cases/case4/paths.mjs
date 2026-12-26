// node paths.mjs > results.txt
// Lists the hits and paths each runtime returned in each order, so the counts and order can be read side by side.
import { readFileSync } from 'node:fs';

for (const order of ['lr', 'rl', 'wide']) {
  const { runtimes } = JSON.parse(readFileSync(`${order}/cases.json`, 'utf8'));
  console.log(`== ${order}`);
  for (const runtime of runtimes) {
    const file = `${order}/results/case4-${runtime}.json`;
    const hits = JSON.parse(readFileSync(file, 'utf8')).data.__search;
    console.log(`${runtime}: ${hits.map((hit) => hit.coordinate).join(', ')}`);
    for (const hit of hits) {
      console.log(`  ${hit.coordinate} ${hit.pathsToRoot.length}`);
      for (const path of hit.pathsToRoot) {
        console.log(`    ${path.join(' > ')}`);
      }
    }
  }
}
