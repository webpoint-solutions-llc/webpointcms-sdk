import { describe, expect, it, vi } from "vitest";
import {
	createClient,
	filter,
	findIncluded,
	getIncluded,
	getIncludedList,
	getPreviewToken,
	WebpointError,
	WebpointGraphQLError,
} from "../src/index.js";

type Call = { url: URL; init: RequestInit; headers: Headers; body: unknown };

function mockFetch(...responses: (Response | (() => Response) | Error)[]) {
	const calls: Call[] = [];
	const fn = vi.fn(async (input: URL | string, init: RequestInit = {}) => {
		const headers = new Headers(init.headers);
		const body =
			typeof init.body === "string" ? JSON.parse(init.body) : init.body instanceof FormData ? init.body : undefined;
		calls.push({ url: new URL(String(input)), init, headers, body });
		const next = responses.length > 1 ? responses.shift()! : responses[0]!;
		if (next instanceof Error) throw next;
		return typeof next === "function" ? next() : next.clone();
	});
	return { fetch: fn as unknown as typeof fetch, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(body === undefined ? null : JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});

const rawItem = (over: Record<string, unknown> = {}) => ({
	id: "doc-1",
	slug: "home",
	locale: "en",
	entry_id: "entry-1",
	data: { title: "Home", sections: [{ type: "hero", data: { heading: "Hi" } }] },
	created_at: "2026-01-01T00:00:00Z",
	updated_at: "2026-01-02T00:00:00Z",
	published_at: "2026-01-03T00:00:00Z",
	...over,
});

const listBody = (items: unknown[], pagination: Record<string, unknown> = {}) => ({
	payload: items,
	pagination: {
		page: 1,
		limit: 20,
		total: items.length,
		total_pages: 1,
		has_next: false,
		has_previous: false,
		...pagination,
	},
	schema: { id: "s-1", api_id: "page", name: "Page" },
});

const client = (f: typeof fetch, extra: Record<string, unknown> = {}) =>
	createClient({ endpoint: "https://cms.test", apiKey: "flx_key", fetch: f, retries: 0, ...extra });

describe("endpoint", () => {
	it("accepts the origin with or without /api/v1 and a trailing slash", () => {
		const { fetch } = mockFetch(json({}));
		expect(client(fetch).endpoint).toBe("https://cms.test/api/v1/");
		expect(createClient({ endpoint: "https://cms.test/api/v1/", fetch }).endpoint).toBe("https://cms.test/api/v1/");
		expect(createClient({ endpoint: "https://x.test/cms", fetch }).endpoint).toBe("https://x.test/cms/api/v1/");
	});
});

describe("content", () => {
	it("builds the list query and returns the API body unchanged", async () => {
		const body = listBody([rawItem({ included: { author: { id: "a1", slug: "ada", data: { name: "Ada" } } } })], {
			has_next: true,
			total: 40,
			total_pages: 2,
		});
		const { fetch, calls } = mockFetch(json(body));
		const res = await client(fetch).getByType("page", {
			page: 1,
			limit: 20,
			locale: "en",
			fields: ["title", "sections"],
			include: ["author"],
			sort: ["-published_at", "title"],
			filter: [filter.has("tags", "news"), filter.gte("published_at", new Date("2026-01-01T00:00:00Z"))],
		});

		const { url, headers } = calls[0]!;
		expect(url.pathname).toBe("/api/v1/content/page");
		expect(url.searchParams.get("fields")).toBe("title,sections");
		expect(url.searchParams.get("include")).toBe("author");
		expect(url.searchParams.get("sort")).toBe("-published_at,title");
		expect(url.searchParams.getAll("filter")).toEqual(["tags:has:news", "published_at:gte:2026-01-01T00:00:00.000Z"]);
		expect(headers.get("X-API-Key")).toBe("flx_key");
		expect(headers.has("X-User-Token")).toBe(false);

		expect(res).toEqual(body);
		expect(res.payload[0]!.entry_id).toBe("entry-1");
		expect(res.pagination.has_next).toBe(true);
		expect(getIncluded(res.payload[0]!, "author")?.data).toEqual({ name: "Ada" });
	});

	it("gets by slug with locale and by ID without it, returning payload + schema", async () => {
		const body = { payload: rawItem(), schema: { api_id: "page", name: "Page" }, resolved_locale: "ne" };
		const { fetch, calls } = mockFetch(json(body));
		const cms = client(fetch);
		expect(await cms.getBySlug("page", "बजेट २०८२", { locale: "ne" })).toEqual(body);
		await cms.getByID("page", "doc-1", { include: ["author"] });
		expect(calls[0]!.url.pathname).toBe(`/api/v1/content/page/${encodeURIComponent("बजेट २०८२")}`);
		expect(calls[0]!.url.searchParams.get("locale")).toBe("ne");
		expect(calls[1]!.url.pathname).toBe("/api/v1/content/page/id/doc-1");
		expect(calls[1]!.url.searchParams.has("locale")).toBe(false);
		expect(calls[1]!.url.searchParams.get("include")).toBe("author");
	});

	it("pages through everything with getAllByType and honours max", async () => {
		const { fetch, calls } = mockFetch(
			json(listBody([rawItem({ id: "1" }), rawItem({ id: "2" })], { has_next: true })),
			json(listBody([rawItem({ id: "3" })], { page: 2, has_next: false })),
		);
		const all = await client(fetch).getAllByType("page", { locale: "all" });
		expect(all.map((d) => d.id)).toEqual(["1", "2", "3"]);
		expect(all[0]).toEqual(rawItem({ id: "1" }));
		expect(calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2"]);
		expect(calls[0]!.url.searchParams.get("limit")).toBe("100");

		const capped = mockFetch(json(listBody([rawItem({ id: "1" }), rawItem({ id: "2" })], { has_next: true })));
		expect(await client(capped.fetch).getAllByType("page", { max: 1 })).toHaveLength(1);
		expect(capped.calls).toHaveLength(1);
	});

	it("getFirst throws a 404 WebpointError when nothing matches", async () => {
		const { fetch } = mockFetch(json(listBody([])));
		const error = await client(fetch)
			.getFirst("page")
			.catch((e) => e);
		expect(error).toBeInstanceOf(WebpointError);
		expect(error.isNotFound).toBe(true);
	});

	it("getByIDs returns items in the asked order across languages", async () => {
		const { fetch, calls } = mockFetch(json(listBody([rawItem({ id: "b" }), rawItem({ id: "a" })])));
		const items = await client(fetch).getByIDs("page", ["a", "missing", "b"]);
		expect(items.map((d) => d.id)).toEqual(["a", "b"]);
		expect(calls[0]!.url.searchParams.getAll("filter")).toEqual(["id:in:a,missing,b"]);
		expect(calls[0]!.url.searchParams.get("locale")).toBe("all");
	});

	it("passes fetchOptions through (e.g. Next.js revalidate)", async () => {
		const { fetch, calls } = mockFetch(json(listBody([])));
		await client(fetch).getByType("page", { fetchOptions: { next: { revalidate: 60 } } });
		expect((calls[0]!.init as Record<string, unknown>).next).toEqual({ revalidate: 60 });
	});
});

describe("errors and retries", () => {
	it("turns error bodies into WebpointError, keeping the raw body", async () => {
		const { fetch } = mockFetch(json({ message: "sign in required" }, 401));
		const error = await client(fetch)
			.getByType("lesson")
			.catch((e) => e);
		expect(error).toBeInstanceOf(WebpointError);
		expect(error).toMatchObject({
			status: 401,
			message: "sign in required",
			method: "GET",
			body: { message: "sign in required" },
		});
		expect(error.isUnauthorized).toBe(true);
		expect(error.isRetryable).toBe(false);
	});

	it("retries GETs on 429 and 5xx, honouring Retry-After", async () => {
		const { fetch, calls } = mockFetch(
			json({ message: "slow down" }, 429, { "Retry-After": "0" }),
			json({ message: "oops" }, 503),
			json(listBody([rawItem()])),
		);
		const res = await client(fetch, { retries: 2 }).getByType("page");
		expect(res.payload).toHaveLength(1);
		expect(calls).toHaveLength(3);
	});

	it("gives up after the retry budget and reports retryAfter", async () => {
		const { fetch, calls } = mockFetch(json({ message: "slow down" }, 429, { "Retry-After": "0" }));
		const error = await client(fetch, { retries: 1 })
			.getByType("page")
			.catch((e) => e);
		expect(calls).toHaveLength(2);
		expect(error).toMatchObject({ status: 429, retryAfter: 0 });
	});

	it("never retries writes", async () => {
		const { fetch, calls } = mockFetch(json({ message: "boom" }, 500));
		await expect(client(fetch, { retries: 3 }).auth.login({ email: "a@b.c", password: "x" })).rejects.toThrow("boom");
		expect(calls).toHaveLength(1);
	});

	it("reports network failures as status 0", async () => {
		const { fetch } = mockFetch(new TypeError("fetch failed"));
		const error = await client(fetch)
			.getByType("page")
			.catch((e) => e);
		expect(error).toMatchObject({ status: 0, isNetworkError: true, isRetryable: true });
	});

	it("rethrows the caller's own abort untouched", async () => {
		const controller = new AbortController();
		const abort = new DOMException("Aborted", "AbortError");
		const fetch = vi.fn(async () => {
			controller.abort();
			throw abort;
		}) as unknown as typeof globalThis.fetch;
		await expect(client(fetch, { retries: 2 }).getByType("page", { signal: controller.signal })).rejects.toBe(abort);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("throws a clear error when the API key is missing", async () => {
		const { fetch } = mockFetch(json({}));
		await expect(createClient({ endpoint: "https://cms.test", fetch }).getByType("page")).rejects.toThrow(/apiKey/);
	});

	it("surfaces GraphQL errors", async () => {
		const { fetch, calls } = mockFetch(json({ data: null, errors: [{ message: "not found" }] }));
		const error = await client(fetch)
			.graphql("{ x }", { a: 1 })
			.catch((e) => e);
		expect(error).toBeInstanceOf(WebpointGraphQLError);
		expect(error.message).toBe("not found");
		expect(calls[0]!.body).toEqual({ query: "{ x }", variables: { a: 1 } });
	});
});

describe("etag cache", () => {
	it("sends If-None-Match and reuses the cached body on 304", async () => {
		const { fetch, calls } = mockFetch(
			json(listBody([rawItem()]), 200, { ETag: '"abc"' }),
			() => new Response(null, { status: 304 }),
		);
		const cms = client(fetch, { etagCache: true });
		const first = await cms.getByType("page");
		const second = await cms.getByType("page");
		expect(calls[1]!.headers.get("If-None-Match")).toBe('"abc"');
		expect(second).toEqual(first);
	});
});

describe("preview", () => {
	it("sends the API key when the client has one, and works without one", async () => {
		const { fetch, calls } = mockFetch(
			json({ payload: rawItem(), schema: { api_id: "page", name: "Page" }, preview: true }),
		);
		await client(fetch).getPreview("flxp_tok");
		await createClient({ endpoint: "https://cms.test", fetch, retries: 0 }).getPreview("flxp_tok");
		expect(calls[0]!.headers.get("X-API-Key")).toBe("flx_key");
		expect(calls[1]!.headers.has("X-API-Key")).toBe(false);
	});

	it("fetches with the token and returns the API body", async () => {
		const body = {
			payload: rawItem(),
			schema: { api_id: "page", name: "Page" },
			preview: true,
			site: {
				settings: { id: "set", data: { name: "Site" } },
				pages: [{ id: "p1", slug: "about", locale: "en", data: { title: "About", show_in_search: true } }],
			},
		};
		const { fetch, calls } = mockFetch(json(body));
		const preview = await client(fetch, { userToken: "u" }).getPreview("flxp_tok");
		expect(calls[0]!.url.pathname).toBe("/api/v1/preview/flxp_tok");
		expect(calls[0]!.headers.has("X-User-Token")).toBe(false);
		expect(preview).toEqual(body);
	});

	it("reads the token from URLs and search params", () => {
		expect(getPreviewToken("https://site.test/preview?token=abc")).toBe("abc");
		expect(getPreviewToken("/preview?token=abc")).toBe("abc");
		expect(getPreviewToken(new URLSearchParams("token=xyz"))).toBe("xyz");
		expect(getPreviewToken({ token: ["one", "two"] })).toBe("one");
		expect(getPreviewToken({})).toBeNull();
	});
});

describe("site users", () => {
	const tokens = {
		access_token: "acc",
		refresh_token: "ref",
		expires_in: 900,
		user: { id: "u1", email: "a@b.c", name: "Ada", avatar_url: null, verified_at: "2026-01-01T00:00:00Z" },
	};

	it("signup returns whichever body the API sent", async () => {
		const pending = mockFetch(json({ message: "check your email" }, 202));
		expect(await client(pending.fetch).auth.signup({ email: "a@b.c", password: "0123456789" })).toEqual({
			message: "check your email",
		});
		const direct = mockFetch(json(tokens, 201));
		const result = await client(direct.fetch).auth.signup({ email: "a@b.c", password: "0123456789" });
		expect("access_token" in result && result.user.verified_at).toBe("2026-01-01T00:00:00Z");
	});

	it("login returns the token response as sent", async () => {
		const { fetch, calls } = mockFetch(json(tokens));
		expect(await client(fetch).auth.login({ email: "a@b.c", password: "pw" })).toEqual(tokens);
		expect(calls[0]!.url.pathname).toBe("/api/v1/app-auth/login");
		expect(calls[0]!.init.method).toBe("POST");
		expect(calls[0]!.headers.has("X-User-Token")).toBe(false);
	});

	it("sends request bodies exactly as given", async () => {
		const { fetch, calls } = mockFetch(json(tokens));
		const cms = client(fetch).withUserToken("acc");
		await cms.auth.refresh({ refresh_token: "ref" });
		await cms.auth.changePassword({ current_password: "old", new_password: "new-password" });
		expect(calls[0]!.body).toEqual({ refresh_token: "ref" });
		expect(calls[1]!.body).toEqual({ current_password: "old", new_password: "new-password" });
		expect(calls[1]!.headers.get("X-User-Token")).toBe("acc");
	});

	it("me-endpoints refuse to send without a user token", async () => {
		const { fetch, calls } = mockFetch(json({}));
		await expect(client(fetch).auth.me()).rejects.toThrow(/signed-in site user/);
		expect(calls).toHaveLength(0);
	});

	it("resolves user tokens from a function, with per-call override", async () => {
		const { fetch, calls } = mockFetch(json(listBody([])));
		const cms = client(fetch, { userToken: async () => "from-store" });
		await cms.getByType("lesson");
		await cms.getByType("lesson", { userToken: null });
		expect(calls[0]!.headers.get("X-User-Token")).toBe("from-store");
		expect(calls[1]!.headers.has("X-User-Token")).toBe(false);
	});

	it("uploads an avatar as multipart", async () => {
		const { fetch, calls } = mockFetch(json(tokens.user));
		const user = await client(fetch, { userToken: "acc" }).auth.setAvatar(
			new Blob(["x"], { type: "image/png" }),
			"me.png",
		);
		expect(calls[0]!.init.method).toBe("PUT");
		expect(calls[0]!.headers.has("Content-Type")).toBe(false);
		expect((calls[0]!.body as FormData).get("image")).toBeInstanceOf(Blob);
		expect(user).toEqual(tokens.user);
	});
});

describe("lists", () => {
	it("covers the signed-in user's items and public counts", async () => {
		const itemsBody = {
			payload: [{ key: "e1", value: { seconds: 42 }, position: null, created_at: "c", updated_at: "u" }],
			pagination: { page: 1, limit: 50, total: 1, total_pages: 1, has_next: false, has_previous: false },
		};
		const { fetch, calls } = mockFetch(
			json(itemsBody),
			json({ key: "e1", value: { seconds: 50 }, position: 1, created_at: "c", updated_at: "u2" }),
			new Response(null, { status: 204 }),
			new Response(null, { status: 204 }),
			json({ e1: 3, e2: 0 }),
			json([{ key: "e1", users: 3 }]),
		);
		const history = client(fetch, { userToken: "acc" }).list<{ seconds: number }>("history");
		expect(await history.items({ sort: "recent", limit: 50 })).toEqual(itemsBody);
		expect((await history.save("e1", { value: { seconds: 50 } })).updated_at).toBe("u2");
		expect(await history.reorder({ keys: ["e1"] })).toBeUndefined();
		await history.remove("e1");
		expect(await history.counts(["e1", "e2"])).toEqual({ e1: 3, e2: 0 });
		expect(await history.top({ days: 7, limit: 5 })).toEqual([{ key: "e1", users: 3 }]);

		expect(calls.map((c) => `${c.init.method} ${c.url.pathname}${c.url.search}`)).toEqual([
			"GET /api/v1/app-auth/me/lists/history?sort=recent&limit=50",
			"PUT /api/v1/app-auth/me/lists/history/e1",
			"PUT /api/v1/app-auth/me/lists/history/order",
			"DELETE /api/v1/app-auth/me/lists/history/e1",
			"GET /api/v1/app-lists/history/counts?keys=e1%2Ce2",
			"GET /api/v1/app-lists/history/top?days=7&limit=5",
		]);
		expect(calls[2]!.body).toEqual({ keys: ["e1"] });
	});
});

describe("forms, push, media, writes", () => {
	it("reads and submits a public form without an API key", async () => {
		const formBody = {
			title: "Contact",
			description: "",
			submit_label: "Send",
			success_message: "Thanks",
			locale: "en",
			fields: [{ name: "topic", type: "Enum", required: true, array: false, inlineEnum: ["a", "b"], label: "Topic" }],
		};
		const { fetch, calls } = mockFetch(json(formBody), json({}, 202));
		const cms = client(fetch);
		expect(await cms.forms.get("ftok")).toEqual(formBody);
		await cms.forms.submit("ftok", { data: { topic: "a" } });
		expect(calls[1]!.body).toEqual({ website: "", data: { topic: "a" } });
		expect(calls.every((c) => !c.headers.has("X-API-Key"))).toBe(true);
	});

	it("registers push devices and transforms images with the API's parameter names", async () => {
		const transformed = { url: "https://img", width: 400, height: 300, format: "webp", size: 1000, cache_hit: true };
		const { fetch, calls } = mockFetch(json({ platform: "ios", enabled: true, signed_in: true }), json(transformed));
		const cms = client(fetch, { userToken: "acc" });
		expect(await cms.push.registerDevice({ token: "t".repeat(30), platform: "ios" })).toEqual({
			platform: "ios",
			enabled: true,
			signed_in: true,
		});
		expect(await cms.media.transform("m1", { w: 400, format: "webp", fit: "cover" })).toEqual(transformed);
		expect(calls[1]!.url.search).toBe("?w=400&format=webp&fit=cover");
	});

	it("creates, updates, archives and purges with write/admin keys", async () => {
		const written = {
			id: "d1",
			workspace_id: "w",
			project_id: "p",
			schema: { api_id: "article", name: "Article" },
			slug: "hello",
			locale: "en",
			status: "draft",
			draft_data: { title: "Hello" },
			published_data: null,
			created_at: "c",
			updated_at: "u",
		};
		const purged = { message: "cache purged successfully", keys_purged: 4, schema_api_id: "article" };
		const { fetch, calls } = mockFetch(json(written, 201), json(written), json(written), json(purged));
		const cms = client(fetch);
		expect(await cms.write.create("article", { slug: "hello", data: { title: "Hello" } })).toEqual(written);
		await cms.write.update("article", "d1", { data: { title: "Hi" }, expected_updated_at: "u" });
		expect(calls[1]!.body).toEqual({ data: { title: "Hi" }, expected_updated_at: "u" });
		await cms.write.archive("article", "d1");
		expect(calls[2]!.init.method).toBe("DELETE");
		expect(await cms.write.purgeCache("article")).toEqual(purged);
		expect(calls[3]!.url.search).toBe("?schema_api_id=article");
	});
});

describe("helpers", () => {
	it("finds included items by field and id", async () => {
		const { fetch } = mockFetch(
			json({
				payload: rawItem({
					included: {
						tags: [
							{ id: "t1", data: { label: "Go" } },
							{ id: "t2", data: { label: "CMS" } },
						],
						sections: [{ id: "linked", data: { title: "Linked" } }],
					},
				}),
			}),
		);
		const { payload } = await client(fetch).getBySlug("page", "home", { include: ["tags", "sections"] });
		expect(getIncludedList(payload, "tags").map((t) => t.id)).toEqual(["t1", "t2"]);
		expect(getIncludedList(payload, "nope")).toEqual([]);
		expect(findIncluded(payload, "linked")?.data).toEqual({ title: "Linked" });
		expect(findIncluded(payload, "t2", "sections")).toBeNull();
	});

	it("filter.in joins values", () => {
		expect(filter.in("author", ["a", "b"])).toBe("author:in:a,b");
		expect(filter.like("title", "web")).toBe("title:like:web");
	});
});
