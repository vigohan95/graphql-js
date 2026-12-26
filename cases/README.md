# Cross-runtime cases for semantic introspection

One schema, run on the graphql-js prototype in this fork and on Hot Chocolate.
`check.mjs` reads the saved responses and prints PASS or FAIL for each case.
Three of the five planned cases exist. Multiple paths and root paths on a
larger schema are still to do.

| Case | What runs                                           | graphql-js (bb32daf) | Hot Chocolate 16.8.3 |
| ---- | --------------------------------------------------- | -------------------- | -------------------- |
| 1    | `__search` and `__definitions`, both switched on    | answered             | answered             |
| 2    | the same two fields with introspection disabled     | blocked              | blocked              |
| 3    | the same two fields with semantic introspection off | blocked              | blocked              |

The checker's output for the committed responses is in `results/check.txt`.

## Case 1: both fields answer

`case1.graphql` searches `schema.graphql` for "email of a user" and looks up
three coordinates with `__definitions`. The checker passes when

- `errors` is empty on both runtimes,
- `__definitions` resolves `User.email`, `Query.userByEmail` and `User`, and
  the two responses are identical,
- every path in `pathsToRoot` starts at a field of a root type, each step is a
  field on the type the previous step returns (or on a member of that union or
  interface), and the last step is the coordinate.

graphql-js returns 7 paths and Hot Chocolate 11. All of them walk.

|                       | graphql-js (bb32daf)                              | Hot Chocolate 16.8.3                      |
| --------------------- | ------------------------------------------------- | ----------------------------------------- |
| `__search` top three  | `User.email`, `Query.userByEmail`, `User.friends` | `Query.userByEmail`, `User`, `User.email` |
| paths to `User.email` | 3                                                 | 5                                         |

The three paths graphql-js returns are the first three Hot Chocolate returns.
Hot Chocolate adds two that go through `Mutation.publish` and
`Subscription.published`. The prototype stops at three paths per result
(`MAX_PATHS`), so this is a limit I chose, not a reachability difference.
Ranking differs because the two BM25 setups differ. The checker doesn't compare
ranking, and I haven't compared search quality.

## Case 2: introspection disabled

graphql-js validates with `NoSchemaIntrospectionCustomRule`. Hot Chocolate is
built with `DisableIntrospection()`. Semantic introspection stays switched on.
`case2-search.graphql` and `case2-definitions.graphql` ask for one field each,
and `case2-both.graphql` asks for both. A response passes when it carries no
data for the field and an error points at the field's line and column.

Both runtimes reject each field on its own. They differ on the document with
both fields: graphql-js reports two errors, one per field. Hot Chocolate
reports one, for the first introspection field it meets, and stops. Neither
returns data.

## Case 3: semantic introspection off

`case3.graphql` asks for both fields on a schema built without the feature
(no `experimentalSemanticSearch` in graphql-js, `EnableSemanticIntrospection =
false` in Hot Chocolate). Ordinary introspection is left on. Both runtimes
answer with two unknown-field errors, one per field, and the checker requires
both.

## Run it

Regenerate the graphql-js responses from `cases/`, Node 24:

```sh
sh run-all.sh js
```

Regenerate the Hot Chocolate responses, .NET SDK 10.0.116:

```sh
sh run-all.sh hc
```

Check the saved responses, from the repo root:

```sh
node --experimental-strip-types cases/check.mjs .
```

`check.mjs` exits 1 if any case fails. `mutate.mjs` breaks one saved response
at a time (a path that skips a field, a leaked result, a missing error and so
on) and confirms the checker fails each time:

```sh
node cases/mutate.mjs cases .
```

The Hot Chocolate runner adds a pass-through field middleware so the SDL loads
without application resolvers. The queries only touch introspection fields.

## Limits

The path check covers output fields and types. A coordinate for an input
field, enum value or argument fails with "this checker cannot judge it". No
case returns one yet. Errors are matched by location only, since messages and
codes differ between the runtimes.
