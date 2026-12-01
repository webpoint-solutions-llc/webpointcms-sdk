import type { AnyData, ContentItem } from "./types.js";

/**
 * The preview token the CMS adds to your preview URL (`?token=…`). Accepts a
 * URL, a URL string, URLSearchParams, or a Next.js-style searchParams object.
 */
export function getPreviewToken(
	source: URL | string | URLSearchParams | Record<string, string | string[] | undefined>,
): string | null {
	let value: string | string[] | null | undefined;
	if (source instanceof URLSearchParams) value = source.get("token");
	else if (source instanceof URL) value = source.searchParams.get("token");
	else if (typeof source === "string") value = new URL(source, "http://local").searchParams.get("token");
	else value = source.token;
	const token = Array.isArray(value) ? value[0] : value;
	return token?.trim() || null;
}

type WithIncluded = Pick<ContentItem<any>, "included">;

/**
 * The included item for a relation field asked for with `include`.
 *
 * ```ts
 * const { payload } = await cms.getBySlug("article", slug, { include: ["author", "tags"] });
 * const author = getIncluded(payload, "author");   // one item or null
 * const tags = getIncludedList(payload, "tags");    // always an array
 * ```
 */
export function getIncluded<T = AnyData>(item: WithIncluded, field: string): ContentItem<T> | null {
	const value = item.included?.[field];
	if (!value) return null;
	return (Array.isArray(value) ? (value[0] ?? null) : value) as ContentItem<T> | null;
}

export function getIncludedList<T = AnyData>(item: WithIncluded, field: string): ContentItem<T>[] {
	const value = item.included?.[field];
	if (!value) return [];
	return (Array.isArray(value) ? value : [value]) as ContentItem<T>[];
}

/**
 * Finds a linked entry by ID among an item's `included`. Use it for links
 * inside slices: include the slice-zone field, then look each linked ID up
 * while rendering the section.
 */
export function findIncluded<T = AnyData>(
	item: WithIncluded,
	id: string | null | undefined,
	field?: string,
): ContentItem<T> | null {
	if (!id) return null;
	const fields = field ? [field] : Object.keys(item.included ?? {});
	for (const name of fields) {
		const found = getIncludedList<T>(item, name).find((linked) => linked.id === id);
		if (found) return found;
	}
	return null;
}

/** True when an Image or File field holds a URL. Signed URLs expire (default 1h): don't store them. */
export function isFilledMedia(value: unknown): value is { url: string; [key: string]: unknown } {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { url?: unknown }).url === "string" &&
		!!(value as { url: string }).url
	);
}
