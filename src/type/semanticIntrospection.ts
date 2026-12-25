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

function words(text: string): Array<string> {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1)
    .map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
}

const indexes = new WeakMap<GraphQLSchema, Map<string, Map<string, number>>>();

function indexOf(schema: GraphQLSchema): Map<string, Map<string, number>> {
  let index = indexes.get(schema);
  if (index) {
    return index;
  }
  index = new Map();
  const add = (coordinate: string, name: string, rest: string) => {
    const weights = new Map<string, number>();
    for (const word of words(rest)) {
      weights.set(word, 1);
    }
    for (const word of words(name)) {
      weights.set(word, 3);
    }
    index?.set(coordinate, weights);
  };
  for (const type of Object.values(schema.getTypeMap())) {
    if (type.name.startsWith('__')) {
      continue;
    }
    add(type.name, type.name, type.description ?? '');
    if (
      isObjectType(type) ||
      isInterfaceType(type) ||
      isInputObjectType(type)
    ) {
      for (const field of Object.values(type.getFields())) {
        const rest = `${type.name} ${String(getNamedType(field.type))} ${field.description ?? ''}`;
        add(`${type.name}.${field.name}`, field.name, rest);
      }
    } else if (isEnumType(type)) {
      for (const value of type.getValues()) {
        const rest = `${type.name} ${value.description ?? ''}`;
        add(`${type.name}.${value.name}`, value.name, rest);
      }
    }
  }
  indexes.set(schema, index);
  return index;
}

/** Word-overlap search that needs no model and no network. */
export const lexicalSchemaSearch: SchemaSearch = (query, schema) => {
  const index = indexOf(schema);
  const terms = [...new Set(words(query))];
  const idf = new Map<string, number>();
  for (const term of terms) {
    let count = 0;
    for (const weights of index.values()) {
      count += weights.has(term) ? 1 : 0;
    }
    idf.set(term, Math.log(1 + index.size / (1 + count)));
  }
  const best = terms.reduce((sum, term) => sum + 3 * (idf.get(term) ?? 0), 0);
  const hits: Array<SchemaSearchHit> = [];
  for (const [coordinate, weights] of index) {
    let score = 0;
    for (const term of terms) {
      score += (weights.get(term) ?? 0) * (idf.get(term) ?? 0);
    }
    if (score > 0) {
      hits.push({ coordinate, score: score / best });
    }
  }
  return hits.sort(
    (a, b) => b.score - a.score || (a.coordinate < b.coordinate ? -1 : 1),
  );
};
