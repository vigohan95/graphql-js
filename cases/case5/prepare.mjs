// node --experimental-strip-types prepare.mjs <graphql-js checkout>
// Writes schema.graphql: GitHub's public schema as pinned in graphql/ai-wg, minus eight deprecations.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE =
  'https://raw.githubusercontent.com/graphql/ai-wg/552a5d7/benchmark/evaluation/src/schemas/github/schema.graphql';
const SHA256 =
  '3ded26032e8c8a04da7b48e721123d9189083ce7dcdc8bd74c9f791132b10f9e';
// Hot Chocolate refuses a schema where an object deprecates a field its interface does not.
// graphql-js loads it either way, so both runtimes get the same edited file.
const UNDEPRECATE = new Set([
  'Project.id',
  'ProjectCard.id',
  'ProjectColumn.id',
  'PullRequest.databaseId',
  'PullRequestReview.databaseId',
  'PullRequestReviewComment.databaseId',
  'Team.viewerCanSubscribe',
  'Team.viewerSubscription',
]);

const { parse, print, visit } = await import(
  pathToFileURL(resolve(process.argv[2], 'src/index.ts')).href
);
const response = await fetch(SOURCE);
if (!response.ok) {
  throw new Error(`${SOURCE}: ${response.status}`);
}
const sdl = Buffer.from(await response.arrayBuffer());
const digest = createHash('sha256').update(sdl).digest('hex');
if (digest !== SHA256) {
  throw new Error(`schema sha256 is ${digest}, expected ${SHA256}`);
}

let removed = 0;
let owner;
const edited = visit(parse(sdl.toString('utf8')), {
  ObjectTypeDefinition: (node) => {
    owner = node.name.value;
  },
  FieldDefinition: (node) => {
    if (!UNDEPRECATE.has(`${owner}.${node.name.value}`)) {
      return undefined;
    }
    removed++;
    return {
      ...node,
      directives: node.directives.filter(
        (directive) => directive.name.value !== 'deprecated',
      ),
    };
  },
  InterfaceTypeDefinition: () => false,
});
if (removed !== UNDEPRECATE.size) {
  throw new Error(`edited ${removed} fields, expected ${UNDEPRECATE.size}`);
}
writeFileSync('schema.graphql', print(edited) + '\n');
console.log(`schema.graphql written, ${removed} deprecations removed`);
