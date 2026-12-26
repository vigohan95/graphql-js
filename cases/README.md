# Cross-runtime cases for semantic introspection

Small schemas, run on the graphql-js prototype in this fork and on Hot Chocolate.
`check.mjs` reads the saved responses and prints PASS or FAIL for each case.
Four of the five planned cases exist. Root paths on a larger schema are still
to do.

| Case | What runs                                             | graphql-js (bb32daf)   | Hot Chocolate 16.8.3        |
| ---- | ----------------------------------------------------- | ---------------------- | --------------------------- |
| 1    | `__search` and `__definitions`, both switched on      | answered               | answered                    |
| 2    | the same two fields with introspection disabled       | refused                | refused                     |
| 3    | the same two fields with semantic introspection off   | not there              | not there                   |
| 4    | two root fields that share `Post.author`, in `case4/` | 1 path to `User.email` | 2 paths in lr/rl, 5 in wide |

The checker's output for the committed responses is in `results/check.txt`,
and for case 4 in `case4/check.txt`. Case 4 has its own schemas and is
checked folder by folder, see `case4/README.md`.

## Case 1: both fields answer

`case1.graphql` searches `schema.graphql` for "email of a user" and looks up
three coordinates with `__definitions`. The checker passes when, on each runtime,

- the response has no `errors`,
- `__definitions` returns what the SDL says for `User.email`,
  `Query.userByEmail` and `User`: the typename, the name, and the kind where
  the query asks for it,
- `__search` returns at most `first` hits, `User.email` among them, and each
  hit's `definition` matches the SDL,
- every path starts at a field of a root type and each step is a field that
  can be selected on what the previous step returns, directly or through a
  fragment. For a field match the last step must be that field. For a type
  match the last field must return that type or allow a fragment on it,
- no hit that a query can reach comes back with zero paths, and no path is
  listed twice.

Both runtimes are checked against the SDL, not against each other, so two
wrong answers that agree still fail.

graphql-js returns 7 paths and Hot Chocolate 11. All of them walk.

|                       | graphql-js (bb32daf)                              | Hot Chocolate 16.8.3                      |
| --------------------- | ------------------------------------------------- | ----------------------------------------- |
| `__search` top three  | `User.email`, `Query.userByEmail`, `User.friends` | `Query.userByEmail`, `User`, `User.email` |
| paths to `User.email` | 3                                                 | 5                                         |

The three paths graphql-js returns are the first three Hot Chocolate returns.
The prototype returns at most three paths per result. It also visits each
field once, so routes that share a later field can collapse into one. Hot
Chocolate returned separate routes through `Mutation.publish` and
`Subscription.published`. Both go through `Post.author`.

The rankings differ. These cases check the returned coordinates and paths. I
haven't compared search quality across the two runtimes.

## Case 2: introspection disabled

graphql-js validates with `NoSchemaIntrospectionCustomRule`. Hot Chocolate is
built with `DisableIntrospection()`. Semantic introspection stays switched on.
`case2-search.graphql` and `case2-definitions.graphql` ask for one field each,
and `case2-both.graphql` asks for both. A response passes when it has no
`data` key and every error is that runtime's introspection refusal for a field
in the query, at that field's line and column: the
`NoSchemaIntrospectionCustomRule` message in graphql-js, code `HC0046` with
the field name in Hot Chocolate.

Both runtimes rejected each field when queried separately. In the combined
query, graphql-js reported two errors. Hot Chocolate 16.8.3 reported one, at
`__search`, the first field in that document. Neither response contained data.

## Case 3: semantic introspection off

`case3.graphql` asks for both fields on a schema built without the feature
(no `experimentalSemanticSearch` in graphql-js, `EnableSemanticIntrospection =
false` in Hot Chocolate). Ordinary introspection is left on. Both runtimes
answer with two unknown-field errors, one per field. The checker requires a
separate unknown-field error for each and fails if it sees an introspection
refusal instead, so cases 2 and 3 can't stand in for each other.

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

`check.mjs` exits 1 if any case fails. `mutate.mjs` breaks the saved
responses one way at a time (a path that skips a field, a leaked result, two
runtimes wrong in the same way, case 2 and case 3 responses swapped and so on)
and confirms the checker fails that case each time, 40 ways so far:

```sh
node cases/mutate.mjs cases .
```

The Hot Chocolate runner adds a pass-through field middleware so the SDL loads
without application resolvers. The queries only touch introspection fields.

## Limits

Where `cases.json` lists `scalars`, the checker also accepts `Int` and `Float`
for a runtime that has them, after checking that runtime's saved `__type`
answer in `results/types-*.json` says the same. It predicts `__Field` and
`__Type` results only. A coordinate for an input field, enum value or argument
fails with "cannot predict". No case returns one yet. Where the query selects
only a field's name and type name, two fields with the same name and type on
different parents look the same. The refusal checks are tied to the error
wording of these two versions.
