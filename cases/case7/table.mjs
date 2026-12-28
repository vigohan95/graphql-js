// node table.mjs: prints the pathsToRoot each implementation returned, from results/
import { readdirSync, readFileSync } from 'node:fs';

const targets = [
  ['nested', 'IssueMetaInput.labelIds'],
  ['renamed', 'IssuePatch.title'],
  ['shared', 'IssueRef.number'],
  ['shared', 'RepoRef.owner'],
  ['control', 'Issue.id'],
];
const impls = [
  ...new Set(
    readdirSync(new URL('results/', import.meta.url)).map((f) =>
      f.replace(/^[a-z]+-/, '').replace(/\.json$/, ''),
    ),
  ),
].sort();

console.log(`| target | ${impls.join(' | ')} |`);
console.log(`| --- |${' --- |'.repeat(impls.length)}`);
for (const [q, coordinate] of targets) {
  const cells = impls.map((impl) => {
    const res = JSON.parse(
      readFileSync(new URL(`results/${q}-${impl}.json`, import.meta.url)),
    );
    if (res.errors) return 'error';
    const hit = res.data.__search.find((h) => h.coordinate === coordinate);
    if (!hit) return 'not returned';
    if (hit.pathsToRoot.length === 0) return '`[]`';
    return hit.pathsToRoot
      .map((p) => '`' + p.map((s) => s.replace(/^.*?\./, '')).join(' > ') + '`')
      .join('<br>');
  });
  console.log(`| ${coordinate} | ${cells.join(' | ')} |`);
}
