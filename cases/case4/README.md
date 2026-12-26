# Case 4: two root fields share a later field

`Query.left` and `Query.right` both return `Post`, and `Post.author` leads to
`User.email`. The same three types are written in three orders:

| Folder | Query fields                                           |
| ------ | ------------------------------------------------------ |
| `lr`   | `left`, `right`                                        |
| `rl`   | `right`, `left`                                        |
| `wide` | `left`, `right`, `top`, `latest`, `pinned`, `featured` |

`search.graphql` runs on each. `check.mjs` passes all three on both runtimes
(`check.txt`). `paths.mjs` lists what came back (`results.txt`).

|                               | graphql-js (bb32daf) | Hot Chocolate 16.8.3 |
| ----------------------------- | -------------------- | -------------------- |
| paths to `Post.author`, lr/rl | 2                    | 2                    |
| paths to `User.email`, lr/rl  | 1                    | 2                    |
| paths to `Post.author`, wide  | 3                    | 5                    |
| paths to `User.email`, wide   | 1                    | 5                    |

Both runtimes list paths in the order the root fields are written. Swapping
`left` and `right` swaps the paths on both sides, and in `lr` graphql-js's one
path to `User.email` goes through `left`, in `rl` through `right`. With six
root fields graphql-js stops at three paths and Hot Chocolate at five. Both
keep the first ones in field order, so `featured` is never listed.

The single path to `User.email` is the prototype, not the limit. It enters
`Post.author` once, from the first `Post` it reaches, so the second route is
never walked. The RFC says a definition reachable from several root fields
lists each path separately, and also that the list need not be complete.

Hot Chocolate also returns `String`, `Boolean`, `Int` and `Float` for this
query. The schema never names `Int` or `Float`. The RFC's `__search` takes
`first: Int!` and returns `score: Float`, so the checker counts both as part of
any schema with the feature. Hot Chocolate resolves `__type(name: "Int")`. The
prototype returns null for it and fails `__definitions(coordinates: ["Int"])`.

## Run it

From `cases/case4`, `sh run.sh js` and `sh run.sh hc`, then
`node paths.mjs > results.txt`. From the repo root:

```sh
node --experimental-strip-types cases/check.mjs . cases/case4/lr
```
