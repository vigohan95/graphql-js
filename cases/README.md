# Cross-runtime cases for semantic introspection

One schema and one query, run on the graphql-js prototype in this fork and on
Hot Chocolate. Only case 1 exists so far. Four more are planned.

## Case 1

`case1.graphql` searches `schema.graphql` for "email of a user" and looks up
three coordinates with `__definitions`.

|                                                               | graphql-js (bb32daf)                              | Hot Chocolate 16.8.3                      |
| ------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------- |
| `__definitions` for `User.email`, `Query.userByEmail`, `User` | same three results                                | same three results                        |
| `__search` top three                                          | `User.email`, `Query.userByEmail`, `User.friends` | `Query.userByEmail`, `User`, `User.email` |
| paths to `User.email`                                         | 3                                                 | 5                                         |

The three paths graphql-js returns are the first three Hot Chocolate returns.
Hot Chocolate adds two that go through `Mutation.publish` and
`Subscription.published`. The prototype stops at three paths per result
(`MAX_PATHS`), so this is a limit I chose, not a reachability difference.
Ranking differs because the two BM25 setups differ. I haven't compared search
quality.

Raw output is in `results/`.

## Run it

graphql-js, from the repo root, Node 24:

```sh
node --experimental-strip-types cases/run-js.mjs . cases/schema.graphql cases/case1.graphql
```

Hot Chocolate, .NET SDK 10.0.116:

```sh
cd cases
dotnet run -c Release -- schema.graphql case1.graphql
```

The Hot Chocolate runner adds a pass-through field middleware so the SDL loads
without application resolvers. The query only touches introspection fields.

The runners print the response and nothing else. They don't assert anything yet.
