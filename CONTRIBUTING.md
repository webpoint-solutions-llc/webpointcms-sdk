# Contributing

## Setup

Node 24 (see `.nvmrc`), then:

```bash
npm install
```

| Command              | Does                                          |
| -------------------- | --------------------------------------------- |
| `npm run dev`        | Rebuilds `dist/` on every change              |
| `npm run unit`       | Unit tests with coverage                      |
| `npm run unit:watch` | Unit tests in watch mode                      |
| `npm run types`      | Type check                                    |
| `npm run check`      | Lint and format check (Biome)                 |
| `npm run format`     | Format the code                               |
| `npm test`           | Everything CI runs: check, types, unit, build |

## Layout

```
src/              the package, one module per feature (see the README's Development section)
test/             one test file per module: client, preview, links, webhooks
examples/nextjs/  a working site; keep it building when the API changes
```

Tests use a mocked `fetch` and the API's real response shapes, taken from wp-cms
(`internal/cms/dto/*.go`, routes in `internal/routes/v1/cms.go`). When wp-cms
changes a delivery endpoint, update `src/types.ts` and the tests from there first.

## Rules

- **Keep the API's format.** Return responses exactly as WebpointCMS sends them,
  and use the API's names in request bodies and parameters.
- **No dependencies.** Use only `fetch`, `Request`, `Response` and Web Crypto, so the
  package runs in Node, edge runtimes, Deno and Bun.
- **No design.** Nothing here decides how a site looks.
- **Generic.** Examples and docs use neutral content (pages, articles), not a client's.

## Commits and pull requests

Commit messages are a single [conventional commit](https://www.conventionalcommits.org/)
subject line, e.g. `fix(preview): keep the return path on exit`. Add a line to
`CHANGELOG.md` under **Unreleased** for anything a user of the package would notice.

## Releasing

1. Move the **Unreleased** notes in `CHANGELOG.md` under the new version.
2. `npm version <patch|minor|major>`, which updates `package.json` and tags the commit.
3. `git push --follow-tags`.
4. `npm publish` (runs `npm test` first). Publishing needs a member of the
   `@webpointcms` npm organisation.
