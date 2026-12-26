// node cases/mutate.mjs cases . : breaks the saved responses one way at a time and expects check.mjs to fail that case
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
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
// the prototype after it stopped merging routes that share a field, saved for case 4 only
const JS_FIXED = 'graphql-js-7111974';
const email = (r) => r.data.__search.find((h) => h.coordinate === 'User.email');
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
  [
    'case4',
    'fixed graphql-js loses the second route to User.email again',
    one('case4', JS_FIXED, (r) => email(r).pathsToRoot.pop()),
    'case4/lr',
  ],
  [
    'case4',
    'fixed graphql-js returns the two routes in the other order',
    one('case4', JS_FIXED, (r) => email(r).pathsToRoot.reverse()),
    'case4/rl',
  ],
  [
    'case4',
    'fixed graphql-js answer replaced by the one from before the fix',
    (edit, dir) =>
      cpSync(
        join(dir, 'results', `case4-${JS}.json`),
        join(dir, 'results', `case4-${JS_FIXED}.json`),
      ),
    'case4/wide',
  ],
  [
    'case4',
    'Hot Chocolate returns a sixth route through featured',
    one('case4', HC, (r) =>
      email(r).pathsToRoot.push([
        'Query.featured',
        'Post.author',
        'User.email',
      ]),
    ),
    'case4/wide',
  ],
  [
    'case4',
    'no paths pinned for the fixed graphql-js',
    (edit, dir) => {
      const file = join(dir, 'cases.json');
      const spec = JSON.parse(readFileSync(file, 'utf8'));
      delete spec.cases[0].paths['User.email'][JS_FIXED];
      writeFileSync(file, JSON.stringify(spec));
    },
    'case4/lr',
  ],
  [
    'case1',
    'path returns to an output field after an input field',
    one(
      'case1',
      JS,
      (r) =>
        (r.data.__search[0].pathsToRoot[0] = [
          'Query.search',
          'SearchFilter.role',
          'User.email',
        ]),
    ),
  ],
  [
    'case1',
    'path enters an input type its field does not take',
    one(
      'case1',
      JS,
      (r) =>
        (r.data.__search[0].pathsToRoot[0] = [
          'Query.me',
          'SearchFilter.role',
          'User.email',
        ]),
    ),
  ],
  [
    'case1',
    'path has an enum value in the middle',
    one(
      'case1',
      JS,
      (r) =>
        (r.data.__search[0].pathsToRoot[0] = [
          'Query.me',
          'User.role',
          'Role.ADMIN',
          'User.email',
        ]),
    ),
  ],
  [
    'case1',
    'cases.json says no path comes back for a hit that has three',
    (edit, dir) => {
      const file = join(dir, 'cases.json');
      const spec = JSON.parse(readFileSync(file, 'utf8'));
      spec.cases[0].noPath = { [JS]: ['User.email'] };
      writeFileSync(file, JSON.stringify(spec));
    },
  ],
  [
    'case4',
    'Hot Chocolate returns User.email a second time, carrying a sixth route',
    one('case4', HC, (r) =>
      r.data.__search.push({
        ...email(r),
        pathsToRoot: [['Query.featured', 'Post.author', 'User.email']],
      }),
    ),
    'case4/wide',
  ],
  [
    'case1',
    'hit and path are the introspection field of the subscription root',
    one(
      'case1',
      JS,
      (r) =>
        (r.data.__search[2] = {
          coordinate: 'Subscription.__typename',
          pathsToRoot: [['Subscription.__typename']],
          definition: {
            __typename: '__Field',
            name: '__typename',
            type: { name: null },
          },
        }),
    ),
  ],
  [
    'q5',
    'path to a type has an enum value tacked on the end',
    one('q5', HC, (r) =>
      r.data.__search
        .find((h) => h.coordinate === 'DiscussionConnection')
        .pathsToRoot[0].push('DiscussionState.CLOSED'),
    ),
    'case5',
  ],
  [
    'q3',
    'enum value that a field returns comes back with no path',
    one(
      'q3',
      HC,
      (r) =>
        (r.data.__search.find(
          (h) => h.coordinate === 'TeamMemberRole.MAINTAINER',
        ).pathsToRoot = []),
    ),
    'case5',
  ],
  [
    'q4',
    'a hit pinned as pathless is returned twice',
    one('q4', HC, (r) => {
      const hits = r.data.__search;
      const pathless = hits.find((h) => h.coordinate === 'ProfileOwner.email');
      hits[hits.findIndex((h) => h.pathsToRoot.length > 0)] = pathless;
    }),
    'case5',
  ],
  [
    'case1',
    'introspection field of the subscription type with no path, though a field returns the type',
    (edit, dir) => {
      const file = join(dir, 'schema.graphql');
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace(
          'published: Post',
          'published: Post\n  again: Subscription',
        ),
      );
      edit(
        'case1',
        JS,
        (r) =>
          (r.data.__search[2] = {
            coordinate: 'Subscription.__typename',
            pathsToRoot: [],
            definition: {
              __typename: '__Field',
              name: '__typename',
              type: { name: null },
            },
          }),
      );
    },
  ],
  [
    'q5',
    'union with a member that fields return comes back with no path',
    one(
      'q5',
      HC,
      (r) =>
        (r.data.__search[r.data.__search.length - 1] = {
          coordinate: 'OrganizationOrUser',
          pathsToRoot: [],
        }),
    ),
    'case5',
  ],
  [
    'search',
    'a path comes back while cases.json still lists the hit as pathless',
    one(
      'search',
      JS_FIXED,
      (r) =>
        (r.data.__search[0].pathsToRoot = [
          ['Query.viewer', 'ProfileOwner.email'],
        ]),
    ),
    'case6',
  ],
  [
    'search',
    'the pathless hit is replaced by another one',
    one(
      'search',
      HC,
      (r) =>
        (r.data.__search[0] = {
          coordinate: 'User.email',
          pathsToRoot: [['Query.viewer', 'User.email']],
        }),
    ),
    'case6',
  ],
  [
    'search',
    'once a path is required, one that ends at the object field instead',
    (edit, dir) => {
      const file = join(dir, 'cases.json');
      const spec = JSON.parse(readFileSync(file, 'utf8'));
      delete spec.cases[0].noPath[JS_FIXED];
      writeFileSync(file, JSON.stringify(spec));
      edit(
        'search',
        JS_FIXED,
        (r) =>
          (r.data.__search[0].pathsToRoot = [['Query.viewer', 'User.email']]),
      );
    },
    'case6',
  ],
];

function swap(dir, to, from, runtime) {
  cpSync(
    join(cases, 'results', `${from}-${runtime}.json`),
    join(dir, 'results', `${to}-${runtime}.json`),
  );
}

let missed = 0;
let skipped = 0;
// a fourth entry runs that mutation in a sub-folder with its own schema, such as case4/lr
for (const [id, label, mutate, sub = '.'] of mutations) {
  // cases 5 and 6 download their schema, so their mutations wait for case5/prepare.mjs
  if (
    ['case5', 'case6'].includes(sub) &&
    !existsSync(join(cases, sub, 'schema.graphql'))
  ) {
    skipped++;
    console.log(`skipped: ${id}, ${label} (no ${sub}/schema.graphql)`);
    continue;
  }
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
const ran = mutations.length - skipped;
console.log(
  `${ran - missed}/${ran} mutations caught${skipped > 0 ? `, ${skipped} skipped` : ''}`,
);
process.exitCode = missed > 0 ? 1 : 0;
