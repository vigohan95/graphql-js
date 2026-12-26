// node --experimental-strip-types run-js.mjs <graphql-js checkout> schema.graphql case1.graphql [--no-introspection] [--search-off]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, sdl, doc, ...flags] = process.argv.slice(2);
const {
  GraphQLSchema,
  NoSchemaIntrospectionCustomRule,
  buildSchema,
  graphqlSync,
  lexicalSchemaSearch,
  specifiedRules,
} = await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);

const schema = new GraphQLSchema({
  ...buildSchema(readFileSync(sdl, 'utf8')).toConfig(),
  experimentalSemanticSearch: flags.includes('--search-off')
    ? undefined
    : lexicalSchemaSearch,
});
// the custom rule is how a graphql-js server turns introspection off
const rules = flags.includes('--no-introspection')
  ? [...specifiedRules, NoSchemaIntrospectionCustomRule]
  : specifiedRules;
const result = graphqlSync({
  schema,
  source: readFileSync(doc, 'utf8'),
  rules,
});
console.log(JSON.stringify(result, null, 2));
