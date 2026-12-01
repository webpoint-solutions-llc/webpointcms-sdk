import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { handleWebhook, verifyWebhookSignature } from "../src/index.js";

describe("webhooks", () => {
	const secret = "whsec_test";
	const body = JSON.stringify({
		event_id: "e1",
		event: "document.published",
		workspace_id: "w1",
		timestamp: "2026-12-01T00:00:00Z",
		data: { document_id: "d1" },
	});
	// Signed exactly as the CMS signs (internal/cms/services/webhook_dispatcher.go).
	const sign = (t: number, payload = body, key = secret) =>
		`t=${t},v1=${createHmac("sha256", key).update(`${t}.${payload}`).digest("hex")}`;
	const now = Date.UTC(2026, 11, 1);
	const t = Math.floor(now / 1000);

	it("accepts the CMS's signature and rejects anything else", async () => {
		expect(await verifyWebhookSignature(body, sign(t), secret, { now })).toBe(true);
		expect(await verifyWebhookSignature(`${body} `, sign(t), secret, { now })).toBe(false);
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
		expect(onEvent).toHaveBeenCalledWith(
			expect.objectContaining({ event: "document.published", data: { document_id: "d1" } }),
		);

		const unsigned = await handleWebhook(new Request("https://site.test/api/revalidate", { method: "POST", body }), {
			secret,
			onEvent,
		});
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
