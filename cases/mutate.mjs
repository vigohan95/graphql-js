// node cases/mutate.mjs cases . : breaks the saved responses one way at a time and expects check.mjs to fail that case
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [cases, repo] = process.argv.slice(2).map((p) => resolve(p));
const JS = 'graphql-js-bb32daf';
const HC = 'hotchocolate-16.8.3';
const both = (change) => (edit) => {
  edit('case1', JS, change);
  edit('case1', HC, change);
};
const one = (id, runtime, change) => (edit) => edit(id, runtime, change);
const boom = (extra) => ({
  message: 'boom',
  locations: [{ line: 2, column: 3 }],
  ...extra,
});

// [case that must fail, what is wrong, how to break it]
const mutations = [
  ['case1', 'errors added', one('case1', JS, (r) => (r.errors = [boom()]))],
  [
    'case1',
    'errors is an object',
    one('case1', JS, (r) => (r.errors = boom())),
  ],
  [
    'case1',
    'path skips Post.author',
    one(
      'case1',
      HC,
      (r) =>
        (r.data.__search[2].pathsToRoot[3] = [
          'Mutation.publish',
          'User.email',
        ]),
    ),
  ],
  [
    'case1',
    'path starts off root',
    one(
      'case1',
      JS,
      (r) => (r.data.__search[0].pathsToRoot[0] = ['User.email']),
    ),
  ],
  [
    'case1',
    'path ends at the wrong field',
    one(
      'case1',
      JS,
      (r) => (r.data.__search[0].pathsToRoot[0] = ['Query.me', 'User.role']),
    ),
  ],
  [
    'case1',
    'path names a missing field',
    one(
      'case1',
      HC,
      (r) => (r.data.__search[0].pathsToRoot[0] = ['Query.nope']),
    ),
  ],
  [
    'case1',
    'type path ends elsewhere',
    one(
      'case1',
      HC,
      (r) => (r.data.__search[1].pathsToRoot[0] = ['Mutation.publish']),
    ),
  ],
  [
    'case1',
    'same path twice',
    one(
      'case1',
      JS,
      (r) =>
        (r.data.__search[0].pathsToRoot[1] = r.data.__search[0].pathsToRoot[0]),
    ),
  ],
  [
    'case1',
    'all paths dropped',
    one('case1', JS, (r) =>
      r.data.__search.forEach((hit) => (hit.pathsToRoot = [])),
    ),
  ],
  [
    'case1',
    'hit for a coordinate that does not exist',
    one('case1', JS, (r) =>
      Object.assign(r.data.__search[0], {
        coordinate: 'Post.email',
        pathsToRoot: [],
      }),
    ),
  ],
  [
    'case1',
    'search definition names another field',
    one('case1', JS, (r) => (r.data.__search[0].definition.name = 'role')),
  ],
  [
    'case1',
    'search definition has another type',
    one('case1', JS, (r) => (r.data.__search[0].definition.type.name = 'ID')),
  ],
  [
    'case1',
    'search definition missing',
    one('case1', HC, (r) => delete r.data.__search[0].definition),
  ],
  [
    'case1',
    'more hits than first',
    one('case1', JS, (r) => r.data.__search.push(r.data.__search[1])),
  ],
  ['case1', '__search empty', one('case1', JS, (r) => (r.data.__search = []))],
  [
    'case1',
    'User.email not found',
    one('case1', HC, (r) => r.data.__search.pop()),
  ],
  [
    'case1',
    '__definitions kind differs on one side',
    one('case1', HC, (r) => (r.data.__definitions[2].kind = 'INTERFACE')),
  ],
  [
    'case1',
    '__definitions kind wrong on both sides',
    both((r) => (r.data.__definitions[2].kind = 'INTERFACE')),
  ],
  [
    'case1',
    '__definitions name wrong on both sides',
    both((r) => (r.data.__definitions[0].name = 'role')),
  ],
  [
    'case1',
    '__definitions typename wrong on both sides',
    both((r) => (r.data.__definitions[0].__typename = '__InputValue')),
  ],
  [
    'case1',
    '__definitions returns a type for a field on both sides',
    both(
      (r) =>
        (r.data.__definitions[0] = {
          __typename: '__Type',
          typeName: 'email',
          kind: 'OBJECT',
        }),
    ),
  ],
  [
    'case1',
    'query asks for a coordinate that does not exist',
    (edit, dir) => {
      const file = join(dir, 'case1.graphql');
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace('"User.email"', '"Post.email"'),
      );
    },
  ],
  [
    'case2-search',
    'data leaks',
    one('case2-search', HC, (r) => {
      delete r.errors;
      r.data = { __search: [{ coordinate: 'User.email' }] };
    }),
  ],
  [
    'case2-search',
    'execution error instead of a validation error',
    one('case2-search', JS, (r) =>
      Object.assign(r, { data: null, errors: [boom({ path: ['__search'] })] }),
    ),
  ],
  [
    'case2-both',
    'null data next to the errors',
    one(
      'case2-both',
      JS,
      (r) => (r.data = { __search: null, __definitions: null }),
    ),
  ],
  [
    'case2-both',
    'other data next to the errors',
    one('case2-both', HC, (r) => (r.data = { me: { id: '1' } })),
  ],
  [
    'case2-definitions',
    'error points elsewhere',
    one(
      'case2-definitions',
      JS,
      (r) => (r.errors[0].locations = [{ line: 9, column: 9 }]),
    ),
  ],
  [
    'case2-both',
    'no errors at all',
    one('case2-both', HC, (r) => (r.errors = [])),
  ],
  [
    'case2-both',
    'unknown-field errors where a refusal is expected',
    (edit, dir) => swap(dir, 'case2-both', 'case3', JS, false),
  ],
  [
    'case2-both',
    'Hot Chocolate unknown-field errors',
    (edit, dir) => swap(dir, 'case2-both', 'case3', HC, false),
  ],
  [
    'case3',
    'refusal where unknown-field errors are expected',
    (edit, dir) => swap(dir, 'case3', 'case2-both', JS, false),
  ],
  ['case3', 'only one field rejected', one('case3', HC, (r) => r.errors.pop())],
  [
    'case3',
    'one error covering both locations',
    one(
      'case3',
      JS,
      (r) =>
        (r.errors = [
          boom({
            locations: [
              { line: 2, column: 3 },
              { line: 5, column: 3 },
            ],
          }),
        ]),
    ),
  ],
  [
    'case4',
    'coordinate is a list',
    one('case4', HC, (r) => {
      const hit = r.data.__search.find((h) => h.coordinate === 'Boolean');
      hit.coordinate = ['Boolean'];
    }),
    'case4/lr',
  ],
  [
    'case4',
    'graphql-js returns Int, which its own __type says it lacks',
    one('case4', JS, (r) =>
      r.data.__search.push({
        coordinate: 'Int',
        pathsToRoot: [],
        definition: { __typename: '__Type', typeName: 'Int', kind: 'SCALAR' },
      }),
    ),
    'case4/lr',
  ],
  [
    'case4',
    'Int hit described as Float',
    one('case4', HC, (r) => {
      r.data.__search.find(
        (hit) => hit.coordinate === 'Int',
      ).definition.typeName = 'Float';
    }),
    'case4/lr',
  ],
  [
    'case4',
    'Hot Chocolate probe with Int and Float swapped',
    one('types', HC, (r) => {
      [r.data.int, r.data.float] = [r.data.float, r.data.int];
    }),
    'case4/lr',
  ],
  [
    'case4',
    'Hot Chocolate probe with errors',
    one('types', HC, (r) => (r.errors = [boom()])),
    'case4/lr',
  ],
  [
    'case4',
    'graphql-js probe missing',
    (edit, dir) => rmSync(join(dir, 'results', `types-${JS}.json`)),
    'case4/lr',
  ],
  [
    'case4',
    'graphql-js probe replaced by the Hot Chocolate one, plus an Int hit',
    (edit, dir) => {
      cpSync(
        join(dir, 'results', `types-${HC}.json`),
        join(dir, 'results', `types-${JS}.json`),
      );
      edit('case4', JS, (r) =>
        r.data.__search.push({
          coordinate: 'Int',
          pathsToRoot: [],
          definition: { __typename: '__Type', typeName: 'Int', kind: 'SCALAR' },
        }),
      );
    },
    'case4/lr',
  ],
];

function swap(dir, to, from, runtime) {
  cpSync(
    join(cases, 'results', `${from}-${runtime}.json`),
    join(dir, 'results', `${to}-${runtime}.json`),
  );
}

let missed = 0;
// a fourth entry runs that mutation in a sub-folder with its own schema, such as case4/lr
for (const [id, label, mutate, sub = '.'] of mutations) {
  const root = mkdtempSync(join(tmpdir(), 'cases-'));
  cpSync(cases, root, { recursive: true });
  const dir = join(root, sub);
  mutate((caseId, runtime, change) => {
    const file = join(dir, 'results', `${caseId}-${runtime}.json`);
    const response = JSON.parse(readFileSync(file, 'utf8'));
    change(response);
    writeFileSync(file, JSON.stringify(response));
  }, dir);
  const run = spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(cases, 'check.mjs'), repo, dir],
    {
      encoding: 'utf8',
    },
  );
  rmSync(root, { recursive: true });
  const lines = run.stdout.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`FAIL ${id} `));
  // exactly this case must fail, so a mutation cannot pass by breaking something unrelated
  const caught =
    run.status === 1 &&
    at >= 0 &&
    lines.filter((line) => line.startsWith('FAIL')).length === 1;
  missed += caught ? 0 : 1;
  console.log(`${caught ? 'caught' : 'MISSED'}: ${id}, ${label}`);
  console.log(caught ? lines[at + 1] : run.stdout + run.stderr);
}
console.log(
  `${mutations.length - missed}/${mutations.length} mutations caught`,
);
process.exitCode = missed > 0 ? 1 : 0;
