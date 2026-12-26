# Cross-runtime cases for semantic introspection

Small schemas, run on the graphql-js prototype in this fork and on Hot Chocolate.
`check.mjs` reads the saved responses and prints PASS or FAIL for each case.
The five planned cases exist. Case 6 came out of case 5.

| Case | What runs                                             | graphql-js (bb32daf)   | Hot Chocolate 16.8.3        |
| ---- | ----------------------------------------------------- | ---------------------- | --------------------------- |
| 1    | `__search` and `__definitions`, both switched on      | answered               | answered                    |
| 2    | the same two fields with introspection disabled       | refused                | refused                     |
| 3    | the same two fields with semantic introspection off   | not there              | not there                   |
| 4    | two root fields that share `Post.author`, in `case4/` | 1 path to `User.email` | 2 paths in lr/rl, 5 in wide |
| 5    | five searches on GitHub's schema, in `case5/`         | not run                | 749 paths, 54 of 77 shared  |
| 6    | one search for an interface field, in `case6/`        | not run                | hit returned, no path       |

Cases 4 and 5 also carry answers from the prototype at 7111974, which keeps
routes through a shared field apart: 2 paths to `User.email` in lr/rl and 3 in
wide, and in case 5 640 paths, with one for each of the 77 hits both runtimes
returned.

The checker's output for the committed responses is in `results/check.txt`,
for case 4 in `case4/check.txt` and for case 5 in `case5/check.txt`. Cases 4
and 5 have their own schemas and are checked folder by folder, see
`case4/README.md` and `case5/README.md`.

Case 6 is a gap both runtimes have. The prototype at 7111974 and Hot Chocolate
return `ProfileOwner.email` as the top hit with no path, though a query can
select it through `User`. `case6/README.md` says what the fix has to return.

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
  fragment. A path may also leave through an argument of its last output
  field into an input object and go on over input fields. For a field match
  the last step must be that field. For a type match the last field must
  return that type, allow a fragment on it or, for an input type, take it,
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
The prototype returns at most three paths per result. At bb32daf it also
visits each field once, so routes that share a later field can collapse into
one. Case 4 isolates that, and it is fixed by 7111974. Hot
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
and confirms the checker fails that case each time, 59 ways so far:

```sh
node cases/mutate.mjs cases .
```

The Hot Chocolate runner adds a pass-through field middleware so the SDL loads
without application resolvers. The queries only touch introspection fields.

## Limits

Where `cases.json` lists `scalars`, the checker also accepts `Int` and `Float`
for a runtime that has them, after checking that runtime's saved `__type`
answer in `results/types-*.json` says the same. It predicts `__Field` and
`__Type` results only. Where a query selects `definition`, a coordinate for an
input field, enum value or argument fails with "cannot predict". Case 5
returns input fields and enum values, no arguments, and selects no
`definition`. A path may leave through an argument and continue over input
fields, and the checker walks that too. It does not require a path for
something only an argument reaches, so a runtime that returns none for an
input field still passes. Four of the mutations break case 5 responses and
three break case 6. `mutate.mjs` skips those and says so until
`case5/prepare.mjs` has written the schema into both folders. Where the query
selects only a field's name and type name, two fields with the same name and
type on different parents look the same. The refusal checks are tied to the error
wording of these two versions.
