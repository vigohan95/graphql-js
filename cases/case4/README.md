# Case 4: two root fields share a later field

I tested three schemas. Two differ only in the order of `Query.left` and
`Query.right`. The third adds four more root fields. In all three, each root
field returns `Post`, and `Post.author` leads to `User.email`.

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

In these runs, paths followed root field order. Reversing `left` and `right`
reversed the two paths to `Post.author` on both runtimes. For `User.email`,
Hot Chocolate returned both paths in that order. The prototype returned only
the first.

In `wide`, graphql-js returned the first three paths to `Post.author` and one
to `User.email`. Hot Chocolate returned the first five for each. Neither
listed `featured`.

The prototype visits `Post.author` only once, so it never follows the second
route to `User.email`. This happens before the three-path limit is reached.
The RFC describes separate entries for different paths and allows
implementations to return fewer than all possible paths.

## Int and Float

Hot Chocolate also returns `String`, `Boolean`, `Int` and `Float` for this
query. The schema never names `Int` or `Float`, but `__search` takes `first:
Int!` and returns `score: Float`. `types.graphql` asks each runtime for both
with `__type`. `cases.json` lists which of the two each runtime has, and
`check.mjs` fails the folder unless that runtime's saved answer in
`results/types-*.json` says exactly the same. Only then does it accept those
scalars as hits. Hot Chocolate has both. graphql-js at bb32daf has `Float` and
returns null for `Int`, so `query ($n: Int!)` fails there with `Unknown type
"Int"`. That is fixed on the `semantic-introspection` branch in 2dc4319. The
results here stay at bb32daf.

## Run it

From `cases/case4`, `sh run.sh js` and `sh run.sh hc`, then
`node paths.mjs > results.txt`. From the repo root:

```sh
node --experimental-strip-types cases/check.mjs . cases/case4/lr
```

`rl` and `wide` the same way.
