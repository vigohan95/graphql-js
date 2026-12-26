# Case 6: an interface field only its implementers bring in

Same schema as case 5, GitHub's public one with eight `@deprecated` removed.
`ProfileOwner` is an interface that `User` and `Organization` implement. No
field returns `ProfileOwner` itself.

`search.graphql` asks for one hit:

```graphql
{
  __search(query: "profile owner email", first: 1) {
    coordinate
    pathsToRoot
  }
}
```

Both runtimes answer with the same hit and no path:

```json
{ "coordinate": "ProfileOwner.email", "pathsToRoot": [] }
```

|             | graphql-js (7111974) | Hot Chocolate 16.8.3 |
| ----------- | -------------------- | -------------------- |
| top hit     | `ProfileOwner.email` | `ProfileOwner.email` |
| paths to it | 0                    | 0                    |

The field can be queried. `Query.viewer` returns `User`, and a fragment on the
interface is valid there, so `query.graphql` validates against the schema with graphql-js:

```graphql
{
  viewer {
    ... on ProfileOwner {
      email
    }
  }
}
```

An agent that searched for this field gets a coordinate and nothing that says
how to select it.

`cases.json` lists `ProfileOwner.email` under `noPath` for both runtimes, so
`check.mjs` passes today (`check.txt`) and fails when either runtime returns
another hit or a path for this one. `queries.mjs` validates `query.graphql`
and would build a query from each returned path. Today there is none to build
(`queries.txt`).

## Done when

This is the open item on the `semantic-introspection` branch. The fix counts
when, with the prototype's answer regenerated:

1. `pathsToRoot` for `ProfileOwner.email` has at least one path that starts
   at a query field, reaches a field returning an object that implements
   `ProfileOwner`, and ends at `ProfileOwner.email`, for example
   `["Query.viewer", "ProfileOwner.email"]`. `queries.mjs` counts those, and
   the count has to be above 0. A lone path through `Query.node` or through a
   mutation payload walks and validates, but it is not this fix.
2. The `graphql-js` entry is removed from `noPath` in `cases.json`,
   `ProfileOwner.email` is added under `mustReach`, and `check.mjs` still
   passes. It walks every path from a root type.
3. `queries.mjs` prints `0 validation errors` for the query it builds from
   each of those paths.
4. Cases 1 to 5 still pass. If a prototype answer there changes, the README
   says which paths changed and why.

A path ending at `User.email` does not count. That is a different coordinate,
and the checker rejects it. `mutate.mjs` has that one and two more for this
case.

Hot Chocolate's entry stays until a release answers differently. Whether a
server must return such a path is a question for the RFC.

## Run it

From `cases/case6`, with a checkout of the `semantic-introspection` branch at
7111974 next to this one:

```sh
node --experimental-strip-types ../case5/prepare.mjs ../..
sh run.sh js <that checkout> 7111974
sh run.sh hc
node --experimental-strip-types queries.mjs ../.. > queries.txt
```

Then from the repo root:

```sh
node --experimental-strip-types cases/check.mjs . cases/case6
```
