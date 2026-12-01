import type { WebpointClient } from "./client.js";
import type { ContentItem, GetAllParams } from "./types.js";

/*
 * Link fields in sections (a button's or link's `to`) hold one of:
 *
 *   page:<entry id>        another page of the site      → its path
 *   page:<entry id>#faq    a section on another page     → its path + "#faq"
 *   #faq                   a section on this page
 *   /some/path             a path on this site
 *   https://…  mailto:…  tel:…
 *
 * Anything else is not a link: it renders as no link, never as a broken or
 * unsafe one (no javascript: or //other-host).
 */

export type LinkTarget =
	| { kind: "page"; id: string; anchor?: string }
	| { kind: "anchor"; anchor: string }
	| { kind: "url"; url: string }
	| { kind: "path"; path: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ANCHOR = /^[a-z][a-z0-9-]{0,47}$/;
const URL_TARGET = /^(https?:\/\/|mailto:|tel:)[!-~]+$/;
const PATH = /^\/(?!\/)[^\s\\]*$/u;

/** A link value as typed in the CMS: the string, or an object with `to` (a button's or link's data). */
export type LinkValue = string | { to?: unknown } | null | undefined;

const raw = (value: LinkValue): string | null => {
	const s = typeof value === "string" ? value : value && typeof value === "object" ? value.to : null;
	return typeof s === "string" ? s.trim() : null;
};

/** What a link value points at, or null when it isn't a usable link. */
export function parseLink(value: LinkValue): LinkTarget | null {
	const s = raw(value);
	if (!s) return null;
	if (s.startsWith("page:")) {
		const [id = "", anchor] = s.slice(5).split("#");
		if (!UUID.test(id.toLowerCase())) return null;
		return { kind: "page", id: id.toLowerCase(), ...(anchor && ANCHOR.test(anchor) ? { anchor } : {}) };
	}
	if (s.startsWith("#")) return ANCHOR.test(s.slice(1)) ? { kind: "anchor", anchor: s.slice(1) } : null;
	if (URL_TARGET.test(s)) return { kind: "url", url: s };
	if (PATH.test(s)) return { kind: "path", path: s };
	return null;
}

/**
 * The `href` for a link value, or null. `pagePath` turns a page's entry ID
 * into its path on your site; a page it doesn't know (unpublished, deleted)
 * gives null, so you render plain text instead of a broken link.
 */
export function linkHref(
	value: LinkValue,
	options: { pagePath?: (id: string) => string | undefined } = {},
): string | null {
	const target = parseLink(value);
	if (!target) return null;
	switch (target.kind) {
		case "page": {
			const path = options.pagePath?.(target.id);
			return path ? (target.anchor ? `${path}#${target.anchor}` : path) : null;
		}
		case "anchor":
			return `#${target.anchor}`;
		case "url":
			return target.url;
		case "path":
			return target.path;
	}
}

/** True for links that leave the site (http(s), email, phone), e.g. to add `target="_blank"`. */
export function isExternalHref(href: string | null | undefined): boolean {
	return !!href && /^(https?:|mailto:|tel:)/i.test(href);
}

/**
 * The default page → path rule, the one the CMS's built-in site uses: the
 * page with slug `home` (or `index`) is `/`, any other is `/<slug>`.
 */
export function defaultPagePath(item: Pick<ContentItem<any>, "slug" | "data">): string {
	const slug = item.slug || (typeof item.data?.slug === "string" ? item.data.slug : "");
	return !slug || slug === "home" || slug === "index" ? "/" : `/${slug}`;
}

export interface LinkResolverOptions extends Omit<GetAllParams, "max"> {
	/** The schema of your pages. Default `page`. */
	schema?: string;
	/** Your page → path rule. Default `defaultPagePath`. */
	path?: (item: ContentItem<any>) => string;
}

export interface LinkResolver {
	/** The `href` for a link value, or null when it isn't one or its page isn't published. */
	href(value: LinkValue): string | null;
	/** A page's path by entry ID. */
	pathOf(id: string): string | undefined;
}

/**
 * Loads every published page once and returns a resolver for link fields.
 * Create one per request (or cache it and refresh on the publish webhook).
 *
 * ```ts
 * const links = await createLinkResolver(cms);
 * <a href={links.href(button.to) ?? undefined}>{button.label}</a>
 * ```
 *
 * With a preview client, unpublished pages resolve too.
 */
export async function createLinkResolver(
	client: Pick<WebpointClient, "getAllByType">,
	options: LinkResolverOptions = {},
): Promise<LinkResolver> {
	const { schema = "page", path = defaultPagePath, ...params } = options;
	const pages = await client.getAllByType(schema, params);
	const paths = new Map(pages.map((page) => [page.id.toLowerCase(), path(page)]));
	// Every language version of a page shares an entry_id; a link may point at any of them.
	for (const page of pages)
		if (page.entry_id && !paths.has(page.entry_id.toLowerCase())) paths.set(page.entry_id.toLowerCase(), path(page));
	const pathOf = (id: string) => paths.get(id.toLowerCase());
	return { pathOf, href: (value) => linkHref(value, { pagePath: pathOf }) };
}
