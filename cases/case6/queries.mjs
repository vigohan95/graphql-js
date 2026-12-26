// node --experimental-strip-types queries.mjs <graphql-js checkout> > queries.txt
// Validates query.graphql, then turns every path the saved responses return into a query and validates that.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const {
  buildSchema,
  getNamedType,
  isCompositeType,
  isInterfaceType,
  isObjectType,
  isRequiredArgument,
  parse,
  resolveSchemaCoordinate,
  validate,
} = await import(pathToFileURL(resolve(process.argv[2], 'src/index.ts')).href);

const schema = buildSchema(readFileSync('schema.graphql', 'utf8'));
const errorsIn = (source) => validate(schema, parse(source)).length;

// A step whose parent is not what the step before returns needs a fragment. Required arguments
// become variables, so the query validates without inventing values.
function queryFor(path) {
  const variables = [];
  let open = '';
  let close = '';
  let at;
  for (const step of path) {
    const found = resolveSchemaCoordinate(schema, step);
    if (found?.kind !== 'Field') {
      throw new Error(`${step} is not an output field`);
    }
    const { type, field } = found;
    if (at === undefined) {
      open = 'query';
      if (type === schema.getMutationType()) {
        open = 'mutation';
      } else if (type === schema.getSubscriptionType()) {
        open = 'subscription';
      }
    } else if (at !== type) {
      open += ` { ... on ${type.name}`;
      close = ' }' + close;
    }
    const args = field.args.filter(isRequiredArgument).map((arg) => {
      variables.push(`$v${variables.length}: ${arg.type}`);
      return `${arg.name}: $v${variables.length - 1}`;
    });
    open += ` { ${field.name}${args.length > 0 ? `(${args.join(', ')})` : ''}`;
    close = ' }' + close;
    at = getNamedType(field.type);
  }
  const leaf = isCompositeType(at) ? ' { __typename }' : '';
  const [operation, ...rest] = open.split(' ');
  const head =
    variables.length > 0 ? `${operation} (${variables.join(', ')})` : operation;
  return [head, ...rest].join(' ') + leaf + close;
}

// The path case 6 is waiting for: from a query field to a field that returns an object, then
// to a field of an interface that object implements. A path through a mutation, or one that only
// reaches the interface through another abstract type, validates too but is not this fix.
function entersThroughImplementer(path) {
  if (path.length < 2) {
    return false;
  }
  const [first, before, last] = [path[0], path.at(-2), path.at(-1)].map(
    (step) => resolveSchemaCoordinate(schema, step),
  );
  const object = getNamedType(before.field?.type);
  return (
    first.type === schema.getQueryType() &&
    isInterfaceType(last.type) &&
    isObjectType(object) &&
    object.getInterfaces().includes(last.type)
  );
}

console.log(
  `query.graphql: ${errorsIn(readFileSync('query.graphql', 'utf8'))} validation errors`,
);
const { runtimes, cases } = JSON.parse(readFileSync('cases.json', 'utf8'));
for (const runtime of runtimes) {
  for (const { id } of cases) {
    const response = JSON.parse(
      readFileSync(`results/${id}-${runtime}.json`, 'utf8'),
    );
    for (const { coordinate, pathsToRoot } of response.data.__search) {
      if (pathsToRoot.length === 0) {
        console.log(`${runtime}: ${coordinate} has no path, no query to build`);
      }
      const direct = pathsToRoot.filter(entersThroughImplementer).length;
      console.log(
        `${runtime}: ${coordinate}: ${direct} paths from a query field through an implementing object`,
      );
      for (const path of pathsToRoot) {
        const query = queryFor(path);
        console.log(
          `${runtime}: ${coordinate} via ${path.join(' > ')}: ${errorsIn(query)} validation errors in ${query}`,
        );
      }
    }
  }
}
