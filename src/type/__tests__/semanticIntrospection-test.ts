import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import { parse } from '../../language/parser.ts';

import { NoSchemaIntrospectionCustomRule } from '../../validation/rules/custom/NoSchemaIntrospectionCustomRule.ts';
import { validate } from '../../validation/validate.ts';

import { execute } from '../../execution/execute.ts';

import { buildSchema } from '../../utilities/buildASTSchema.ts';
import { printSchema } from '../../utilities/printSchema.ts';

import { GraphQLSchema } from '../schema.ts';
import { lexicalSchemaSearch } from '../semanticIntrospection.ts';

const sdl = `
  type Query {
    userByEmail(email: String!): User
    me: User
    search: SearchHit
  }

  union SearchHit = User | Post

  type User {
    email: String
    friends: [User]
    posts: [Post]
  }

  "A published article"
  type Post {
    title: String
    author: User
  }

  enum Role {
    ADMIN
    GUEST
  }`;
const plain = buildSchema(sdl);
const schema = new GraphQLSchema({
  ...plain.toConfig(),
  semanticSearch: lexicalSchemaSearch,
});
const run = async (source: string, on = schema) =>
  JSON.parse(
    JSON.stringify(await execute({ schema: on, document: parse(source) })),
  );

describe('Semantic introspection', () => {
  it('is absent unless a search backend is given', () => {
    const errors = validate(plain, parse('{ __search(query: "a") { score } }'));
    assert.match(errors[0].message, /Cannot query field "__search"/);
    assert.equal(plain.getType('__SearchResult'), undefined);
  });

  it('leaves the printed schema unchanged', () => {
    assert.equal(printSchema(schema), printSchema(plain));
  });

  it('finds a field and the ways to reach it', async () => {
    const source = `{ __search(query: "email of a user", first: 1) {
      coordinate score pathsToRoot definition { ... on __Field { name type { name } } }
    } }`;
    assert.deepEqual(validate(schema, parse(source)), []);
    const { data, errors } = await run(source);
    assert.equal(errors, undefined);
    const [hit] = data.__search;
    assert.equal(hit.coordinate, 'User.email');
    assert.deepEqual(hit.pathsToRoot, [
      ['Query.userByEmail', 'User.email'],
      ['Query.me', 'User.email'],
      ['Query.search', 'User.email'],
    ]);
    assert.deepEqual(hit.definition, {
      name: 'email',
      type: { name: 'String' },
    });
    assert.equal(hit.score, 1);
  });

  it('ranks a field by what its owner type is about', async () => {
    const { data } = await run(
      '{ __search(query: "articles", first: 2) { coordinate } }',
    );
    assert.deepEqual(data.__search, [
      { coordinate: 'Post' },
      { coordinate: 'Post.author' },
    ]);
  });

  it('lists several routes and goes through unions', async () => {
    const { data } = await run(
      '{ __search(query: "title", first: 1) { coordinate pathsToRoot } }',
    );
    assert.equal(data.__search[0].coordinate, 'Post.title');
    assert.deepEqual(data.__search[0].pathsToRoot[0], [
      'Query.search',
      'Post.title',
    ]);
    assert.ok(data.__search[0].pathsToRoot.length > 1);
  });

  it('pages with after and filters with minScore', async () => {
    const all = (
      await run('{ __search(query: "user post") { coordinate cursor score } }')
    ).data.__search;
    assert.ok(all.length > 2);
    const page = await run(
      `{ __search(query: "user post", first: 1, after: "${all[0].cursor}") { coordinate } }`,
    );
    assert.deepEqual(page.data.__search, [{ coordinate: all[1].coordinate }]);
    const high = await run(
      `{ __search(query: "user post", minScore: ${all[0].score}) { score } }`,
    );
    const scores: Array<number> = high.data.__search.map(
      (hit: { score: number }) => hit.score,
    );
    assert.deepEqual(scores, [all[0].score]);
    const bad = await run(
      '{ __search(query: "user", after: "nope") { score } }',
    );
    assert.match(bad.errors[0].message, /not a cursor/);
  });

  it('resolves every kind of coordinate in order', async () => {
    const { data } = await run(`{ __definitions(coordinates: [
      "Post", "User.email", "Query.userByEmail(email:)", "Role.ADMIN", "@skip", "@skip(if:)"
    ]) { __typename } }`);
    assert.deepEqual(
      data.__definitions.map((d: { __typename: string }) => d.__typename),
      [
        '__Type',
        '__Field',
        '__InputValue',
        '__EnumValue',
        '__Directive',
        '__InputValue',
      ],
    );
    const { errors } = await run(
      '{ __definitions(coordinates: ["Nope.x"]) { __typename } }',
    );
    assert.match(
      errors[0].message,
      /Unknown schema coordinate|Expected "Nope"/,
    );
  });

  it('is refused by NoSchemaIntrospectionCustomRule', () => {
    for (const source of [
      '{ __search(query: "user") { coordinate } }',
      '{ __definitions(coordinates: ["User"]) { __typename } }',
    ]) {
      const errors = validate(schema, parse(source), [
        NoSchemaIntrospectionCustomRule,
      ]);
      assert.ok(errors.length > 0, source);
    }
  });
});
