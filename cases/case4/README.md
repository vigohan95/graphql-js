# Case 4: two root fields share a later field

I tested three schemas. Two differ only in the order of `Query.left` and
`Query.right`. The third adds four more root fields. In all three, each root
field returns `Post`, and `Post.author` leads to `User.email`.

| Folder | Query fields                                           |
| ------ | ------------------------------------------------------ |
| `lr`   | `left`, `right`                                        |
| `rl`   | `right`, `left`                                        |
| `wide` | `left`, `right`, `top`, `latest`, `pinned`, `featured` |

`search.graphql` runs on each. `check.mjs` passes all three on each runtime
(`check.txt`). `paths.mjs` lists what came back (`results.txt`).

|                               | graphql-js (bb32daf) | graphql-js (5fc0bb1) | Hot Chocolate 16.8.3 |
| ----------------------------- | -------------------- | -------------------- | -------------------- |
| paths to `Post.author`, lr/rl | 2                    | 2                    | 2                    |
| paths to `User.email`, lr/rl  | 1                    | 2                    | 2                    |
| paths to `Post.author`, wide  | 3                    | 3                    | 5                    |
| paths to `User.email`, wide   | 1                    | 3                    | 5                    |

In these runs, paths followed root field order. Reversing `left` and `right`
reversed the two paths to `Post.author` on both runtimes. For `User.email`,
Hot Chocolate returned both paths in that order. The prototype at bb32daf
returned only the first.

In `wide`, graphql-js at bb32daf returned the first three paths to
`Post.author` and one to `User.email`. Hot Chocolate returned the first five
for each. Neither listed `featured`.

At bb32daf the prototype visits `Post.author` only once, so it never follows
the second route to `User.email`. This happens before the three-path limit is
reached. The RFC describes separate entries for different paths and allows
implementations to return fewer than all possible paths.

4724f0b and 5fc0bb1 on the `semantic-introspection` branch fix that. A type's
fields are now followed for the first three paths that lead somewhere new from
it, and a path is not followed past a type it already went through. The
answers at 5fc0bb1 are saved next to the old ones. It returns both routes to
`User.email` in `lr` and `rl`, in the same order as Hot Chocolate, and the
first three of Hot Chocolate's five in `wide`.

`cases.json` pins the paths to `User.email` for each runtime in each folder,
and the checker fails when a response has other paths or the same ones in
another order.

## Int and Float

Hot Chocolate also returns `String`, `Boolean`, `Int` and `Float` for this
query. The schema never names `Int` or `Float`, but `__search` takes `first:
Int!` and returns `score: Float`. `types.graphql` asks each runtime for both
with `__type`. `cases.json` lists which of the two each runtime has, and
`check.mjs` fails the folder unless that runtime's saved answer in
`results/types-*.json` says exactly the same. Only then does it accept those
scalars as hits. Hot Chocolate has both. graphql-js at bb32daf has `Float` and
returns null for `Int`, so `query ($n: Int!)` fails there with `Unknown type
"Int"`. That is fixed on the `semantic-introspection` branch in 2dc4319, and the
5fc0bb1 answers saved here have both.

## Run it

From `cases/case4`, `sh run.sh js` and `sh run.sh hc`, then
`node paths.mjs > results.txt`. For the fixed prototype, check out the
`semantic-introspection` branch at 5fc0bb1 somewhere else and run
`sh run.sh js <that checkout> 5fc0bb1`. From the repo root:

```sh
node --experimental-strip-types cases/check.mjs . cases/case4/lr
```

`rl` and `wide` the same way.
