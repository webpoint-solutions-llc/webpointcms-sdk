import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	createClient,
	createLinkResolver,
	defaultPagePath,
	handleWebhook,
	isExternalHref,
	linkHref,
	parseLink,
	verifyWebhookSignature,
} from "../src/index.js";

const ID = "3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f";
const OTHER = "11111111-2222-4333-8444-555555555555";

describe("links", () => {
	it("parses every link form the CMS stores", () => {
		expect(parseLink(`page:${ID}`)).toEqual({ kind: "page", id: ID });
		expect(parseLink(`page:${ID.toUpperCase()}#faq`)).toEqual({ kind: "page", id: ID, anchor: "faq" });
		expect(parseLink("#contact-us")).toEqual({ kind: "anchor", anchor: "contact-us" });
		expect(parseLink("/about/team")).toEqual({ kind: "path", path: "/about/team" });
		expect(parseLink("/समाचार")).toEqual({ kind: "path", path: "/समाचार" });
		expect(parseLink("https://example.com/x")).toEqual({ kind: "url", url: "https://example.com/x" });
		expect(parseLink("mailto:hi@example.com")).toEqual({ kind: "url", url: "mailto:hi@example.com" });
		expect(parseLink({ to: " tel:+15551234 " })).toEqual({ kind: "url", url: "tel:+15551234" });
	});

	it("rejects unsafe or malformed links", () => {
		for (const bad of ["javascript:alert(1)", "//evil.test", "/\\evil.test", "page:not-a-uuid", "#Bad Anchor", "about", "", null, undefined, { to: 3 }])
			expect(parseLink(bad as string)).toBeNull();
	});

	it("turns links into hrefs, with no href for unknown pages", () => {
		const pagePath = (id: string) => (id === ID ? "/about" : undefined);
		expect(linkHref(`page:${ID}#team`, { pagePath })).toBe("/about#team");
		expect(linkHref(`page:${OTHER}`, { pagePath })).toBeNull();
		expect(linkHref("#faq")).toBe("#faq");
		expect(linkHref("https://x.test")).toBe("https://x.test");
		expect(isExternalHref("https://x.test")).toBe(true);
		expect(isExternalHref("/about")).toBe(false);
	});

	it("uses the built-in site's path rule by default", () => {
		expect(defaultPagePath({ slug: "home", data: {} })).toBe("/");
		expect(defaultPagePath({ slug: "about", data: {} })).toBe("/about");
		expect(defaultPagePath({ data: { slug: "contact" } })).toBe("/contact");
	});

	it("createLinkResolver loads pages once and resolves by id or entry_id", async () => {
		const body = {
			payload: [
				{ id: ID, slug: "home", data: {} },
				{ id: OTHER, slug: "ueber-uns", locale: "de", entry_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", data: {} },
			],
			pagination: { page: 1, limit: 100, total: 2, total_pages: 1, has_next: false, has_previous: false },
			schema: { api_id: "page", name: "Page" },
		};
		const fetch = vi.fn(async () => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }));
		const cms = createClient({ endpoint: "https://cms.test", apiKey: "k", fetch: fetch as unknown as typeof globalThis.fetch });
		const links = await createLinkResolver(cms, { locale: "all" });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(String((fetch.mock.calls[0] as unknown as [URL])[0])).toContain("/api/v1/content/page?page=1&limit=100&locale=all");
		expect(links.href(`page:${ID}`)).toBe("/");
		expect(links.href(`page:${OTHER}#x`)).toBe("/ueber-uns#x");
		expect(links.href("page:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toBe("/ueber-uns");
		expect(links.pathOf(ID)).toBe("/");
	});
});

describe("webhooks", () => {
	const secret = "whsec_test";
	const body = JSON.stringify({ event_id: "e1", event: "document.published", workspace_id: "w1", timestamp: "2026-12-01T00:00:00Z", data: { document_id: "d1" } });
	// Signed exactly as the CMS signs (internal/cms/services/webhook_dispatcher.go).
	const sign = (t: number, payload = body, key = secret) =>
		`t=${t},v1=${createHmac("sha256", key).update(`${t}.${payload}`).digest("hex")}`;
	const now = Date.UTC(2026, 11, 1) ;
	const t = Math.floor(now / 1000);

	it("accepts the CMS's signature and rejects anything else", async () => {
		expect(await verifyWebhookSignature(body, sign(t), secret, { now })).toBe(true);
		expect(await verifyWebhookSignature(body + " ", sign(t), secret, { now })).toBe(false);
		expect(await verifyWebhookSignature(body, sign(t, body, "other"), secret, { now })).toBe(false);
		expect(await verifyWebhookSignature(body, sign(t - 301), secret, { now })).toBe(false);
		expect(await verifyWebhookSignature(body, "garbage", secret, { now })).toBe(false);
		expect(await verifyWebhookSignature(body, null, secret, { now })).toBe(false);
		expect(await verifyWebhookSignature(body, sign(t), "", { now })).toBe(false);
	});

	it("accepts any of several v1 values (secret rotation)", async () => {
		const header = `${sign(t, body, "old")},v1=${sign(t).split("v1=")[1]}`;
		expect(await verifyWebhookSignature(body, header, secret, { now })).toBe(true);
	});

	it("handleWebhook verifies, parses and calls onEvent", async () => {
		const onEvent = vi.fn();
		const signed = new Request("https://site.test/api/revalidate", {
			method: "POST",
			body,
			headers: { "X-Webhook-Signature-256": sign(Math.floor(Date.now() / 1000)) },
		});
		const ok = await handleWebhook(signed, { secret, onEvent });
		expect(ok.status).toBe(200);
		expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "document.published", data: { document_id: "d1" } }));

		const unsigned = await handleWebhook(new Request("https://site.test/api/revalidate", { method: "POST", body }), { secret, onEvent });
		expect(unsigned.status).toBe(401);
		expect(onEvent).toHaveBeenCalledTimes(1);

		const failing = new Request("https://site.test/api/revalidate", {
			method: "POST",
			body,
			headers: { "X-Webhook-Signature-256": sign(Math.floor(Date.now() / 1000)) },
		});
		expect((await handleWebhook(failing, { secret, onEvent: () => Promise.reject(new Error("x")) })).status).toBe(500);
	});
});
