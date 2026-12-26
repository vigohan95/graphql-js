// node --experimental-strip-types check.mjs <graphql-js checkout> [cases dir]
// Reads cases.json and the saved responses in results/, prints PASS or FAIL per case with reasons.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const repo = process.argv[2];
const dir = process.argv[3] ?? dirname(fileURLToPath(import.meta.url));
const {
  GraphQLFloat,
  GraphQLInt,
  GraphQLSchema,
  buildSchema,
  doTypesOverlap,
  getNamedType,
  isAbstractType,
  isCompositeType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isListType,
  isNonNullType,
  isObjectType,
  isScalarType,
  isUnionType,
  parse,
  resolveSchemaCoordinate,
  valueFromASTUntyped,
} = await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);

const read = (name) => readFileSync(resolve(dir, name), 'utf8');
const schema = buildSchema(read('schema.graphql'));
const roots = [
  schema.getQueryType(),
  schema.getMutationType(),
  schema.getSubscriptionType(),
].filter(Boolean);
const { runtimes, cases, scalars } = JSON.parse(read('cases.json'));

// The meta fields use Int and Float, so a runtime may have them when the SDL does not. cases.json
// says which ones each runtime has, and that runtime's saved __type answer must say exactly the same.
const builtIns = { int: GraphQLInt, float: GraphQLFloat };

function schemaFor(runtime) {
  if (!scalars) {
    return schema;
  }
  const declared = scalars[runtime];
  if (!Array.isArray(declared)) {
    throw new Error(`cases.json lists no scalars for ${runtime}`);
  }
  const file = `results/types-${runtime}.json`;
  const expected = {
    data: Object.fromEntries(
      Object.entries(builtIns).map(([alias, scalar]) => [
        alias,
        declared.includes(scalar.name) ? { name: scalar.name } : null,
      ]),
    ),
  };
  if (
    !existsSync(resolve(dir, file)) ||
    !isDeepStrictEqual(JSON.parse(read(file)), expected)
  ) {
    throw new Error(`${runtime}: ${file} does not match cases.json`);
  }
  const config = schema.toConfig();
  const extra = Object.values(builtIns).filter(
    (scalar) =>
      declared.includes(scalar.name) && !config.types.includes(scalar),
  );
  return new GraphQLSchema({ ...config, types: [...config.types, ...extra] });
}

function hasFields(type) {
  return isObjectType(type) || isInterfaceType(type);
}

// True when a selection on `to` is valid inside a selection on `from`, the test fragment spreads use.
function leadsTo(from, to) {
  return (
    from === to ||
    (isCompositeType(from) &&
      isCompositeType(to) &&
      doTypesOverlap(schema, from, to))
  );
}

const unions = Object.values(schema.getTypeMap()).filter(isUnionType);

// A fragment can also widen from an object to an interface or union it belongs to. That reaches
// the abstract type, not its other members.
function fragmentTargets(type) {
  const objects = isAbstractType(type) ? schema.getPossibleTypes(type) : [type];
  return [
    type,
    ...objects,
    ...objects.flatMap((o) => o.getInterfaces?.() ?? []),
    ...unions.filter((union) =>
      objects.some((o) => union.getTypes().includes(o)),
    ),
  ];
}

// Types some field returns, plus every type a fragment could narrow them to. A root type
// nothing returns is not in here, and neither is a type nothing refers to.
const returned = new Set();
const queue = [...roots];
const entered = new Set(queue);
for (const type of queue) {
  for (const field of Object.values(type.getFields())) {
    const next = getNamedType(field.type);
    for (const target of isCompositeType(next)
      ? fragmentTargets(next)
      : [next]) {
      returned.add(target);
      if (hasFields(target) && !entered.has(target)) {
        entered.add(target);
        queue.push(target);
      }
    }
  }
}

// Validation refuses an introspection field in the root selection of a subscription.
function isSubscriptionMeta(element) {
  return (
    element.kind === 'Field' &&
    element.type === schema.getSubscriptionType() &&
    element.field.name.startsWith('__')
  );
}

function isReachable(element) {
  // a type or one of its enum values is reached when a field returns the type, and so is an
  // introspection field of the subscription type, which cannot be selected at the root
  return element.kind === 'NamedType' ||
    element.kind === 'EnumValue' ||
    isSubscriptionMeta(element)
    ? returned.has(element.type)
    : entered.has(element.type);
}

// Returns undefined when the path can be selected from a root type and ends at the coordinate.
// A path may leave the selection through an argument: from there on its steps are input fields,
// and it can end at an enum value or an input type but never return to an output field.
function walk(path, element, coordinate) {
  if (!Array.isArray(path) || path.length === 0) {
    return 'empty or malformed path';
  }
  // what a fragment or sub-selection can continue from, and the input types on offer
  let selected;
  let inputs = [];
  for (const [i, step] of path.entries()) {
    const found =
      typeof step === 'string'
        ? resolveSchemaCoordinate(schema, step)
        : undefined;
    const before = `${path[i - 1]}`;
    if (found?.kind === 'Field') {
      if (i === 0 && !roots.includes(found.type)) {
        return `${step} does not start at a root type`;
      }
      if (i === 0 && isSubscriptionMeta(found)) {
        return `${step} cannot be selected on the subscription root`;
      }
      if (i > 0 && !selected) {
        return `${step} is an output field after the input field ${before}`;
      }
      if (i > 0 && !leadsTo(selected, found.type)) {
        return `${step} cannot follow ${before}, which returns ${selected.name}`;
      }
      selected = getNamedType(found.field.type);
      inputs = found.field.args.map((arg) => getNamedType(arg.type));
    } else if (found?.kind === 'InputField' && i > 0) {
      if (!inputs.includes(found.type)) {
        return `${step} cannot follow ${before}, which takes no ${found.type.name}`;
      }
      selected = undefined;
      inputs = [getNamedType(found.inputField.type)];
    } else if (
      found?.kind === 'EnumValue' &&
      element.kind === 'EnumValue' &&
      i > 0 &&
      i === path.length - 1
    ) {
      if (selected !== found.type && !inputs.includes(found.type)) {
        return `${step} cannot follow ${before}, which neither returns nor takes ${found.type.name}`;
      }
    } else {
      return `${step} is not a field that fits at step ${i + 1}`;
    }
  }
  if (element.kind === 'NamedType') {
    return (selected && leadsTo(selected, element.type)) ||
      inputs.includes(element.type)
      ? undefined
      : `ends at ${(selected ?? inputs[0]).name}, not ${coordinate}`;
  }
  // an argument is reached once its field is
  const last =
    element.kind === 'FieldArgument'
      ? `${element.type.name}.${element.field.name}`
      : coordinate;
  return path.at(-1) === last
    ? undefined
    : `last step is ${path.at(-1)}, not ${last}`;
}

function typeKind(type) {
  if (isNonNullType(type)) {
    return 'NON_NULL';
  }
  if (isListType(type)) {
    return 'LIST';
  }
  const kinds = [
    [isScalarType, 'SCALAR'],
    [isObjectType, 'OBJECT'],
    [isInterfaceType, 'INTERFACE'],
    [isUnionType, 'UNION'],
    [isEnumType, 'ENUM'],
    [isInputObjectType, 'INPUT_OBJECT'],
  ];
  return kinds.find(([test]) => test(type))[1];
}

function projectType(type, selectionSet) {
  const out = {};
  for (const node of selectionSet.selections) {
    const key = node.alias?.value ?? node.name.value;
    if (node.name.value === 'name') {
      out[key] = type.name ?? null;
    } else if (node.name.value === 'kind') {
      out[key] = typeKind(type);
    } else {
      throw new Error(`check.mjs cannot predict __Type.${node.name.value}`);
    }
  }
  return out;
}

// What the SDL says the selection on a __SchemaDefinition must return for this element.
function project(element, selectionSet) {
  const typename = { NamedType: '__Type', Field: '__Field' }[element.kind];
  if (!typename) {
    // input fields, enum values and arguments are not in any case yet
    throw new Error(`check.mjs cannot predict a ${element.kind}`);
  }
  const out = {};
  for (const node of selectionSet.selections) {
    if (node.kind === 'InlineFragment') {
      if (node.typeCondition.name.value === typename) {
        Object.assign(out, project(element, node.selectionSet));
      }
      continue;
    }
    const key = node.alias?.value ?? node.name.value;
    if (node.name.value === '__typename') {
      out[key] = typename;
    } else if (element.kind === 'NamedType') {
      Object.assign(out, projectType(element.type, { selections: [node] }));
    } else if (node.name.value === 'name') {
      out[key] = element.field.name;
    } else if (node.name.value === 'type') {
      out[key] = projectType(element.field.type, node.selectionSet);
    } else {
      throw new Error(`check.mjs cannot predict __Field.${node.name.value}`);
    }
  }
  return out;
}

function metaFields(doc) {
  return parse(doc).definitions[0].selectionSet.selections.filter((node) =>
    ['__search', '__definitions'].includes(node.name.value),
  );
}

function argument(node, name) {
  const found = node.arguments.find((arg) => arg.name.value === name);
  return found && valueFromASTUntyped(found.value);
}

function subSelection(node, name) {
  return node.selectionSet.selections.find(
    (child) => child.name?.value === name,
  )?.selectionSet;
}

function checkSearch(node, response, mustReach, fails, known, noPath) {
  const hits = response.data?.__search;
  const first = argument(node, 'first');
  if (!Array.isArray(hits) || hits.length === 0 || hits.length > first) {
    fails.push(`__search did not return between 1 and ${first} hits`);
    return 0;
  }
  const definition = subSelection(node, 'definition');
  let paths = 0;
  const coordinates = new Set();
  for (const hit of hits) {
    if (typeof hit?.coordinate !== 'string') {
      fails.push(`${JSON.stringify(hit?.coordinate)} is not a string`);
      continue;
    }
    // a second hit for the same coordinate could carry paths the checks on the first never see
    if (coordinates.has(hit.coordinate)) {
      fails.push(`${hit.coordinate} is returned twice`);
      continue;
    }
    coordinates.add(hit.coordinate);
    const element = resolveSchemaCoordinate(known, hit.coordinate);
    if (!element) {
      fails.push(`${hit.coordinate} is not in the schema`);
      continue;
    }
    if (
      definition &&
      !isDeepStrictEqual(hit.definition, project(element, definition))
    ) {
      fails.push(`${hit.coordinate}: definition does not match the SDL`);
    }
    if (!Array.isArray(hit.pathsToRoot)) {
      fails.push(`${hit.coordinate}: pathsToRoot is not a list`);
      continue;
    }
    // The RFC lets a server leave paths out and sets no minimum. This checker asks for at least one
    // where a query can reach the hit. A runtime that returns none has to be named in cases.json,
    // so it shows up as a finding.
    const pathless = hit.pathsToRoot.length === 0 && isReachable(element);
    if (pathless && !noPath.includes(hit.coordinate)) {
      fails.push(`${hit.coordinate}: reachable, but no path returned`);
    }
    if (!pathless && noPath.includes(hit.coordinate)) {
      fails.push(`${hit.coordinate}: cases.json says no path comes back`);
    }
    const seen = new Set();
    for (const path of hit.pathsToRoot) {
      paths++;
      const problem =
        walk(path, element, hit.coordinate) ??
        (seen.has(String(path)) ? 'returned twice' : undefined);
      seen.add(String(path));
      if (problem) {
        fails.push(`${hit.coordinate} via [${path}]: ${problem}`);
      }
    }
  }
  for (const coordinate of [...mustReach, ...noPath]) {
    if (!hits.some((hit) => hit?.coordinate === coordinate)) {
      fails.push(`__search did not return ${coordinate}`);
    }
  }
  return paths;
}

function checkDefinitions(node, response, fails) {
  const coordinates = argument(node, 'coordinates');
  const expected = coordinates.map((coordinate) => {
    const element = resolveSchemaCoordinate(schema, coordinate);
    if (!element) {
      throw new Error(`${coordinate} in the query is not in the schema`);
    }
    return project(element, node.selectionSet);
  });
  if (!isDeepStrictEqual(response.data?.__definitions, expected)) {
    fails.push(
      `__definitions does not match the SDL for ${coordinates.join(', ')}`,
    );
  }
  return coordinates;
}

// Path counts and order are the point of some cases, so cases.json can pin a hit's paths per runtime.
function checkPinned(pinned, runtime, response, fails) {
  for (const [coordinate, perRuntime] of Object.entries(pinned)) {
    const expected = perRuntime[runtime];
    if (!Array.isArray(expected)) {
      throw new Error(
        `cases.json pins no paths to ${coordinate} for ${runtime}`,
      );
    }
    const hit = response.data?.__search?.find?.(
      (candidate) => candidate?.coordinate === coordinate,
    );
    if (!isDeepStrictEqual(hit?.pathsToRoot, expected)) {
      fails.push(`${coordinate}: paths are not the ones cases.json pins`);
    }
  }
}

function checkAnswered(
  doc,
  responses,
  { mustReach = [], paths: pinned = {}, noPath = {} },
) {
  const fails = [];
  const notes = [];
  const fields = metaFields(doc);
  for (const [runtime, response] of Object.entries(responses)) {
    const mine = [];
    if (Object.hasOwn(response, 'errors')) {
      mine.push('response has errors');
    }
    let paths = 0;
    let coordinates = [];
    for (const node of fields) {
      if (node.name.value === '__search') {
        paths = checkSearch(
          node,
          response,
          mustReach,
          mine,
          schemaFor(runtime),
          noPath[runtime] ?? [],
        );
      } else {
        coordinates = checkDefinitions(node, response, mine);
      }
    }
    checkPinned(pinned, runtime, response, mine);
    fails.push(...mine.map((line) => `${runtime}: ${line}`));
    const pins = Object.entries(pinned).map(
      ([coordinate, perRuntime]) =>
        `, ${perRuntime[runtime].length} pinned to ${coordinate}`,
    );
    const gaps = noPath[runtime]?.length
      ? `, no path to ${noPath[runtime].join(', ')} as cases.json says`
      : '';
    const definitions =
      coordinates.length > 0
        ? `, definitions match the SDL, __definitions correct for ${coordinates.join(', ')}`
        : '';
    notes.push(
      `${runtime}: no errors, ${paths} paths walk from a root type${pins.join('')}${gaps}${definitions}`,
    );
  }
  return { fails, notes };
}

// How each runtime words the two refusals. Location alone cannot tell them apart.
const refusals = {
  'introspection-disabled': {
    'graphql-js': (error, name) =>
      error.message ===
      `GraphQL introspection has been disabled, but the requested query contained the field "${name}".`,
    hotchocolate: (error, name) =>
      error.extensions?.code === 'HC0046' && error.extensions.field === name,
  },
  'feature-off': {
    'graphql-js': (error, name) =>
      error.message.startsWith(`Cannot query field "${name}" on type "Query".`),
    hotchocolate: (error, name) =>
      error.message.includes('does not exist') &&
      error.extensions?.type === 'Query' &&
      error.extensions.field === name,
  },
};

function checkRefused(doc, responses, { expect, everyField }) {
  const fails = [];
  const notes = [];
  const fields = metaFields(doc);
  for (const [runtime, response] of Object.entries(responses)) {
    const matches = refusals[expect][runtime.replace(/-[^-]*$/, '')];
    const errors = response.errors;
    // a validation error leaves no data key at all; data: null would mean execution started
    if (Object.hasOwn(response, 'data')) {
      fails.push(`${runtime}: response has data`);
    }
    if (!Array.isArray(errors) || errors.length === 0) {
      fails.push(`${runtime}: errors is not a non-empty list`);
      continue;
    }
    const refused = [];
    for (const error of errors) {
      const field =
        typeof error?.message === 'string' &&
        error.path === undefined &&
        error.locations?.length === 1 &&
        fields.find(
          (node) =>
            error.locations[0].line === node.loc.startToken.line &&
            error.locations[0].column === node.loc.startToken.column &&
            matches(error, node.name.value),
        );
      if (field) {
        refused.push(field.name.value);
      } else {
        fails.push(
          `${runtime}: unexpected error for ${expect}: ${JSON.stringify(error)}`,
        );
      }
    }
    if (new Set(refused).size !== refused.length) {
      fails.push(`${runtime}: a field is refused twice`);
    }
    if (everyField && refused.length < fields.length) {
      fails.push(`${runtime}: only ${refused.join(', ')} refused`);
    }
    notes.push(
      `${runtime}: no data, ${errors.length} ${expect} errors, for ${refused.join(', ')}`,
    );
  }
  return { fails, notes };
}

let failed = 0;
for (const spec of cases) {
  const responses = Object.fromEntries(
    runtimes.map((runtime) => [
      runtime,
      JSON.parse(read(`results/${spec.id}-${runtime}.json`)),
    ]),
  );
  const source = read(spec.doc);
  let result;
  try {
    result =
      spec.expect === 'answered'
        ? checkAnswered(source, responses, spec)
        : checkRefused(source, responses, spec);
  } catch (error) {
    result = { fails: [error.message] };
  }
  const { fails, notes } = result;
  failed += fails.length > 0 ? 1 : 0;
  console.log(
    `${fails.length > 0 ? 'FAIL' : 'PASS'} ${spec.id} (expect ${spec.expect})`,
  );
  for (const line of fails.length > 0 ? fails : notes) {
    console.log(`  ${line}`);
  }
}
console.log(`${cases.length - failed}/${cases.length} cases pass`);
process.exitCode = failed > 0 ? 1 : 0;
