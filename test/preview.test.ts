import { describe, expect, it, vi } from "vitest";
import {
	createClient,
	getPreviewSession,
	handlePreviewEntry,
	handlePreviewExit,
	openPreviewCookie,
	readPreviewState,
	safeRedirectPath,
	sealPreviewCookie,
	WebpointError,
} from "../src/index.js";

const secret = "s".repeat(32);
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function exchanging(result: unknown | Error) {
	return {
		exchangePreviewToken: vi.fn(async (_token: string) => {
			if (result instanceof Error) throw result;
			return result as { session: string; path: string; expires_at: string };
		}),
	};
}

const refused = (message: string, status: number) =>
	new WebpointError({ message, status, method: "POST", url: "https://cms.test/api/v1/preview/exchange" });

const inTwoHours = () => new Date(Date.now() + 2 * 3600_000).toISOString();

/** The cookie value from a Set-Cookie header. */
const cookieOf = (response: Response) => response.headers.get("Set-Cookie")!.split(";")[0]!;

describe("preview cookie", () => {
	it("round-trips and rejects tampering or another secret", async () => {
		const expires = new Date(Date.now() + 60_000);
		const value = await sealPreviewCookie("flxs_abc123", expires, secret);
		expect(value).toMatch(/^v1\.[0-9a-z]+\.flxs_abc123\.[A-Za-z0-9_-]+$/);

		const state = await openPreviewCookie(value, secret);
		expect(state).toMatchObject({ session: "flxs_abc123", expired: false });
		expect(Math.abs(state!.expiresAt.getTime() - expires.getTime())).toBeLessThan(1000);

		expect(await openPreviewCookie(value.replace("flxs_abc123", "flxs_abc124"), secret)).toBeNull();
		expect(await openPreviewCookie(value, "t".repeat(32))).toBeNull();
		expect(await openPreviewCookie("garbage", secret)).toBeNull();
		expect(await openPreviewCookie(undefined, secret)).toBeNull();
	});

	it("reports an ended session during the grace day, then forgets it", async () => {
		const value = await sealPreviewCookie("flxs_x", new Date("2026-01-01T00:00:00Z"), secret);
		expect((await openPreviewCookie(value, secret, new Date("2026-01-01T01:00:00Z")))?.expired).toBe(true);
		expect(await openPreviewCookie(value, secret, new Date("2026-01-03T00:00:00Z"))).toBeNull();
	});

	it("insists on a long secret", async () => {
		await expect(sealPreviewCookie("flxs_x", new Date(), "short")).rejects.toThrow(/32 characters/);
	});
});

describe("handlePreviewEntry", () => {
	it("exchanges the token, sets a signed httpOnly cookie and redirects to the CMS's path", async () => {
		const client = exchanging({ session: "flxs_sess", path: "/about", expires_at: inTwoHours() });
		const response = await handlePreviewEntry(new Request("https://preview.site.test/api/preview?token=flxs_tok"), {
			client,
			secret,
		});
		expect(client.exchangePreviewToken).toHaveBeenCalledWith("flxs_tok");
		expect(response.status).toBe(302);
		expect(response.headers.get("Location")).toBe("/about");
		expect(response.headers.get("Cache-Control")).toBe("private, no-store");
		expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
		const setCookie = response.headers.get("Set-Cookie")!;
		expect(setCookie).toMatch(/^wpcms_preview=v1\./);
		expect(setCookie).toContain("HttpOnly");
		expect(setCookie).toContain("SameSite=Lax");
		expect(setCookie).toContain("Secure");
		expect(setCookie).toContain("Path=/");

		// The next request carries the cookie: the session comes back out.
		const next = new Request("https://preview.site.test/about", {
			headers: { cookie: `other=1; ${cookieOf(response)}` },
		});
		expect(await getPreviewSession(next, { secret })).toBe("flxs_sess");
	});

	it("never redirects off the site, whatever path comes back", async () => {
		for (const path of ["//evil.test", "/\\evil.test", "https://evil.test", "about"]) {
			const response = await handlePreviewEntry(new Request("https://site.test/api/preview?token=t"), {
				client: exchanging({ session: "flxs_s", path, expires_at: inTwoHours() }),
				secret,
			});
			expect(response.headers.get("Location")).toBe("/");
		}
	});

	it("omits Secure on plain http (local development) and allows SameSite=None", async () => {
		const client = exchanging({ session: "flxs_s", path: "/", expires_at: inTwoHours() });
		const local = await handlePreviewEntry(new Request("http://localhost:3000/api/preview?token=t"), {
			client,
			secret,
		});
		expect(local.headers.get("Set-Cookie")).not.toContain("Secure");
		const framed = await handlePreviewEntry(new Request("https://site.test/api/preview?token=t"), {
			client,
			secret,
			sameSite: "none",
		});
		expect(framed.headers.get("Set-Cookie")).toContain("SameSite=None");
		expect(framed.headers.get("Set-Cookie")).toContain("Secure");
	});

	it("explains each refusal from the CMS", async () => {
		const cases: [Error, number, RegExp][] = [
			[refused("token_used", 400), 410, /already used/],
			[refused("token_expired", 400), 410, /expired/],
			[refused("token_invalid", 400), 400, /not valid/],
			[refused("wrong_project", 403), 403, /another project/],
			[refused("not found", 404), 404, /not turned on/],
			[new TypeError("network"), 502, /could not be reached/],
		];
		for (const [error, status, text] of cases) {
			const response = await handlePreviewEntry(new Request("https://site.test/api/preview?token=t"), {
				client: exchanging(error),
				secret,
			});
			expect(response.status).toBe(status);
			expect(await response.text()).toMatch(text);
			expect(response.headers.has("Set-Cookie")).toBe(false);
		}
	});

	it("needs a token and an allowed host", async () => {
		const client = exchanging({ session: "flxs_s", path: "/", expires_at: inTwoHours() });
		expect((await handlePreviewEntry(new Request("https://site.test/api/preview"), { client, secret })).status).toBe(
			400,
		);
		const wrongHost = await handlePreviewEntry(new Request("https://www.site.test/api/preview?token=t"), {
			client,
			secret,
			allowedHosts: ["preview.site.test"],
		});
		expect(wrongHost.status).toBe(404);
		expect(client.exchangePreviewToken).not.toHaveBeenCalled();
	});

	it("works end to end with the real client", async () => {
		const fetch = vi.fn(async () => json({ session: "flxs_real", path: "/blog", expires_at: inTwoHours() }));
		const cms = createClient({
			endpoint: "https://cms.test",
			apiKey: "flx_key",
			fetch: fetch as unknown as typeof globalThis.fetch,
		});
		const response = await handlePreviewEntry(new Request("https://site.test/api/preview?token=flxs_tok"), {
			client: cms,
			secret,
		});
		const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
		expect(String(url)).toBe("https://cms.test/api/v1/preview/exchange");
		expect(new Headers(init.headers).get("X-API-Key")).toBe("flx_key");
		expect(JSON.parse(String(init.body))).toEqual({ token: "flxs_tok" });
		expect(response.headers.get("Location")).toBe("/blog");
	});
});

describe("handlePreviewExit", () => {
	it("clears the cookie and goes back to a path on this site only", async () => {
		const response = handlePreviewExit(new Request("https://site.test/api/exit-preview?return=/about"));
		expect(response.headers.get("Location")).toBe("/about");
		expect(response.headers.get("Set-Cookie")).toMatch(/^wpcms_preview=; .*Max-Age=0/);
		expect(
			handlePreviewExit(new Request("https://site.test/api/exit-preview?return=//evil.test")).headers.get("Location"),
		).toBe("/");
	});
});

describe("reading the session", () => {
	it("returns null when absent or ended, and the state tells which", async () => {
		const ended = await sealPreviewCookie("flxs_old", new Date(Date.now() - 60_000), secret);
		const headers = new Headers({ cookie: `wpcms_preview=${ended}` });
		expect(await getPreviewSession(headers, { secret })).toBeNull();
		expect((await readPreviewState(headers, { secret }))?.expired).toBe(true);
		expect(await getPreviewSession("", { secret })).toBeNull();
		expect(await getPreviewSession(null, { secret })).toBeNull();
	});

	it("safeRedirectPath keeps only same-site paths", () => {
		expect(safeRedirectPath("/a/b?c=1#d")).toBe("/a/b?c=1#d");
		expect(safeRedirectPath("//x")).toBe("/");
		expect(safeRedirectPath("/\\x")).toBe("/");
		expect(safeRedirectPath("/a\r\nSet-Cookie: x")).toBe("/");
		expect(safeRedirectPath(undefined, "/home")).toBe("/home");
	});
});

describe("preview client", () => {
	const listBody = {
		payload: [],
		pagination: { page: 1, limit: 20, total: 0, total_pages: 0, has_next: false, has_previous: false },
		schema: { api_id: "page", name: "Page" },
	};

	it("sends X-Preview-Session on content reads only, uncached", async () => {
		const calls: [URL, RequestInit][] = [];
		const fetch = vi.fn(async (url: URL, init: RequestInit) => {
			calls.push([url, init]);
			return json(listBody, 200);
		}) as unknown as typeof globalThis.fetch;
		const base = createClient({
			endpoint: "https://cms.test",
			apiKey: "k",
			fetch,
			etagCache: true,
			fetchOptions: { next: { revalidate: 60 } },
		});
		expect(base.withPreviewSession(null)).toBe(base);
		expect(base.isPreview).toBe(false);

		const cms = base.withPreviewSession("flxs_sess");
		expect(cms.isPreview).toBe(true);
		await cms.getByType("page");
		await cms.list("favourites").counts(["a"]);

		const [, contentInit] = calls[0]!;
		expect(new Headers(contentInit.headers).get("X-Preview-Session")).toBe("flxs_sess");
		expect(contentInit.cache).toBe("no-store");
		expect((contentInit as Record<string, unknown>).next).toBeUndefined();
		expect(new Headers(calls[1]![1].headers).has("X-Preview-Session")).toBe(false);
	});

	it("flags an ended session", async () => {
		const fetch = vi.fn(async () => json({ message: "preview_expired" }, 401)) as unknown as typeof globalThis.fetch;
		const cms = createClient({ endpoint: "https://cms.test", apiKey: "k", fetch }).withPreviewSession("flxs_old");
		const error = await cms.getBySlug("page", "home").catch((e) => e);
		expect(error).toBeInstanceOf(WebpointError);
		expect(error.isPreviewExpired).toBe(true);
		expect(error.code).toBe("preview_expired");
	});
});
