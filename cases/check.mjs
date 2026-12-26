// node --experimental-strip-types check.mjs <graphql-js checkout> [cases dir]
// Reads cases.json and the saved responses in results/, prints PASS or FAIL per case with reasons.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const repo = process.argv[2];
const dir = process.argv[3] ?? dirname(fileURLToPath(import.meta.url));
const {
  buildSchema,
  getNamedType,
  isAbstractType,
  isInterfaceType,
  isObjectType,
  parse,
  valueFromASTUntyped,
} = await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);

const read = (name) => readFileSync(resolve(dir, name), 'utf8');
const schema = buildSchema(read('schema.graphql'));
const roots = [
  schema.getQueryType(),
  schema.getMutationType(),
  schema.getSubscriptionType(),
].filter(Boolean);
const { runtimes, cases } = JSON.parse(read('cases.json'));

function hasFields(type) {
  return isObjectType(type) || isInterfaceType(type);
}

function leadsTo(from, to) {
  return (
    from === to ||
    (isAbstractType(from) && schema.isSubType(from, to)) ||
    // a field declared on an interface can be selected on any object implementing it
    (isInterfaceType(to) &&
      hasFields(from) &&
      from.getInterfaces().includes(to))
  );
}

// Returns undefined when the path can be selected from a root type and ends at the coordinate.
function walk(path, coordinate) {
  if (path.length === 0) {
    return 'empty path';
  }
  let current;
  for (const [i, step] of path.entries()) {
    const [typeName, fieldName, extra] = step.split('.');
    const type = schema.getType(typeName);
    const field = hasFields(type) ? type.getFields()[fieldName] : undefined;
    if (!field || extra !== undefined) {
      return `${step} is not a field in the schema`;
    }
    if (i === 0 && !roots.includes(type)) {
      return `${step} does not start at a root type`;
    }
    if (i > 0 && !leadsTo(current, type)) {
      return `${step} cannot follow ${path[i - 1]}, which returns ${current.name}`;
    }
    current = getNamedType(field.type);
  }
  const [typeName, member] = coordinate.split('.');
  const target = schema.getType(typeName);
  if (member === undefined) {
    return target && leadsTo(current, target)
      ? undefined
      : `ends at ${current.name}, not ${coordinate}`;
  }
  if (!hasFields(target) || !target.getFields()[member]) {
    // input fields, enum values and arguments need argument-aware walking; no case returns them yet
    return `${coordinate} is not an output field, this checker cannot judge it`;
  }
  return path.at(-1) === coordinate
    ? undefined
    : `last step is ${path.at(-1)}, not ${coordinate}`;
}

function metaFields(doc) {
  return parse(doc).definitions[0].selectionSet.selections.filter((node) =>
    ['__search', '__definitions'].includes(node.name.value),
  );
}

function checkAnswered(doc, responses) {
  const fails = [];
  const notes = [];
  for (const [runtime, response] of Object.entries(responses)) {
    if (response.errors?.length) {
      fails.push(
        `${runtime}: errors is not empty (${response.errors[0].message})`,
      );
    }
    const hits = response.data?.__search ?? [];
    if (hits.length === 0) {
      fails.push(`${runtime}: __search returned nothing`);
    }
    let paths = 0;
    for (const hit of hits) {
      for (const path of hit.pathsToRoot) {
        paths++;
        const problem = walk(path, hit.coordinate);
        if (problem) {
          fails.push(
            `${runtime}: ${hit.coordinate} via [${path.join(', ')}]: ${problem}`,
          );
        }
      }
    }
    notes.push(
      `${runtime}: errors empty, ${paths} paths over ${hits.length} hits walk from a root type`,
    );
  }

  const lookup = metaFields(doc).find(
    (node) => node.name.value === '__definitions',
  );
  const coordinates = valueFromASTUntyped(lookup.arguments[0].value);
  const [first, ...rest] = Object.entries(responses);
  const expected = first[1].data?.__definitions;
  if (expected?.length !== coordinates.length || expected.includes(null)) {
    fails.push(
      `${first[0]}: __definitions did not resolve all of ${coordinates.join(', ')}`,
    );
  } else {
    for (const [i, coordinate] of coordinates.entries()) {
      const name = expected[i].name ?? expected[i].typeName;
      if (name !== coordinate.split('.').at(-1)) {
        fails.push(
          `${first[0]}: __definitions[${i}] is ${name}, asked for ${coordinate}`,
        );
      }
    }
  }
  for (const [runtime, response] of rest) {
    if (!isDeepStrictEqual(response.data?.__definitions, expected)) {
      fails.push(`${runtime}: __definitions differs from ${first[0]}`);
    }
  }
  notes.push(
    `__definitions for ${coordinates.join(', ')} is identical on ${runtimes.length} runtimes`,
  );
  return { fails, notes };
}

function checkBlocked(doc, responses, everyField) {
  const fails = [];
  const notes = [];
  const fields = metaFields(doc);
  for (const [runtime, response] of Object.entries(responses)) {
    for (const field of fields) {
      if (response.data?.[field.name.value] != null) {
        fails.push(`${runtime}: ${field.name.value} still returned data`);
      }
    }
    // messages and codes differ per runtime, the reported location does not
    const blamed = fields
      .filter((field) =>
        (response.errors ?? []).some((error) =>
          error.locations?.some(
            (at) =>
              at.line === field.loc.startToken.line &&
              at.column === field.loc.startToken.column,
          ),
        ),
      )
      .map((field) => field.name.value);
    if (blamed.length === 0) {
      fails.push(`${runtime}: no error points at a meta field`);
    } else if (everyField && blamed.length < fields.length) {
      fails.push(`${runtime}: errors point at ${blamed.join(', ')} only`);
    }
    notes.push(
      `${runtime}: no data, ${response.errors?.length ?? 0} errors, pointing at ${blamed.join(', ') || 'nothing'}`,
    );
  }
  return { fails, notes };
}

let failed = 0;
for (const { id, doc, expect, everyField } of cases) {
  const responses = Object.fromEntries(
    runtimes.map((runtime) => [
      runtime,
      JSON.parse(read(`results/${id}-${runtime}.json`)),
    ]),
  );
  const source = read(doc);
  const { fails, notes } =
    expect === 'answered'
      ? checkAnswered(source, responses)
      : checkBlocked(source, responses, everyField ?? false);
  failed += fails.length > 0 ? 1 : 0;
  console.log(`${fails.length > 0 ? 'FAIL' : 'PASS'} ${id} (expect ${expect})`);
  for (const line of fails.length > 0 ? fails : notes) {
    console.log(`  ${line}`);
  }
}
console.log(`${cases.length - failed}/${cases.length} cases pass`);
process.exitCode = failed > 0 ? 1 : 0;
