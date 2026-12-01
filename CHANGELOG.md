# Changelog

All notable changes to `@webpointcms/client`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package uses
[semantic versioning](https://semver.org/).

## Unreleased

### Added

- CommonJS build next to ESM, with types and source maps for both.
- CI: lint and format, types, unit tests on Node 22 and 24, and the build.
- `examples/nextjs`: the site the package was tested with in a browser.

### Changed

- Requires Node 22 or later. Node 20 reached end of life in April 2026, and the
  build tools no longer run on it.

## 0.2.0 - 2026-12-01

### Added

- Site-wide draft preview: `handlePreviewEntry`, `handlePreviewExit`,
  `getPreviewSession`, `openPreviewCookie`, `client.withPreviewSession()`,
  `client.exchangePreviewToken()` and `error.isPreviewExpired`.
- Links: `parseLink`, `linkHref`, `createLinkResolver` and `isExternalHref` for
  `page:<id>`, `#anchor`, path and URL links.
- Webhooks: `verifyWebhookSignature` and `handleWebhook` for the CMS's
  `X-Webhook-Signature-256`.

### Changed

- Responses are returned exactly as the API sends them (snake_case, no reshaping).
- `getPreview` sends the API key when the client has one, so a site only gets its
  own project's drafts.
- `write.create` and `write.update` take the schema's full data: `update` replaces
  `data` rather than merging it.

## 0.1.0 - 2026-11-30

### Added

- `createClient`: typed content reads, GraphQL, preview reads, site users, lists,
  forms, push devices, image transforms and writes, with retries, timeouts and
  `WebpointError`.
