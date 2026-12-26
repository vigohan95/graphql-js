// node --experimental-strip-types run-js.mjs <graphql-js checkout> schema.graphql case1.graphql
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, sdl, doc] = process.argv.slice(2);
const { GraphQLSchema, buildSchema, graphqlSync, lexicalSchemaSearch } =
  await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);

const schema = new GraphQLSchema({
  ...buildSchema(readFileSync(sdl, 'utf8')).toConfig(),
  experimentalSemanticSearch: lexicalSchemaSearch,
});
const result = graphqlSync({ schema, source: readFileSync(doc, 'utf8') });
console.log(JSON.stringify(result, null, 2));
