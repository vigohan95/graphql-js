// node cases/mutate.mjs cases . : breaks one saved response at a time and expects check.mjs to fail
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [cases, repo] = process.argv.slice(2).map((p) => resolve(p));
const JS = 'graphql-js-bb32daf';
const HC = 'hotchocolate-16.8.3';
const mutations = [
  [
    'case1',
    JS,
    'errors added',
    (r) => {
      r.errors = [{ message: 'boom' }];
    },
  ],
  [
    'case1',
    HC,
    'path skips Post.author',
    (r) => {
      r.data.__search[2].pathsToRoot[3] = ['Mutation.publish', 'User.email'];
    },
  ],
  [
    'case1',
    JS,
    'path starts off root',
    (r) => {
      r.data.__search[0].pathsToRoot[0] = ['User.email'];
    },
  ],
  [
    'case1',
    JS,
    'path ends at wrong field',
    (r) => {
      r.data.__search[0].pathsToRoot[0] = ['Query.me', 'User.role'];
    },
  ],
  [
    'case1',
    HC,
    'path names a missing field',
    (r) => {
      r.data.__search[0].pathsToRoot[0] = ['Query.nope'];
    },
  ],
  [
    'case1',
    HC,
    'type path ends elsewhere',
    (r) => {
      r.data.__search[1].pathsToRoot[0] = ['Mutation.publish'];
    },
  ],
  [
    'case1',
    HC,
    '__definitions kind differs',
    (r) => {
      r.data.__definitions[2].kind = 'INTERFACE';
    },
  ],
  [
    'case1',
    JS,
    '__definitions both wrong the same way',
    (r) => {
      r.data.__definitions[0].name = 'role';
    },
    (r) => {
      r.data.__definitions[0].name = 'role';
    },
  ],
  [
    'case1',
    JS,
    '__search empty',
    (r) => {
      r.data.__search = [];
    },
  ],
  [
    'case2-search',
    HC,
    'data leaks',
    (r) => {
      delete r.errors;
      r.data = { __search: [{ coordinate: 'User.email' }] };
    },
  ],
  [
    'case2-definitions',
    JS,
    'error points elsewhere',
    (r) => {
      r.errors[0].locations = [{ line: 9, column: 9 }];
    },
  ],
  [
    'case2-both',
    HC,
    'no errors at all',
    (r) => {
      r.errors = [];
    },
  ],
  [
    'case3',
    HC,
    'only one field rejected',
    (r) => {
      r.errors.pop();
    },
  ],
];

let wrong = 0;
for (const [id, runtime, label, mutate, mutateOther] of mutations) {
  const dir = mkdtempSync(join(tmpdir(), 'cases-'));
  cpSync(cases, dir, { recursive: true });
  for (const [rt, fn] of [
    [runtime, mutate],
    [runtime === JS ? HC : JS, mutateOther],
  ]) {
    if (fn) {
      const file = join(dir, 'results', `${id}-${rt}.json`);
      const response = JSON.parse(readFileSync(file, 'utf8'));
      fn(response);
      writeFileSync(file, JSON.stringify(response));
    }
  }
  const run = spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(cases, 'check.mjs'), repo, dir],
    { encoding: 'utf8' },
  );
  const lines = run.stdout.split('\n');
  const at = lines.findIndex((line) => line.startsWith(`FAIL ${id} `));
  const ok =
    run.status === 1 &&
    at >= 0 &&
    lines.filter((l) => l.startsWith('FAIL')).length === 1;
  wrong += ok ? 0 : 1;
  console.log(
    `${ok ? 'caught' : 'MISSED'}: ${id} ${runtime} ${label} (exit ${run.status})`,
  );
  console.log(ok ? lines[at + 1] : run.stdout + run.stderr);
}
console.log(`${mutations.length - wrong}/${mutations.length} mutations caught`);
process.exitCode = wrong;
