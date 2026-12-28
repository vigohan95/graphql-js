# Case 7: paths to input fields

Three small schemas where the searched definition is an input field, run on
four implementations of the semantic introspection RFC:

- Hot Chocolate 16.8.3 (`EnableSemanticIntrospection`)
- `@graphql-hive/semantic-introspection` from graphql-hive/gateway#2387 at d395e94,
  which its README describes as a TypeScript port of Hot Chocolate's
- draconitic-labs/graphql-js, branch `semantic-introspection` at e069713
- this fork, branch `semantic-introspection` at 7111974

| Schema            | What it tests                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `nested.graphql`  | an input field two levels down: `createIssue(input:)` > `meta` > `labelIds`                            |
| `renamed.graphql` | the argument isn't called `input`: `updateIssue(id: ID!, changes: IssuePatch!): Issue`                 |
| `shared.graphql`  | two arguments of one type: `moveIssue(from: IssueRef!, to: IssueRef!)`, and a field one level below it |

`control.search.graphql` searches `nested.graphql` for an output field,
`Issue.id`, so a run where every input field comes back empty can be told
apart from a runner that returns no paths at all.

`node table.mjs` prints what each implementation returned for each target,
read from `results/`:

| target                  | draconitic-e069713                                                               | graphql-js-7111974                 | hive-d395e94                       | hotchocolate-16.8.3                |
| ----------------------- | -------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------- | ---------------------------------- |
| IssueMetaInput.labelIds | `createIssue > createIssue(input:) > meta > labelIds`                            | `createIssue > meta > labelIds`    | `[]`                               | `[]`                               |
| IssuePatch.title        | `updateIssue > updateIssue(changes:) > title`                                    | `updateIssue > title`              | `[]`                               | `[]`                               |
| IssueRef.number         | `moveIssue > moveIssue(from:) > number`<br>`moveIssue > moveIssue(to:) > number` | `moveIssue > number`               | `[]`                               | `[]`                               |
| RepoRef.owner           | `moveIssue > moveIssue(from:) > repo > owner`                                    | `moveIssue > repo > owner`         | `[]`                               | `[]`                               |
| Issue.id                | `issue > id`<br>`createIssue > id`                                               | `issue > id`<br>`createIssue > id` | `issue > id`<br>`createIssue > id` | `issue > id`<br>`createIssue > id` |

Type names are dropped from each step to keep the table narrow; the JSON has
the full coordinates.

With their default BM25 providers, Hot Chocolate and the Hive PR find all
four input fields and return `pathsToRoot: []` for each. Both build the reverse
edges from output field return types only, not from arguments.

This fork returns one path per input field made of field coordinates. For
`IssueRef.number` that path could go through `from` or `to`; nothing in it says
which.

The draconitic fork includes argument coordinates. It returns both routes to
`IssueRef.number` and one route to `RepoRef.owner`, via `from`. Its traversal
continues from the first path found for each type, so swapping the order of
`from` and `to` in the SDL makes it return `to` instead.

The RFC describes paths as "a sequence of schema coordinates" in the SDL and
as "a list of field coordinates" under "Paths to Root", and says
implementations are not required to return all paths. None of its examples end
at an input field. So for an input field, may a path include an argument
coordinate, and is an empty list valid when the field is reachable? That is
graphql/ai-wg#207.

## Run it

From `cases/case7`, with each checkout at the commit above:

```sh
sh run.sh ours /path/to/vigohan95-graphql-js       # Node 24
sh run.sh draco /path/to/draconitic-graphql-js     # Node 24
sh run.sh hive /path/to/hive-gateway               # see below
sh run.sh hc                                       # .NET SDK 10
node table.mjs
```

For Hive, install `graphql@16.13.2` and `tsx@4` in a directory that is a
parent of both this checkout and the Hive checkout, so the runner and the
package load the same `graphql`. `run.sh` checks each checkout is at the
commit its results are named after.

The results committed here were regenerated with `run.sh` and came back byte
for byte the same, Hot Chocolate on WSL Ubuntu 24.04.
