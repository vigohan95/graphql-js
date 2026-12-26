# Case 5: root paths on a large schema

GitHub's public schema, 1,768 types, as pinned in
[graphql/ai-wg](https://github.com/graphql/ai-wg/tree/552a5d7/benchmark/evaluation/src/schemas/github).
The schema is not committed here. `prepare.mjs` downloads it, checks its
sha256 and removes `@deprecated` from eight object fields, because Hot
Chocolate won't build a schema where an object deprecates a field its
interface doesn't. Both runtimes load the edited file.

Five searches, `first: 50` each, asking only for `coordinate` and
`pathsToRoot`. `check.mjs` walks all 1,389 returned paths against the SDL and
passes both runtimes (`check.txt`). `compare.mjs` lines up the hits both
returned (`results.txt`).

|                                           | graphql-js (4bd6446) | Hot Chocolate 16.8.3 |
| ----------------------------------------- | -------------------- | -------------------- |
| paths returned over the five searches     | 640                  | 749                  |
| most paths for one hit                    | 3                    | 5                    |
| of the 77 hits both returned, with a path | 77                   | 54                   |

The rankings barely overlap, 77 hits out of 250. On those:

- 23 came back from Hot Chocolate with no path: 19 input fields, 2 enum values
  that only an input field uses, 2 input types. graphql-js walks from a field
  into its arguments, so it returned paths such as
  `Mutation.createIssue > CreateIssueInput.labelIds`. Hot Chocolate did return
  paths to enum values that an output field returns.
- Of the 54 with paths on both sides, 43 had the same shortest returned path
  length. For 10, graphql-js saved one step through `Query.node` and a
  fragment (`Query.node > Team.members`). For `TeamMemberRole.MAINTAINER` it
  returned three steps against six, also taking the `role` argument of
  `Team.members` where Hot Chocolate followed output fields. Hot Chocolate
  does use `Query.node` for other hits (`Query.node > DiscussionCategory.id`),
  so I can't say from the outside what decides it.

Hot Chocolate returned `ProfileOwner.email` and `Comment.viewerDidAuthor` with
no path. No field returns those two interfaces, only objects that implement
them, so a path needs a fragment on the interface. `cases.json` names the two
under `noPath`, and the checker fails if that list and the response disagree.
Neither coordinate appeared in graphql-js's top 50 for any of the five
searches. Asked directly, the prototype's `pathsToRoot` returns nothing for
them as well, so this gap is in both.

Whether a path should run through arguments, and whether an interface only
reached through its implementers should get one, are questions for the RFC.
These runs only show what the two implementations do today.

## Run it

From `cases/case5`, with a checkout of the `semantic-introspection` branch at
4bd6446 next to this one:

```sh
node --experimental-strip-types prepare.mjs ../..
sh run.sh js <that checkout> 4bd6446
sh run.sh hc
node compare.mjs > results.txt
```

Then from the repo root:

```sh
node --experimental-strip-types cases/check.mjs . cases/case5
```
