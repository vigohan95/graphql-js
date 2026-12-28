// npx tsx run-hive.ts <hive checkout>/packages/semantic-introspection schema.graphql query.graphql
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSchema, graphql } from 'graphql';

const [pkg, sdl, doc] = process.argv.slice(2);
const { applySemanticIntrospection } = await import(
  pathToFileURL(resolve(pkg, 'src/index.ts')).href
);
const schema = applySemanticIntrospection(
  buildSchema(readFileSync(sdl, 'utf8')),
);
const result = await graphql({ schema, source: readFileSync(doc, 'utf8') });
console.log(JSON.stringify(result, null, 2));
