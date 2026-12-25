/** @category Introspection */

import type { ResolvedSchemaElement } from '../utilities/resolveSchemaCoordinate.ts';
import { resolveSchemaCoordinate } from '../utilities/resolveSchemaCoordinate.ts';

import {
  getNamedType,
  GraphQLField,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLUnionType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
} from './definition.ts';
import {
  __Directive,
  __EnumValue,
  __Field,
  __InputValue,
  __Type,
} from './introspection.ts';
import { GraphQLFloat, GraphQLInt, GraphQLString } from './scalars.ts';
import type { GraphQLSchema } from './schema.ts';

/** One match returned by a schema search backend. */
export interface SchemaSearchHit {
  /** Schema coordinate of the matched definition. */
  readonly coordinate: string;
  /** Relevance of the match; higher is better. */
  readonly score: number;
}

/** Ranks the coordinates of a schema against a query, best match first. */
export type SchemaSearch = (
  query: string,
  schema: GraphQLSchema,
) => ReadonlyArray<SchemaSearchHit> | Promise<ReadonlyArray<SchemaSearchHit>>;

const kinds = new WeakMap<object, string>();

function lookup(schema: GraphQLSchema, coordinate: string): object | undefined {
  const element = resolveSchemaCoordinate(schema, coordinate);
  if (element === undefined) {
    return undefined;
  }
  const [definition, typeName] = describe(element);
  kinds.set(definition, typeName);
  return definition;
}

function describe(element: ResolvedSchemaElement): [object, string] {
  switch (element.kind) {
    case 'NamedType':
      return [element.type, '__Type'];
    case 'Field':
      return [element.field, '__Field'];
    case 'InputField':
      return [element.inputField, '__InputValue'];
    case 'EnumValue':
      return [element.enumValue, '__EnumValue'];
    case 'FieldArgument':
      return [element.fieldArgument, '__InputValue'];
    case 'Directive':
      return [element.directive, '__Directive'];
    case 'DirectiveArgument':
      return [element.directiveArgument, '__InputValue'];
  }
}

/** The introspection union of every definition a schema coordinate can name. */
export const __SchemaDefinition: GraphQLUnionType = new GraphQLUnionType({
  name: '__SchemaDefinition',
  description: 'Any schema definition that has a schema coordinate.',
  types: () => [__Type, __Field, __InputValue, __EnumValue, __Directive],
  resolveType: (value) => kinds.get(value as object),
});

interface SearchResult extends SchemaSearchHit {
  readonly definition: object;
  readonly cursor: string;
}

/** The introspection type describing one `__search` match. */
export const __SearchResult: GraphQLObjectType<SearchResult> =
  new GraphQLObjectType<SearchResult>({
    name: '__SearchResult',
    description: 'A schema definition matched by `__search`.',
    fields: () => ({
      coordinate: { type: new GraphQLNonNull(GraphQLString) },
      definition: { type: new GraphQLNonNull(__SchemaDefinition) },
      pathsToRoot: {
        type: new GraphQLNonNull(
          new GraphQLList(
            new GraphQLNonNull(
              new GraphQLList(new GraphQLNonNull(GraphQLString)),
            ),
          ),
        ),
        resolve: ({ coordinate }, _args, _context, { schema }) =>
          pathsToRoot(schema, coordinate),
      },
      score: { type: GraphQLFloat },
      cursor: { type: new GraphQLNonNull(GraphQLString) },
    }),
  });

/** Introspection types that exist only on schemas with a search backend. */
export const semanticIntrospectionTypes: ReadonlyArray<
  GraphQLObjectType | GraphQLUnionType
> = Object.freeze([__SearchResult, __SchemaDefinition]);

/** The `__search` meta field definition, present when a schema has a search backend. */
export const SearchMetaFieldDef: GraphQLField<unknown, unknown> =
  new GraphQLField<unknown, unknown>(undefined, '__search', {
    type: new GraphQLNonNull(
      new GraphQLList(new GraphQLNonNull(__SearchResult)),
    ),
    description: 'Search the schema for definitions matching the query.',
    args: {
      query: { type: new GraphQLNonNull(GraphQLString) },
      first: { type: new GraphQLNonNull(GraphQLInt), default: { value: 10 } },
      after: { type: GraphQLString },
      minScore: { type: GraphQLFloat },
    },
    resolve: async (_source, args, _context, { schema }) => {
      const { query, first, after, minScore } = args;
      if (first < 0) {
        throw new Error('Argument "first" must not be negative.');
      }
      const hits = await schema.semanticSearch?.(query, schema);
      const results: Array<SearchResult> = [];
      for (const { coordinate, score } of hits ?? []) {
        const definition = lookup(schema, coordinate);
        if (definition && (minScore == null || score >= minScore)) {
          results.push({ coordinate, score, definition, cursor: coordinate });
        }
      }
      if (after == null) {
        return results.slice(0, first);
      }
      const index = results.findIndex(({ cursor }) => cursor === after);
      if (index === -1) {
        throw new Error('Argument "after" is not a cursor from this search.');
      }
      return results.slice(index + 1, index + 1 + first);
    },
  });

/** The `__definitions` meta field definition, present when a schema has a search backend. */
export const DefinitionsMetaFieldDef: GraphQLField<unknown, unknown> =
  new GraphQLField<unknown, unknown>(undefined, '__definitions', {
    type: new GraphQLNonNull(
      new GraphQLList(new GraphQLNonNull(__SchemaDefinition)),
    ),
    description: 'Look up schema definitions by schema coordinate.',
    args: {
      coordinates: {
        type: new GraphQLNonNull(
          new GraphQLList(new GraphQLNonNull(GraphQLString)),
        ),
      },
    },
    resolve: (_source, { coordinates }, _context, { schema }) =>
      coordinates.map((coordinate: string) => {
        const definition = lookup(schema, coordinate);
        if (!definition) {
          throw new Error(`Unknown schema coordinate "${coordinate}".`);
        }
        return definition;
      }),
  });

const MAX_PATHS = 3;

/**
 * Returns the shortest field paths from a root operation type to a schema
 * coordinate. Each field is entered once, so cyclic schemas terminate.
 * @param schema - The schema to walk.
 * @param coordinate - The schema coordinate to reach.
 * @returns Up to three paths, each a list of field coordinates from the root.
 * @example
 * ```ts
 * import { buildSchema, pathsToRoot } from 'graphql';
 *
 * const schema = buildSchema(`
 *   type Query {
 *     viewer: User
 *   }
 *
 *   type User {
 *     name: String
 *   }
 * `);
 *
 * pathsToRoot(schema, 'User.name'); // => [['Query.viewer', 'User.name']]
 * ```
 */
export function pathsToRoot(
  schema: GraphQLSchema,
  coordinate: string,
): Array<Array<string>> {
  if (coordinate.startsWith('@')) {
    return [];
  }
  const [owner, member] = coordinate.replace(/\(.*$/, '').split('.');
  const paths: Array<Array<string>> = [];
  const roots = [
    schema.getQueryType(),
    schema.getMutationType(),
    schema.getSubscriptionType(),
  ];
  const seen = new Set<string>();
  let level: Array<{ typeName: string; path: Array<string> }> = [];
  for (const root of roots) {
    if (root) {
      level.push({ typeName: root.name, path: [] });
    }
  }
  while (level.length > 0 && paths.length < MAX_PATHS) {
    const next: typeof level = [];
    for (const { typeName, path } of level) {
      const type = schema.getType(typeName);
      if (typeName === owner) {
        if (member === undefined) {
          paths.push(path);
          continue;
        }
        if (isObjectType(type) || isInterfaceType(type)) {
          paths.push([...path, `${owner}.${member}`]);
          continue;
        }
      }
      if (isObjectType(type) || isInterfaceType(type)) {
        for (const field of Object.values(type.getFields())) {
          const step = `${typeName}.${field.name}`;
          if (!seen.has(step)) {
            seen.add(step);
            const target = getNamedType(field.type);
            next.push({ typeName: target.name, path: [...path, step] });
          }
        }
      }
      if (isInterfaceType(type) || isUnionType(type)) {
        for (const possible of schema.getPossibleTypes(type)) {
          const step = `${typeName}>${possible.name}`;
          if (!seen.has(step)) {
            seen.add(step);
            // Same level: a type condition adds no field to the path.
            level.push({ typeName: possible.name, path });
          }
        }
      }
    }
    level = next;
  }
  return paths.slice(0, MAX_PATHS);
}

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have how in is it its of on or that the their this to was what when where which who with'.split(
    ' ',
  ),
);

function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) {
    return word.slice(0, -3) + 'y';
  }
  if (word.length > 5 && word.endsWith('ing')) {
    return word.slice(0, -3);
  }
  if (word.length > 4 && word.endsWith('ed')) {
    return word.slice(0, -2);
  }
  if (word.length > 4 && /(ss|x|ch|sh)es$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

function terms(text: string): Array<string> {
  const result = [];
  const spaced = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  for (const word of spaced.split(/[^a-z0-9]+/)) {
    if (word.length > 1 && !STOP_WORDS.has(word)) {
      result.push(stem(word));
    }
  }
  return result;
}

const K1 = 1.2;
const B = 0.75;
const NAME_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 0.5;
// A member inherits part of its owner's score, so `Team.name` can answer a
// question about teams even though "name" matches thousands of fields.
const OWNER_SHARE = 0.7;
// Types far from the root are mostly payloads and audit entries.
const DEPTH_PENALTY = 0.1;
const UNREACHABLE_DEPTH = 6;

interface SearchIndex {
  coordinates: Array<string>;
  lengths: Array<number>;
  priors: Array<number>;
  owners: Array<number>;
  averageLength: number;
  postings: Map<string, Array<[number, number]>>;
}

function depthsFromRoots(schema: GraphQLSchema): Map<string, number> {
  const depths = new Map<string, number>();
  let level: Array<string> = [];
  for (const root of [
    schema.getQueryType(),
    schema.getMutationType(),
    schema.getSubscriptionType(),
  ]) {
    if (root) {
      depths.set(root.name, 0);
      level.push(root.name);
    }
  }
  for (let depth = 1; level.length > 0; depth++) {
    const next: Array<string> = [];
    for (const typeName of level) {
      const type = schema.getType(typeName);
      const targets: Array<string> = [];
      if (isObjectType(type) || isInterfaceType(type)) {
        for (const field of Object.values(type.getFields())) {
          targets.push(getNamedType(field.type).name);
        }
      }
      if (isInterfaceType(type) || isUnionType(type)) {
        for (const possible of schema.getPossibleTypes(type)) {
          targets.push(possible.name);
        }
      }
      for (const target of targets) {
        if (!depths.has(target)) {
          depths.set(target, depth);
          next.push(target);
        }
      }
    }
    level = next;
  }
  return depths;
}

function buildSearchIndex(schema: GraphQLSchema): SearchIndex {
  const coordinates: Array<string> = [];
  const lengths: Array<number> = [];
  const priors: Array<number> = [];
  const owners: Array<number> = [];
  const postings = new Map<string, Array<[number, number]>>();
  const depths = depthsFromRoots(schema);

  const add = (
    coordinate: string,
    owner: number | undefined,
    prior: number,
    parts: ReadonlyArray<[string, number]>,
  ): number => {
    const weights = new Map<string, number>();
    let length = 0;
    for (const [text, weight] of parts) {
      for (const term of terms(text)) {
        weights.set(term, (weights.get(term) ?? 0) + weight);
        length += weight;
      }
    }
    const id = coordinates.length;
    coordinates.push(coordinate);
    lengths.push(length);
    priors.push(prior);
    owners.push(owner ?? id);
    for (const [term, weight] of weights) {
      let list = postings.get(term);
      if (!list) {
        list = [];
        postings.set(term, list);
      }
      list.push([id, weight]);
    }
    return id;
  };

  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith('__')) {
      continue;
    }
    const depth = depths.get(type.name) ?? UNREACHABLE_DEPTH;
    const prior = 1 / (1 + DEPTH_PENALTY * depth);
    const owner = add(type.name, undefined, prior, [
      [type.name, NAME_WEIGHT],
      [type.description ?? '', DESCRIPTION_WEIGHT],
    ]);
    if (
      isObjectType(type) ||
      isInterfaceType(type) ||
      isInputObjectType(type)
    ) {
      for (const field of Object.values(type.getFields())) {
        const args =
          field instanceof GraphQLField
            ? field.args.map((arg) => arg.name).join(' ')
            : '';
        add(`${type.name}.${field.name}`, owner, prior, [
          [field.name, NAME_WEIGHT],
          [type.name, 1],
          [args, 1],
          [field.description ?? '', DESCRIPTION_WEIGHT],
        ]);
      }
    } else if (isEnumType(type)) {
      for (const value of type.getValues()) {
        add(`${type.name}.${value.name}`, owner, prior, [
          [value.name, NAME_WEIGHT],
          [type.name, 1],
          [value.description ?? '', DESCRIPTION_WEIGHT],
        ]);
      }
    }
  }
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return {
    coordinates,
    lengths,
    priors,
    owners,
    averageLength: total / Math.max(1, lengths.length),
    postings,
  };
}

const indexes = new WeakMap<GraphQLSchema, SearchIndex>();

/**
 * BM25 search over names and descriptions that needs no model and no network.
 * Scores are relative to the best match, which scores 1.
 */
export const lexicalSchemaSearch: SchemaSearch = (query, schema) => {
  let index = indexes.get(schema);
  if (!index) {
    index = buildSearchIndex(schema);
    indexes.set(schema, index);
  }
  const { coordinates, lengths, priors, owners, averageLength, postings } =
    index;
  const matched = new Map<number, number>();
  for (const term of new Set(terms(query))) {
    const list = postings.get(term);
    if (!list) {
      continue;
    }
    const idf = Math.log(
      1 + (coordinates.length - list.length + 0.5) / (list.length + 0.5),
    );
    for (const [id, tf] of list) {
      const norm = 1 - B + (B * lengths[id]) / averageLength;
      const gain = (idf * tf * (K1 + 1)) / (tf + K1 * norm);
      matched.set(id, (matched.get(id) ?? 0) + gain);
    }
  }
  let best = 0;
  const hits: Array<SchemaSearchHit> = [];
  for (let id = 0; id < coordinates.length; id++) {
    const own = matched.get(id) ?? 0;
    const inherited = owners[id] === id ? 0 : (matched.get(owners[id]) ?? 0);
    const score = (own + OWNER_SHARE * inherited) * priors[id];
    if (score > 0) {
      best = Math.max(best, score);
      hits.push({ coordinate: coordinates[id], score });
    }
  }
  return hits
    .map(({ coordinate, score }) => ({ coordinate, score: score / best }))
    .sort(
      (a, b) => b.score - a.score || (a.coordinate < b.coordinate ? -1 : 1),
    );
};
