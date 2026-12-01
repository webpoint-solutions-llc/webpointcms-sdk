# Notes for AI agents

`@webpointcms/client` connects websites to WebpointCMS: site-wide draft preview,
`page:<id>` links, publish webhooks and typed content fetching. The CMS itself
lives in the separate `wp-cms` repository.

- Run `npm test` before finishing; it is what CI runs (Biome, types, vitest, tsdown).
- Return API responses unchanged. Don't add camelCase or other reshaping.
- No runtime dependencies, and no Node-only APIs in `src/` (it must run on edge runtimes).
- One test file per `src/` module, using a mocked `fetch`.
- Response shapes come from wp-cms `internal/cms/dto/*.go`. Check them there; don't guess.
- Commit messages: one conventional-commit subject line, no body.
- Keep `examples/nextjs` building when the public API changes.
