// node --experimental-strip-types run-js.mjs <ours|draco> <checkout> schema.graphql query.graphql
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [impl, repo, sdl, doc] = process.argv.slice(2);
const gql = await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);
// the two forks name the opt-in differently
const flag =
  impl === 'ours'
    ? { experimentalSemanticSearch: gql.lexicalSchemaSearch }
    : { experimentalSemanticIntrospection: {} };
const schema = new gql.GraphQLSchema({
  ...gql.buildSchema(readFileSync(sdl, 'utf8')).toConfig(),
  ...flag,
});
const result = gql.graphqlSync({ schema, source: readFileSync(doc, 'utf8') });
console.log(JSON.stringify(result, null, 2));
