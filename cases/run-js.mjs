// node --experimental-strip-types run-js.mjs <graphql-js checkout> schema.graphql case1.graphql [--no-introspection] [--search-off]
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, sdl, doc, ...flags] = process.argv.slice(2);
const {
  GraphQLSchema,
  NoSchemaIntrospectionCustomRule,
  buildSchema,
  executeSync,
  lexicalSchemaSearch,
  parse,
  specifiedRules,
  validate,
} = await import(pathToFileURL(resolve(repo, 'src/index.ts')).href);

const schema = new GraphQLSchema({
  ...buildSchema(readFileSync(sdl, 'utf8')).toConfig(),
  experimentalSemanticSearch: flags.includes('--search-off')
    ? undefined
    : lexicalSchemaSearch,
});
const document = parse(readFileSync(doc, 'utf8'));
// graphql() has no rules argument, and the custom rule is how graphql-js servers turn introspection off
const rules = flags.includes('--no-introspection')
  ? [...specifiedRules, NoSchemaIntrospectionCustomRule]
  : specifiedRules;
const errors = validate(schema, document, rules);
const result =
  errors.length > 0 ? { errors } : executeSync({ schema, document });
console.log(JSON.stringify(result, null, 2));
