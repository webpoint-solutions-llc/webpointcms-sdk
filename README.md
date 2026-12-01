# @webpointcms/client

The toolkit for connecting a website to WebpointCMS. It handles the parts
every site needs and none should write twice:

- **Preview:** the editor's **"Preview site"** shows drafts on every page of your site.
- **Links:** section buttons and links (`page:<id>`, `#anchor`, …) become real URLs.
- **Refresh on publish:** verified webhooks so published changes show up right away.
- **Types:** your schemas' TypeScript types, straight from the CMS.
- **Fetching:** typed calls, retries, timeouts and one error type.

It holds **no design**. Your site's components and CSS decide how everything
looks. To draw sections and rich text, use `@webpointcms/react`, `vue` or
`angular` alongside it.

Responses are the API's JSON exactly as sent, so the API docs apply as written.
No dependencies; standard `fetch`, `Request`, `Response` and Web Crypto, so it
runs in Node 22+, edge runtimes, Deno and Bun.

## Install

It isn't on npm yet. Install it from this repository; it builds itself on install:

```bash
npm install github:webpoint-solutions-llc/webpointcms-sdk
```

Once it's published to npm: `npm install @webpointcms/client`.

### Requirements

- **WebpointCMS** with site-wide preview: `dev` from PR #31 (`1178cf8`) onwards. The CMS server
  needs `PREVIEW_SESSIONS_ENABLED=true` for "Preview site".
- **Node 22+**, or any runtime with `fetch` and Web Crypto (edge runtimes, Deno, Bun).
- A **Read only** API key for the project and environment the site shows.

## Setup

```ts
// lib/cms.ts
import { createClient } from "@webpointcms/client";
import type { Schemas } from "./cms-types";

export const cms = createClient<Schemas>({
	endpoint: process.env.CMS_URL!, // https://cms.example.com
	apiKey: process.env.CMS_READ_KEY!, // a Read only key: it picks the project and environment
	// Next.js 15+ doesn't cache fetch by default: cache published reads and tag them,
	// so the publish webhook (section 3) can refresh them. Preview reads skip this cache.
	fetchOptions: { cache: "force-cache", next: { tags: ["webpointcms"] } },
});

export const previewSecret = process.env.WPCMS_PREVIEW_SECRET!; // 32+ random characters
```

Fetch content **on your server** (server components, server routes, your
backend), not in browser JavaScript. That keeps the key off the page, and the
CMS doesn't accept browser requests from other websites.

## 1. Preview: "Preview site" across your whole site

In the CMS, set **Project Settings → Site preview URL** to your site's address
(for example `https://preview.example.com`). "Preview site" then opens
`<that address>/api/preview?token=…`, and the editor browses every page with
drafts for up to two hours.

The CMS server must have `PREVIEW_SESSIONS_ENABLED=true`. It's off by default,
and while it's off there is no "Preview site" button and the entry route
answers "not turned on".

Your site needs two routes and one line per page:

```ts
// app/api/preview/route.ts
import { handlePreviewEntry } from "@webpointcms/client";
import { cms, previewSecret } from "@/lib/cms";

export const GET = (request: Request) => handlePreviewEntry(request, { client: cms, secret: previewSecret });
```

```ts
// app/api/exit-preview/route.ts
import { handlePreviewExit } from "@webpointcms/client";

export const GET = (request: Request) => handlePreviewExit(request); // ?return=/some/page
```

```tsx
// any page: drafts while previewing, published content otherwise
import { cookies } from "next/headers";
import { openPreviewCookie, PREVIEW_COOKIE } from "@webpointcms/client";

const state = await openPreviewCookie((await cookies()).get(PREVIEW_COOKIE)?.value, previewSecret);
const client = cms.withPreviewSession(state && !state.expired ? state.session : null);

const { payload } = await client.getBySlug("page", slug);
```

Where you have the `Request` (Astro, Remix, SvelteKit, route handlers), it's
one call: `cms.withPreviewSession(await getPreviewSession(request, { secret }))`.

**What the package takes care of:**

- It exchanges the single-use token with your read key, so only your project's drafts can open on your site.
- It keeps the session in an **httpOnly, signed** cookie that page scripts can't read and nobody can forge.
- It redirects only to the page the CMS names, never to an address taken from the URL.
- Draft reads are **never cached**: `no-store`, and Next.js cache options are dropped.
- It gives clear messages for used, expired or wrong-project links.

**Your part:**

- Show a "Previewing drafts · Exit" bar while `client.isPreview` is true, linking to `/api/exit-preview`. Hide it when the page is inside the builder's live pane (`window.top !== window`), which has its own frame.
- When a read throws `error.isPreviewExpired`, the two hours are over: send the editor to the exit route.
- Optionally pass `allowedHosts: ["preview.example.com"]` to both routes, so preview only works on that host.

In Next.js, `@webpointcms/react` (`SliceZone`, `RichText`, `useLivePreview`) uses React hooks, so
render sections in a `"use client"` component. Fetch, preview and links stay on the server; pass
the page and a plain `{ id: path }` map (for `linkHref`) down as props.

**Live preview in the builder** (updates as the editor types) is the
render packages' `useLivePreview`. The draft for it comes from
`cms.getPreview(getPreviewToken(url))`.

## 2. Links

Section buttons and links store one of these:

| Stored value                                        | Becomes                          |
| --------------------------------------------------- | -------------------------------- |
| `page:<id>` / `page:<id>#faq`                       | that page's path / path + `#faq` |
| `#faq`                                              | `#faq`                           |
| `/some/path`                                        | `/some/path`                     |
| `https://…`, `mailto:…`, `tel:…`                    | unchanged                        |
| anything else (`javascript:`, `//other.site`, junk) | `null`: render no link           |

```tsx
import { createLinkResolver, isExternalHref } from "@webpointcms/client";

const links = await createLinkResolver(client); // loads your pages once

function Button({ data }) {
	const href = links.href(data.to); // or links.href(data), any { to }
	if (!href) return <span>{data.label}</span>; // unpublished page or bad link
	return (
		<a href={href} {...(isExternalHref(href) && { target: "_blank", rel: "noopener" })}>
			{data.label}
		</a>
	);
}
```

Pages follow the CMS's own rule (`home` is `/`, anything else is `/<slug>`).
Pass `path: (page) => …` if your site differs, and `schema` if your pages
aren't called `page`. With a preview client, unpublished pages resolve too.
Without the resolver, `linkHref(value, { pagePath })` and `parseLink(value)`
do the same with your own lookup.

## 3. Refresh on publish (webhooks)

In the CMS, add a webhook (**Developer → Webhooks**) to
`https://your-site/api/revalidate` with document and schema events, and copy
its secret into your site.

```ts
// app/api/revalidate/route.ts
import { revalidateTag } from "next/cache";
import { handleWebhook } from "@webpointcms/client";

export const POST = (request: Request) =>
	handleWebhook(request, {
		secret: process.env.WPCMS_WEBHOOK_SECRET!,
		onEvent: () => revalidateTag("webpointcms", "max"), // every read tagged in lib/cms.ts
	});
```

It checks the `X-Webhook-Signature-256` signature and its age (5 minutes), and
answers 401 to anything else. Outside Next.js, clear your own cache in
`onEvent`, or call `verifyWebhookSignature(rawBody, header, secret)` yourself.
The payload is `{ event, event_id, workspace_id, timestamp, data: { document_id } }`.

## 4. Types

The CMS generates TypeScript for your schemas. In the **Schema editor**, use the
download button (or call `GET /api/v1/projects/{id}/sdk` signed in as staff).
Save the file in your site, then list your schemas once:

```ts
// lib/cms-types.ts
import type { LandingPage, Article } from "./webpointcms.generated";
export type Schemas = { landing_page: LandingPage; article: Article };
```

Now `payload.data` is typed for each schema. Section types come out as
`{ type, data, variation? }` unions, the shape `<SliceZone>` expects, so each
section component gets its own fields typed. Download again when schemas change.

## 5. Fetching

| Call                                     | Endpoint                        | Returns                           |
| ---------------------------------------- | ------------------------------- | --------------------------------- |
| `getByType(schema, params)`              | `GET /content/{schema}`         | `{ payload, pagination, schema }` |
| `getBySlug(schema, slug, params)`        | `GET /content/{schema}/{slug}`  | `{ payload, schema }`             |
| `getByID(schema, id, params)`            | `GET /content/{schema}/id/{id}` | `{ payload, schema }`             |
| `getAllByType` / `getFirst` / `getByIDs` | the list, paged for you         | `payload` items                   |
| `graphql(query, variables)`              | `POST /content/graphql`         | `data`                            |

```ts
import { filter, getIncluded } from "@webpointcms/client";

const res = await cms.getByType("article", {
	locale: "en",
	limit: 20,
	sort: "-published_at",
	include: ["author"],
	filter: [filter.has("tags", "news")],
});
getIncluded(res.payload[0], "author");
```

Also covered, each mapping to one documented endpoint:

- **site users:** `cms.auth.*`, `withUserToken`
- **per-user lists:** `cms.list(key)`
- **public forms:** `cms.forms`
- **push devices:** `cms.push`
- **image resizing:** `cms.media.transform`
- **writes with server-only keys:** `cms.write`. Note that `update` replaces all of `data` rather than merging, so send every field: `{ data: { ...doc.draft_data, title } }`

### Options and errors

`createClient` options:

| Option                             | What it does                                                        |
| ---------------------------------- | ------------------------------------------------------------------- |
| `endpoint`, `apiKey`               | Which CMS, and which project and environment                        |
| `userToken`                        | A signed-in site user's token                                       |
| `timeout`                          | Default 10 s                                                        |
| `retries`                          | Retries for GETs on network errors, 429 and 5xx (default 2)         |
| `etagCache`                        | Remembers responses, so unchanged content comes back as a cheap 304 |
| `fetch`, `headers`, `fetchOptions` | Your own `fetch`, extra headers and default `fetch` options         |

Failures throw `WebpointError`:

- `status` (0 when there was no answer), `message`, `body` (the API's JSON), `code`
- checks: `isNotFound`, `isUnauthorized`, `isPreviewExpired`, `isRateLimited`, `isRetryable`, …

## Examples

[`examples/nextjs`](examples/nextjs) is a complete Next.js site: page-builder sections with
their own design, `page:<id>` links, a blog with relations, "Preview site", the builder's
live pane and the publish webhook. It's the site this package was tested with in a browser.

## Development

```bash
npm install
npm test           # what CI runs: Biome, type check, unit tests with coverage, build
npm run dev        # rebuild on change
```

```
src/
  client.ts     createClient: content, preview reads, site users, lists, forms, push, media, writes
  http.ts       requests: auth headers, preview session, retries, timeouts, ETags
  preview.ts    site-wide preview: entry and exit routes, signed cookie
  links.ts      page:<id>, #anchor, path and URL links → hrefs
  webhooks.ts   webhook signature check and route
  crypto.ts     HMAC-SHA256 on Web Crypto
  errors.ts     WebpointError, WebpointGraphQLError
  filter.ts     filter clause builders
  helpers.ts    included relations, preview token, media
  types.ts      API request and response types
test/           one file per module (mocked fetch, the API's real shapes)
examples/       working sites
```

The package ships ESM and CommonJS builds with types and source maps. See
[CONTRIBUTING.md](CONTRIBUTING.md) for conventions and releasing, and
[CHANGELOG.md](CHANGELOG.md) for changes.

### How it was tested

Besides the unit tests, version 0.2.0 was run against a local WebpointCMS (`dev` at `1178cf8`):

- **API:** 69 checks covering every call above, against the real server.
- **Browser:** 28 checks in Chromium, with the real editor and a Next.js 16 site built on this
  package. They cover "Preview site", browsing drafts, exit, the builder's live pane (typing
  updates the site), and links between pages.
- **Caching:** published reads stay cached and preview always bypasses the cache; a signed
  webhook refreshes the cache. Webhook signatures were checked against payloads signed by
  WebpointCMS's own Go code.

## Known limits

- The render packages (`@webpointcms/react`, `vue`, `angular`) still live in the wp-cms
  repository.
- WebpointCMS doesn't send webhooks to `localhost` or private networks, so test the refresh
  route on a deployed site, or sign a test delivery yourself.
- Site-wide preview isn't available on the CMS's built-in website renderer yet.
