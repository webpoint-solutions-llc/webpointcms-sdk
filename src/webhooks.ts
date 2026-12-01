import { equalBytes, fromHex, hmacSha256 } from "./crypto.js";
import type { WebhookPayload } from "./types.js";

/*
 * WebpointCMS signs every webhook delivery:
 *
 *   X-Webhook-Signature-256: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + raw body)>
 *
 * Add a webhook in the CMS (Developer → Webhooks) pointing at your route, with
 * document and schema events, and give your site its secret.
 */

export const SIGNATURE_HEADER = "x-webhook-signature-256";

export interface VerifyOptions {
	/** Seconds the timestamp may differ from now, against replays. Default 300. */
	toleranceSeconds?: number;
	/** For tests. Default `Date.now()`. */
	now?: number;
}

/**
 * True when the signature header matches the raw body and is recent. Use the
 * body exactly as received (`await request.text()`), before parsing it.
 */
export async function verifyWebhookSignature(
	rawBody: string,
	header: string | null | undefined,
	secret: string,
	options: VerifyOptions = {},
): Promise<boolean> {
	if (!secret || !header) return false;
	let t: number | null = null;
	const signatures: Uint8Array[] = [];
	for (const part of header.split(",")) {
		const [key, value = ""] = part.trim().split("=", 2) as [string, string?];
		if (key === "t" && /^\d+$/.test(value)) t = Number(value);
		if (key === "v1") {
			const bytes = fromHex(value);
			if (bytes) signatures.push(bytes);
		}
	}
	if (t === null || signatures.length === 0) return false;
	const nowSeconds = Math.floor((options.now ?? Date.now()) / 1000);
	if (Math.abs(nowSeconds - t) > (options.toleranceSeconds ?? 300)) return false;
	const expected = await hmacSha256(secret, `${t}.${rawBody}`);
	// Several v1 values are allowed while a secret is being rotated; check them all.
	let match = false;
	for (const signature of signatures) if (equalBytes(signature, expected)) match = true;
	return match;
}

export interface WebhookHandlerOptions {
	/** The webhook's secret from the CMS. */
	secret: string;
	/**
	 * Runs for each verified delivery, e.g. to refresh cached pages:
	 * `onEvent: () => revalidateTag("webpointcms")`.
	 */
	onEvent: (payload: WebhookPayload) => void | Promise<void>;
	toleranceSeconds?: number;
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
	});

/**
 * A complete webhook route: checks the signature, then calls `onEvent`.
 * Answers 401 to anything not signed with your secret, and 500 if `onEvent`
 * throws (the CMS then retries the delivery).
 *
 * ```ts
 * // app/api/revalidate/route.ts (Next.js)
 * export const POST = (request: Request) =>
 *   handleWebhook(request, { secret: process.env.WPCMS_WEBHOOK_SECRET!, onEvent: () => revalidateTag("webpointcms") });
 * ```
 */
export async function handleWebhook(request: Request, options: WebhookHandlerOptions): Promise<Response> {
	if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed" });
	const raw = await request.text();
	const valid = await verifyWebhookSignature(raw, request.headers.get(SIGNATURE_HEADER), options.secret, {
		toleranceSeconds: options.toleranceSeconds,
	});
	if (!valid) return json(401, { ok: false, error: "Unauthorized" });
	let payload: WebhookPayload;
	try {
		payload = JSON.parse(raw) as WebhookPayload;
	} catch {
		return json(400, { ok: false, error: "Invalid JSON" });
	}
	try {
		await options.onEvent(payload);
	} catch {
		return json(500, { ok: false, error: "Handler failed" });
	}
	return json(200, { ok: true });
}
