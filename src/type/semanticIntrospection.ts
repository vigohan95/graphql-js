/** @category Introspection */

import { invariant } from '../jsutils/invariant.ts';
import { isPromiseLike } from '../jsutils/isPromise.ts';

import type { ResolvedSchemaElement } from '../utilities/resolveSchemaCoordinate.ts';
import { resolveSchemaCoordinate } from '../utilities/resolveSchemaCoordinate.ts';

import type { GraphQLType } from './definition.ts';
import {
  getNamedType,
  GraphQLField,
  GraphQLList,
  GraphQLNonNull,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
} from './definition.ts';
import { __SchemaDefinition, __SearchResult } from './introspection.ts';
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

function resolve(
  schema: GraphQLSchema,
  coordinate: string,
): ResolvedSchemaElement | undefined {
  try {
    return resolveSchemaCoordinate(schema, coordinate);
  } catch {
    // A backend may hand back a coordinate the schema no longer has.
    return undefined;
  }
}

function definitionOf(element: ResolvedSchemaElement): object {
  switch (element.kind) {
    case 'NamedType':
      return element.type;
    case 'Field':
      return element.field;
    case 'InputField':
      return element.inputField;
    case 'EnumValue':
      return element.enumValue;
    case 'FieldArgument':
      return element.fieldArgument;
    case 'Directive':
      return element.directive;
    case 'DirectiveArgument':
      return element.directiveArgument;
  }
}

interface SearchArgs {
  first: number;
  after?: string | null;
  minScore?: number | null;
}

function page(
  schema: GraphQLSchema,
  hits: ReadonlyArray<SchemaSearchHit>,
  { first, after, minScore }: SearchArgs,
): Array<object> {
  const results = [];
  for (const { coordinate, score } of hits) {
    const element = resolve(schema, coordinate);
    if (element && (minScore == null || score >= minScore)) {
      results.push({
        coordinate,
        score,
        definition: definitionOf(element),
        cursor: coordinate,
        pathsToRoot: () => pathsToRoot(schema, coordinate),
      });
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
}

/**
 * The `__search` meta field definition, present when a schema has a search backend.
 * @internal
 */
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
    resolve: (_source, args, _context, { schema }) => {
      if (args.first < 0) {
        throw new Error('Argument "first" must not be negative.');
      }
      const search = schema.experimentalSemanticSearch;
      invariant(search != null);
      const hits = search(args.query, schema);
      // Only a backend that is itself async makes the field async, so
      // `executeSync` keeps working with a synchronous one.
      return isPromiseLike(hits)
        ? hits.then((resolved) => page(schema, resolved, args))
        : page(schema, hits, args);
    },
  });

/**
 * The `__definitions` meta field definition, present when a schema has a search backend.
 * @internal
 */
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
        const element = resolve(schema, coordinate);
        if (!element) {
          throw new Error(`Unknown schema coordinate "${coordinate}".`);
        }
        return definitionOf(element);
      }),
  });

const MAX_PATHS = 3;

// One step of a walk from a root type. Arrivals link back to where they came
// from instead of each carrying its path, so a long chain that fans out at the
// end costs one node per arrival.
interface Arrival {
  typeName: string;
  // The coordinate walked to get here. A type condition has none.
  step: string | undefined;
  from: Arrival | undefined;
  // Steps from the root, and arrivals from the root: a type condition is an
  // arrival but not a step.
  depth: number;
  links: number;
  // An arrival further back, spaced so that any ancestor is a logarithmic
  // number of hops away. The root points at itself.
  jump: Arrival;
  // Whether this path already went through the type it now arrives at.
  again: boolean;
}

function rootArrival(typeName: string): Arrival {
  const root = {
    typeName,
    step: undefined,
    from: undefined,
    depth: 0,
    links: 0,
    again: false,
  } as Arrival;
  root.jump = root;
  return root;
}

function arrivalFrom(
  from: Arrival,
  typeName: string,
  step: string | undefined,
  again: boolean,
): Arrival {
  const { jump } = from;
  return {
    typeName,
    step,
    from,
    depth: from.depth + (step === undefined ? 0 : 1),
    links: from.links + 1,
    jump:
      from.links - jump.links === jump.links - jump.jump.links
        ? jump.jump
        : from,
    again,
  };
}

// Whether `arrival` is one of `earlier` or came from one of them. Walking the
// whole way back for every arrival is quadratic on a long chain.
function cameFrom(
  arrival: Arrival,
  earlier: ReadonlyArray<Arrival> | undefined,
): boolean {
  for (const ancestor of earlier ?? []) {
    let at = arrival;
    while (at.links > ancestor.links) {
      at = at.jump.links >= ancestor.links ? at.jump : (at.from as Arrival);
    }
    if (at === ancestor) {
      return true;
    }
  }
  return false;
}

function pathOf(arrival: Arrival): Array<string> {
  const path = [];
  for (let at: Arrival | undefined = arrival; at; at = at.from) {
    if (at.step !== undefined) {
      path.push(at.step);
    }
  }
  return path.reverse();
}

// Calls `visit` for every type reachable from the root operation types, nearest
// first. Arguments and input fields count as steps, so input types and enums
// are reached too. A type condition is not a step: it adds no field to a path.
//
// A path may end at a type it already went through, but it is not followed
// from there, so cyclic schemas terminate. At each type, at most MAX_PATHS
// paths are followed further, whether or not they lead anywhere new: that
// keeps apart the routes that share a later field without following every one
// of them.
function walkFromRoots(
  schema: GraphQLSchema,
  visit: (arrival: Arrival) => void,
): void {
  // The arrivals each type was followed from. Only these have arrivals after
  // them, so a path went through a type exactly when it came from one of them.
  const followed = new Map<string, Array<Arrival>>();
  let level: Array<Arrival> = [];
  for (const root of [
    schema.getQueryType(),
    schema.getMutationType(),
    schema.getSubscriptionType(),
  ]) {
    if (root) {
      level.push(rootArrival(root.name));
    }
  }
  while (level.length > 0) {
    const next: Array<Arrival> = [];
    for (const arrival of level) {
      // The members of an abstract type are taken right behind it, so they
      // keep its position among the paths of this length.
      const pending = [arrival];
      let current;
      while ((current = pending.pop())) {
        const from = current;
        const { typeName } = from;
        visit(from);
        let sources = followed.get(typeName);
        if (!sources) {
          sources = [];
          followed.set(typeName, sources);
        }
        if (from.again || sources.length >= MAX_PATHS) {
          continue;
        }
        sources.push(from);
        const type = schema.getType(typeName);
        if (
          isObjectType(type) ||
          isInterfaceType(type) ||
          isInputObjectType(type)
        ) {
          for (const field of Object.values(type.getFields())) {
            const fieldType: GraphQLType = field.type;
            const targets = [getNamedType(fieldType).name];
            if (field instanceof GraphQLField) {
              for (const arg of field.args) {
                targets.push(getNamedType(arg.type).name);
              }
            }
            const step = `${typeName}.${field.name}`;
            for (const target of new Set(targets)) {
              next.push(
                arrivalFrom(
                  from,
                  target,
                  step,
                  cameFrom(from, followed.get(target)),
                ),
              );
            }
          }
        }
        if (isInterfaceType(type) || isUnionType(type)) {
          const members = schema.getPossibleTypes(type);
          for (let i = members.length - 1; i >= 0; i--) {
            const member = members[i].name;
            pending.push(
              arrivalFrom(
                from,
                member,
                undefined,
                cameFrom(from, followed.get(member)),
              ),
            );
          }
        }
      }
    }
    level = next;
  }
}

interface Reached {
  depth: number;
  // The first arrivals that took at least one step, and the first that had
  // not been through the type before.
  stepped: Array<Arrival>;
  fresh: Array<Arrival>;
}

const walks = new WeakMap<GraphQLSchema, Map<string, Reached>>();

// One walk serves every lookup on a schema. Walking again for each hit made a
// page of results quadratic in the size of the schema.
function reachedFromRoots(schema: GraphQLSchema): Map<string, Reached> {
  let reached = walks.get(schema);
  if (!reached) {
    const found = new Map<string, Reached>();
    walkFromRoots(schema, (arrival) => {
      let entry = found.get(arrival.typeName);
      if (!entry) {
        entry = { depth: arrival.depth, stepped: [], fresh: [] };
        found.set(arrival.typeName, entry);
      }
      if (arrival.depth > 0 && entry.stepped.length < MAX_PATHS) {
        entry.stepped.push(arrival);
      }
      if (!arrival.again && entry.fresh.length < MAX_PATHS) {
        entry.fresh.push(arrival);
      }
    });
    reached = found;
    walks.set(schema, reached);
  }
  return reached;
}

/**
 * Returns paths from a root operation type to a schema coordinate, nearest
 * first and in field order. They are not guaranteed to be the shortest that
 * exist, and there can be fewer than exist. At each type, at most three paths
 * are followed further, skipping paths that have already visited that type. A
 * path narrows from an interface or union to its members but not from an
 * object to the interfaces and unions it belongs to.
 * @param schema - The schema to walk.
 * @param coordinate - The schema coordinate to reach.
 * @returns Up to three paths, each a list of coordinates from the root.
 * @internal
 */
export function pathsToRoot(
  schema: GraphQLSchema,
  coordinate: string,
): Array<Array<string>> {
  const element = resolve(schema, coordinate);
  if (
    !element ||
    element.kind === 'Directive' ||
    element.kind === 'DirectiveArgument'
  ) {
    return [];
  }
  const member =
    element.kind === 'NamedType' ? [] : [coordinate.replace(/\(.*$/, '')];
  // Validation refuses an introspection field in the root selection of a
  // subscription, so that one is only reached through a field returning the type.
  const notFromRoot =
    element.kind === 'Field' &&
    element.field.name.startsWith('__') &&
    element.type === schema.getSubscriptionType();
  // A root type itself has no field leading to it. Coming back to a type is
  // a way to reach the type, but a longer way to reach one of its members.
  const reached = reachedFromRoots(schema).get(element.type.name);
  const arrivals =
    member.length === 0 || notFromRoot ? reached?.stepped : reached?.fresh;
  return (arrivals ?? []).map((arrival) => [...pathOf(arrival), ...member]);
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
  if (word.length > 4 && /(ss|us|x|ch|sh)es$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.length > 3 && /[^su]s$/.test(word)) {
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

function buildSearchIndex(schema: GraphQLSchema): SearchIndex {
  const coordinates: Array<string> = [];
  const lengths: Array<number> = [];
  const priors: Array<number> = [];
  const owners: Array<number> = [];
  const postings = new Map<string, Array<[number, number]>>();
  const reached = reachedFromRoots(schema);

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
    const depth = reached.get(type.name)?.depth ?? UNREACHABLE_DEPTH;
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
 * A score is the share of the best score the query could have reached, so a
 * query that matches little scores low even for its first hit.
 */
export const lexicalSchemaSearch: (
  query: string,
  schema: GraphQLSchema,
) => ReadonlyArray<SchemaSearchHit> = (query, schema) => {
  let index = indexes.get(schema);
  if (!index) {
    index = buildSearchIndex(schema);
    indexes.set(schema, index);
  }
  const { coordinates, lengths, priors, owners, averageLength, postings } =
    index;
  const matched = new Map<number, number>();
  let ceiling = 0;
  for (const term of new Set(terms(query))) {
    const list = postings.get(term) ?? [];
    const idf = Math.log(
      1 + (coordinates.length - list.length + 0.5) / (list.length + 0.5),
    );
    ceiling += idf * (K1 + 1) * (1 + OWNER_SHARE);
    for (const [id, tf] of list) {
      const norm = 1 - B + (B * lengths[id]) / averageLength;
      const gain = (idf * tf * (K1 + 1)) / (tf + K1 * norm);
      matched.set(id, (matched.get(id) ?? 0) + gain);
    }
  }
  const hits: Array<SchemaSearchHit> = [];
  for (const [id, own] of matched) {
    const inherited = owners[id] === id ? 0 : (matched.get(owners[id]) ?? 0);
    const score = ((own + OWNER_SHARE * inherited) * priors[id]) / ceiling;
    hits.push({ coordinate: coordinates[id], score });
  }
  return hits.sort(
    (a, b) => b.score - a.score || (a.coordinate < b.coordinate ? -1 : 1),
  );
};
