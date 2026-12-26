import { describe, it } from 'node:test';

import { expect } from 'chai';

import { expectJSON } from '../../__testUtils__/expectJSON.ts';

import { parse } from '../../language/parser.ts';

import { NoSchemaIntrospectionCustomRule } from '../../validation/rules/custom/NoSchemaIntrospectionCustomRule.ts';
import { MaxIntrospectionDepthRule } from '../../validation/rules/MaxIntrospectionDepthRule.ts';
import { validate } from '../../validation/validate.ts';

import { execute, executeSync } from '../../execution/execute.ts';

import { buildASTSchema, buildSchema } from '../../utilities/buildASTSchema.ts';
import { buildClientSchema } from '../../utilities/buildClientSchema.ts';
import { extendSchema } from '../../utilities/extendSchema.ts';
import { introspectionFromSchema } from '../../utilities/introspectionFromSchema.ts';
import { lexicographicSortSchema } from '../../utilities/lexicographicSortSchema.ts';
import { printSchema } from '../../utilities/printSchema.ts';

import { GraphQLObjectType } from '../definition.ts';
import { __SchemaDefinition, __SearchResult } from '../introspection.ts';
import { GraphQLFloat, GraphQLString } from '../scalars.ts';
import { GraphQLSchema } from '../schema.ts';
import type { SchemaSearch } from '../semanticIntrospection.ts';
import { lexicalSchemaSearch, pathsToRoot } from '../semanticIntrospection.ts';
import { validateSchema } from '../validate.ts';

const plain = buildSchema(`
  type Query {
    userByEmail(email: String!): User
    me: User
    search(filter: SearchFilter): SearchHit
    node: Node
  }

  type Mutation {
    publish(input: PostInput!): Post
  }

  type Subscription {
    published: Post
  }

  union SearchHit = User | Post

  interface Node {
    id: ID
  }

  type User implements Node {
    id: ID
    email: String
    role: Role
    friends: [User]
    posts: [Post]
  }

  "A published article"
  type Post implements Node {
    id: ID
    title: String
    author: User
  }

  input SearchFilter {
    role: Role
    range: DateRange
  }

  input DateRange {
    newerThan: String
  }

  input PostInput {
    title: String
    categories: [String]
  }

  enum Role {
    ADMIN
    GUEST
  }

  "Nothing refers to this type"
  type Orphan {
    statuses: [String]
    boxes: [String]
    pending: String
  }
`);

function withSearch(search: SchemaSearch, from = plain): GraphQLSchema {
  return new GraphQLSchema({
    ...from.toConfig(),
    experimentalSemanticSearch: search,
  });
}

const schema = withSearch(lexicalSchemaSearch);

function query(source: string, on = schema): any {
  return executeSync({ schema: on, document: parse(source) });
}

function coordinates(text: string): Array<string> {
  return lexicalSchemaSearch(text, schema).map(({ coordinate }) => coordinate);
}

describe('Semantic introspection', () => {
  it('is absent unless a search backend is given', () => {
    for (const source of [
      '{ __search(query: "a") { score } }',
      '{ __definitions(coordinates: ["User"]) { __typename } }',
    ]) {
      const errors = validate(plain, parse(source));
      expect(errors).to.have.lengthOf(1);
      expect(errors[0].message).to.match(/Cannot query field "__/);
    }
    expect(plain.getType('__SearchResult')).to.equal(undefined);
    expect(plain.getType('__SchemaDefinition')).to.equal(undefined);
  });

  it('keeps the reserved names reserved when it is off', () => {
    const borrowed = new GraphQLSchema({
      query: new GraphQLObjectType({
        name: 'Query',
        fields: {
          hit: {
            type: new GraphQLObjectType({
              name: '__SearchResult',
              fields: { score: { type: GraphQLString } },
            }),
          },
        },
      }),
    });
    expect(validateSchema(borrowed).map((error) => error.message)).to.include(
      'Name "__SearchResult" must not begin with "__", which is reserved by GraphQL introspection.',
    );
  });

  it('only exists on the query root type', () => {
    for (const source of [
      '{ me { __search(query: "a") { score } } }',
      '{ me { __definitions(coordinates: ["User"]) { __typename } } }',
      'mutation { __search(query: "a") { score } }',
    ]) {
      expect(validate(schema, parse(source))).to.have.lengthOf(1);
    }
  });

  it('leaves the printed schema unchanged', () => {
    expect(printSchema(schema)).to.equal(printSchema(plain));
    expect(validateSchema(schema)).to.deep.equal([]);
  });

  it('is dropped again by rebuilding without a backend', () => {
    const off = new GraphQLSchema({
      ...schema.toConfig(),
      experimentalSemanticSearch: undefined,
    });
    expect(off.getType('__SearchResult')).to.equal(undefined);
    expect(off.getType('__SchemaDefinition')).to.equal(undefined);
    expect(off.getType('Int')).to.equal(undefined);
    expect(off.getType('Float')).to.equal(undefined);
    expect(
      Object.keys(withSearch(lexicalSchemaSearch, schema).getTypeMap()),
    ).to.deep.equal(Object.keys(schema.getTypeMap()));

    const registered = new GraphQLSchema({
      ...plain.toConfig(),
      types: [GraphQLFloat],
      experimentalSemanticSearch: lexicalSchemaSearch,
    });
    expect(
      new GraphQLSchema({
        ...registered.toConfig(),
        experimentalSemanticSearch: undefined,
      }).getType('Float'),
    ).to.equal(GraphQLFloat);
    expect(schema.toConfig().experimentalSemanticSearch).to.equal(
      lexicalSchemaSearch,
    );
  });

  it('survives extendSchema and an introspection round trip', () => {
    const extended = extendSchema(
      schema,
      parse('extend type Post { subtitle: String }'),
    );
    expectJSON(
      query('{ __search(query: "subtitle") { coordinate } }', extended),
    ).toDeepEqual({ data: { __search: [{ coordinate: 'Post.subtitle' }] } });
    expect(lexicographicSortSchema(schema).experimentalSemanticSearch).to.equal(
      lexicalSchemaSearch,
    );

    const client = buildClientSchema(introspectionFromSchema(schema));
    expect(client.getType('__SearchResult')).to.equal(__SearchResult);
    expect(client.getType('__SchemaDefinition')).to.equal(__SchemaDefinition);
    expect(validateSchema(client)).to.deep.equal([]);
    expect(printSchema(client)).to.equal(printSchema(plain));
  });

  it('finds a field and the ways to reach it', () => {
    const source = `{
      __search(query: "email of a user", first: 1) {
        coordinate
        pathsToRoot
        definition { ... on __Field { name type { name } } }
      }
    }`;
    expect(validate(schema, parse(source))).to.deep.equal([]);
    expectJSON(query(source)).toDeepEqual({
      data: {
        __search: [
          {
            coordinate: 'User.email',
            pathsToRoot: [
              ['Query.userByEmail', 'User.email'],
              ['Query.me', 'User.email'],
              ['Query.search', 'User.email'],
            ],
            definition: { name: 'email', type: { name: 'String' } },
          },
        ],
      },
    });
  });

  it('stays synchronous unless the backend is async', async () => {
    const source = '{ __search(query: "email") { coordinate } }';
    const expected = query(source);
    expect(expected.data.__search).to.have.lengthOf.above(0);

    const slow = withSearch((text, on) =>
      Promise.resolve(lexicalSchemaSearch(text, on)),
    );
    const pending = execute({ schema: slow, document: parse(source) });
    expect(pending).to.be.an.instanceOf(Promise);
    expectJSON(await pending).toDeepEqual(expected);
  });

  it('pages with after and filters with minScore', () => {
    const all = query(
      '{ __search(query: "user post") { coordinate cursor score } }',
    ).data.__search;
    expect(all).to.have.lengthOf.above(2);
    expectJSON(
      query(
        `{ __search(query: "user post", first: 1, after: "${all[0].cursor}") { coordinate } }`,
      ),
    ).toDeepEqual({ data: { __search: [{ coordinate: all[1].coordinate }] } });

    const strict = query(
      `{ __search(query: "user post", minScore: ${all[1].score}) { score } }`,
    ).data.__search;
    expect(strict.length).to.be.below(all.length);
    for (const hit of strict) {
      expect(hit.score).to.be.at.least(all[1].score);
    }

    expect(
      query('{ __search(query: "user", after: "nope") { score } }').errors[0]
        .message,
    ).to.equal('Argument "after" is not a cursor from this search.');
    expect(
      query('{ __search(query: "user", first: -1) { score } }').errors[0]
        .message,
    ).to.equal('Argument "first" must not be negative.');
  });

  it('skips hits the schema cannot resolve', () => {
    const stale = withSearch(() => [
      { coordinate: 'Gone.field', score: 1 },
      { coordinate: 'not a coordinate', score: 0.9 },
      { coordinate: 'User.email', score: 0.8 },
    ]);
    expectJSON(
      query('{ __search(query: "x") { coordinate score } }', stale),
    ).toDeepEqual({
      data: { __search: [{ coordinate: 'User.email', score: 0.8 }] },
    });
  });

  it('resolves every kind of coordinate in order', () => {
    expectJSON(
      query(`{
        __definitions(coordinates: [
          "Post"
          "User.email"
          "SearchFilter.role"
          "Query.userByEmail(email:)"
          "Role.ADMIN"
          "@skip"
          "@skip(if:)"
        ]) {
          __typename
          ... on __Type { name }
          ... on __Field { name }
          ... on __InputValue { name }
          ... on __EnumValue { name }
          ... on __Directive { name }
        }
      }`),
    ).toDeepEqual({
      data: {
        __definitions: [
          { __typename: '__Type', name: 'Post' },
          { __typename: '__Field', name: 'email' },
          { __typename: '__InputValue', name: 'role' },
          { __typename: '__InputValue', name: 'email' },
          { __typename: '__EnumValue', name: 'ADMIN' },
          { __typename: '__Directive', name: 'skip' },
          { __typename: '__InputValue', name: 'if' },
        ],
      },
    });
    for (const coordinate of ['Nope.x', 'User.nope', 'not a coordinate']) {
      expect(
        query(
          `{ __definitions(coordinates: ["${coordinate}"]) { __typename } }`,
        ).errors[0].message,
      ).to.equal(`Unknown schema coordinate "${coordinate}".`);
    }
  });

  it('registers the argument types even when the schema has no Int', () => {
    expect(plain.getType('Int')).to.equal(undefined);
    const source = `query ($n: Int!) {
      __search(query: "email of a user", first: $n) { coordinate }
      __type(name: "Int") { name }
    }`;
    expect(validate(schema, parse(source))).to.deep.equal([]);
    expectJSON(
      executeSync({
        schema,
        document: parse(source),
        variableValues: { n: 1 },
      }),
    ).toDeepEqual({
      data: {
        __search: [{ coordinate: 'User.email' }],
        __type: { name: 'Int' },
      },
    });
    expectJSON(
      query('{ __definitions(coordinates: ["Int"]) { __typename } }'),
    ).toDeepEqual({ data: { __definitions: [{ __typename: '__Type' }] } });
  });

  it('is refused by NoSchemaIntrospectionCustomRule', () => {
    for (const source of [
      '{ __search(query: "user") { coordinate } }',
      '{ __definitions(coordinates: ["User"]) { __typename } }',
    ]) {
      const errors = validate(schema, parse(source), [
        NoSchemaIntrospectionCustomRule,
      ]);
      expect(errors).to.have.lengthOf.above(0);
    }
  });

  it('is covered by MaxIntrospectionDepthRule', () => {
    const deep =
      '... on __Type { fields { type { fields { type { fields { type { name } } } } } } }';
    for (const source of [
      `{ __search(query: "user") { definition { ${deep} } } }`,
      `{ __definitions(coordinates: ["User"]) { ${deep} } }`,
    ]) {
      const errors = validate(schema, parse(source), [
        MaxIntrospectionDepthRule,
      ]);
      expect(errors.map((error) => error.message)).to.deep.equal([
        'Maximum introspection depth exceeded',
      ]);
    }
  });

  describe('pathsToRoot', () => {
    it('ends at the field for fields and arguments', () => {
      expect(pathsToRoot(schema, 'Query.me')).to.deep.equal([['Query.me']]);
      expect(pathsToRoot(schema, 'Query.userByEmail(email:)')).to.deep.equal([
        ['Query.userByEmail'],
      ]);
      expect(pathsToRoot(schema, 'Mutation.publish')).to.deep.equal([
        ['Mutation.publish'],
      ]);
    });

    it('lists the fields leading to a type', () => {
      expect(pathsToRoot(schema, 'Query')).to.deep.equal([]);
      expect(pathsToRoot(schema, 'Post')).to.deep.equal([
        ['Query.search'],
        ['Query.node'],
        ['Mutation.publish'],
      ]);
    });

    it('goes through interfaces and unions', () => {
      expect(pathsToRoot(schema, 'Node.id')).to.deep.equal([
        ['Query.node', 'Node.id'],
      ]);
      expect(pathsToRoot(schema, 'Post.title')).to.deep.include([
        'Query.search',
        'Post.title',
      ]);
    });

    it('reaches input fields and enum values through arguments', () => {
      expect(pathsToRoot(schema, 'PostInput.title')).to.deep.equal([
        ['Mutation.publish', 'PostInput.title'],
      ]);
      expect(pathsToRoot(schema, 'DateRange.newerThan')).to.deep.equal([
        ['Query.search', 'SearchFilter.range', 'DateRange.newerThan'],
      ]);
      expect(pathsToRoot(schema, 'Role.ADMIN')).to.deep.equal([
        ['Query.userByEmail', 'User.role', 'Role.ADMIN'],
        ['Query.me', 'User.role', 'Role.ADMIN'],
        ['Query.search', 'User.role', 'Role.ADMIN'],
      ]);
      expect(pathsToRoot(schema, 'SearchFilter.role')).to.deep.equal([
        ['Query.search', 'SearchFilter.role'],
      ]);
    });

    it('is empty for what cannot be reached or does not exist', () => {
      for (const coordinate of [
        'Orphan.pending',
        'User.nope',
        'Nope',
        'not a coordinate',
        '@skip',
        '@skip(if:)',
      ]) {
        expect(pathsToRoot(schema, coordinate)).to.deep.equal([]);
      }
    });

    it('keeps the routes apart when they share a later field', () => {
      const shared = (roots: string): GraphQLSchema =>
        buildSchema(`
          type Query { ${roots} }
          type Post { title: String author: User }
          type User { name: String email: String }
        `);
      expect(
        pathsToRoot(shared('left: Post right: Post'), 'User.email'),
      ).to.deep.equal([
        ['Query.left', 'Post.author', 'User.email'],
        ['Query.right', 'Post.author', 'User.email'],
      ]);
      expect(
        pathsToRoot(shared('right: Post left: Post'), 'User.email'),
      ).to.deep.equal([
        ['Query.right', 'Post.author', 'User.email'],
        ['Query.left', 'Post.author', 'User.email'],
      ]);
      expect(
        pathsToRoot(
          shared('left: Post right: Post top: Post latest: Post'),
          'User.email',
        ),
      ).to.deep.equal([
        ['Query.left', 'Post.author', 'User.email'],
        ['Query.right', 'Post.author', 'User.email'],
        ['Query.top', 'Post.author', 'User.email'],
      ]);
    });

    it('never goes through a type twice on one path', () => {
      const cyclic = buildSchema(`
        type Query { me: User }
        type User { friends: [User] posts: [Post] email: String }
        type Post { author: User title: String }
      `);
      expect(pathsToRoot(cyclic, 'User.email')).to.deep.equal([
        ['Query.me', 'User.email'],
      ]);
      expect(pathsToRoot(cyclic, 'Post.title')).to.deep.equal([
        ['Query.me', 'User.posts', 'Post.title'],
      ]);
    });

    it('ends at a type the path already went through', () => {
      const relay = buildSchema(`
        type Query { self: Query node: Node }
        interface Node { id: ID }
        type User implements Node { id: ID friends: [User] }
      `);
      expect(pathsToRoot(relay, 'Query')).to.deep.equal([['Query.self']]);
      expect(pathsToRoot(relay, 'User')).to.deep.equal([
        ['Query.node'],
        ['Query.node', 'User.friends'],
      ]);
      expect(pathsToRoot(relay, 'User.friends')).to.deep.equal([
        ['Query.node', 'User.friends'],
      ]);
    });

    it('follows three paths into a type even when they only lead back', () => {
      const fields = (to: string): string =>
        Array.from({ length: 50 }, (_, i) => `f${i}: ${to}`).join(' ');
      const dense = buildSchema(`
        type Query { ${fields('B')} }
        type B { ${fields('Query')} v: String }
      `);
      expect(pathsToRoot(dense, 'B.v')).to.deep.equal([
        ['Query.f0', 'B.v'],
        ['Query.f1', 'B.v'],
        ['Query.f2', 'B.v'],
      ]);
      expect(pathsToRoot(dense, 'Query')).to.deep.equal([
        ['Query.f0', 'B.f0'],
        ['Query.f0', 'B.f1'],
        ['Query.f0', 'B.f2'],
      ]);
    });

    it('reaches an introspection field of the subscription type only below the root', () => {
      const nested = buildSchema(`
        type Query { hello: String }
        type Subscription { nested: Subscription }
      `);
      expect(pathsToRoot(nested, 'Subscription.__typename')).to.deep.equal([
        ['Subscription.nested', 'Subscription.__typename'],
      ]);
      expect(pathsToRoot(schema, 'Subscription.__typename')).to.deep.equal([]);
      expect(pathsToRoot(schema, 'Query.__typename')).to.deep.equal([
        ['Query.__typename'],
      ]);
    });

    it('notices a type it went through far back on a long path', () => {
      const links = Array.from(
        { length: 40 },
        (_, i) => `type C${i} { next: C${i + 1} }`,
      );
      const chain = buildSchema(`
        type Query { start: C0 }
        ${links.join(' ')}
        type C40 { back: C5 again: C40 v: String }
      `);
      const down = (to: number): Array<string> => [
        'Query.start',
        ...Array.from({ length: to }, (_, i) => `C${i}.next`),
      ];
      expect(pathsToRoot(chain, 'C40.v')).to.deep.equal([
        [...down(40), 'C40.v'],
      ]);
      expect(pathsToRoot(chain, 'C5')).to.deep.equal([
        down(5),
        [...down(40), 'C40.back'],
      ]);
      expect(pathsToRoot(chain, 'C40')).to.deep.equal([
        down(40),
        [...down(40), 'C40.again'],
      ]);
    });

    it('takes the members of a very large union in order', () => {
      const names = Array.from({ length: 150000 }, (_, i) => `T${i}`);
      const wide = buildASTSchema(
        parse(`
          type Query { any: Any }
          union Any = ${names.join(' | ')}
          ${names.map((name) => `type ${name} { id: ID }`).join(' ')}
        `),
        { assumeValid: true },
      );
      expect(pathsToRoot(wide, 'T149999.id')).to.deep.equal([
        ['Query.any', 'T149999.id'],
      ]);
    });

    it('works without a query type', () => {
      const mutationOnly = buildASTSchema(
        parse('type Mutation { publish: String }'),
        { assumeValid: true },
      );
      expect(pathsToRoot(mutationOnly, 'Mutation.publish')).to.deep.equal([
        ['Mutation.publish'],
      ]);
    });
  });

  describe('lexicalSchemaSearch', () => {
    it('splits names and ignores filler words', () => {
      expect(coordinates('the user by email')).to.include('Query.userByEmail');
      expect(coordinates('newer_than')[0]).to.equal('DateRange.newerThan');
      expect(coordinates('of the a')).to.deep.equal([]);
      expect(coordinates('zebra')).to.deep.equal([]);
    });

    it('matches singular and plural forms', () => {
      expect(coordinates('category')[0]).to.equal('PostInput.categories');
      expect(coordinates('status')[0]).to.equal('Orphan.statuses');
      expect(coordinates('box')[0]).to.equal('Orphan.boxes');
      expect(coordinates('friend')[0]).to.equal('User.friends');
      expect(coordinates('emails')).to.include('User.email');
    });

    it('covers types, input fields, enum values and arguments', () => {
      expect(coordinates('article')).to.deep.equal(['Post']);
      expect(coordinates('guest')).to.deep.equal(['Role.GUEST']);
      expect(coordinates('filter')).to.include.members([
        'SearchFilter',
        'Query.search',
      ]);
    });

    it('lets a member inherit from its owner only when it matched', () => {
      expect(coordinates('article title')[0]).to.equal('Post.title');
      expect(coordinates('article')).to.not.include('Post.author');
    });

    it('scores a partial match below a full one', () => {
      const [full] = lexicalSchemaSearch('email', schema);
      const [partial] = lexicalSchemaSearch('email zebra', schema);
      expect(full.score).to.be.above(partial.score);
      expect(full.score).to.be.below(1);
      expect(partial.score).to.be.above(0);
    });

    it('ranks an unreachable type below a reachable one', () => {
      const both = buildSchema(`
        type Query { near: Near }
        type Near { label: String }
        type Far { label: String }
      `);
      expect(
        lexicalSchemaSearch('label', both).map(({ coordinate }) => coordinate),
      ).to.deep.equal(['Near.label', 'Far.label']);
    });
  });
});
