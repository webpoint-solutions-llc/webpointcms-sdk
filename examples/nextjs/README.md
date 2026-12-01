# Next.js example

A small website on WebpointCMS. It's the site `@webpointcms/client` was tested
with, against the real editor in a browser.

| File                                      | What it shows                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `lib/cms.ts`                              | The client, cached and tagged reads, the per-request preview client, page paths for links              |
| `app/[[...slug]]/page.tsx`                | Pages built from page-builder sections                                                                 |
| `components/PageView.tsx`                 | The site's own section components: all of the design is here. Also `page:<id>` links and live preview. |
| `app/blog/…`                              | A list and a detail page with an included relation (`author`)                                          |
| `app/api/preview`, `app/api/exit-preview` | "Preview site": drafts on every page                                                                   |
| `app/preview/page.tsx`                    | The builder's live pane: updates as the editor types                                                   |
| `app/api/revalidate`                      | The publish webhook: refreshes cached pages                                                            |
| `components/PreviewBar.tsx`               | The "Previewing drafts · Exit" bar, hidden inside the builder's frame                                  |

## In the CMS

1. **Pages → Set up pages** installs the section catalog and the `page` type. Create a page
   with the address `home`, and others that link to each other with the buttons' page picker.
2. **Developer → API keys:** a **Read only** key for this project and environment.
3. **Project Settings → Site preview URL:** `http://localhost:3200/preview` while developing.
4. For "Preview site", the CMS server needs `PREVIEW_SESSIONS_ENABLED=true`.
5. On a deployed site: **Developer → Webhooks** pointing at `https://<site>/api/revalidate`,
   with document and schema events. The CMS won't send webhooks to `localhost`.

The blog pages expect the **Blog** starter template's `blog_post` and `author` types.

## Run it

The section renderer (`@webpointcms/react`) isn't on npm yet: this example uses it from a
`wp-cms` checkout next to this repository (`../wp-cms`). Build it once:

```bash
(cd ../../../wp-cms/packages && npm ci && npm run build -w core -w react)
```

Then, in this folder:

```bash
cp .env.example .env.local   # fill in the values
npm install
npm run dev                  # http://localhost:3200
```
