import type { WebpointClient } from "./client.js";
import { equalBytes, fromBase64Url, hmacSha256, toBase64Url } from "./crypto.js";
import { isWebpointError } from "./errors.js";
import type { PreviewExchangeResponse } from "./types.js";

/*
 * Site-wide draft preview ("Preview site" in the editor):
 *
 *   1. The editor opens  <site>/api/preview?token=flxs_…   (single use, 2 minutes)
 *   2. handlePreviewEntry: the site's server exchanges the token with its read
 *      key for a 2-hour session, keeps it in a signed httpOnly cookie, and
 *      redirects to the page the CMS names.
 *   3. Every page: getPreviewSession(request) → cms.withPreviewSession(session)
 *      reads drafts, uncached.
 *   4. handlePreviewExit clears the cookie.
 *
 * Everything here uses the standard Request/Response, so the same code runs in
 * Next.js route handlers, Astro endpoints, Remix, SvelteKit, Hono and Node.
 */

export const PREVIEW_COOKIE = "wpcms_preview";

/** After the session ends the cookie is kept this long, so "ended" can be told apart from "never". */
const GRACE_SECONDS = 24 * 60 * 60;
const VERSION = "v1";

export interface PreviewCookieOptions {
	/**
	 * Signs the cookie so it can't be forged or edited: 32 characters or more,
	 * kept on the server (e.g. `WPCMS_PREVIEW_SECRET`).
	 */
	secret: string;
	/** Default `wpcms_preview`. */
	cookieName?: string;
}

export interface PreviewEntryOptions extends PreviewCookieOptions {
	/** A client with the project's read key. */
	client: Pick<WebpointClient, "exchangePreviewToken">;
	/**
	 * `"lax"` (default) suits "Preview site", which opens in a new tab. Use
	 * `"none"` only if your site is previewed inside the CMS's frame on another
	 * site; it requires HTTPS.
	 */
	sameSite?: "lax" | "none";
	/**
	 * Hosts allowed to start preview, e.g. `["preview.example.com"]`. Elsewhere
	 * the routes answer 404, so drafts never open on your public domain.
	 * Default: any host.
	 */
	allowedHosts?: string[];
}

export interface PreviewState {
	session: string;
	expiresAt: Date;
	/** The session's two hours are over; leave preview mode. */
	expired: boolean;
}

function checkSecret(secret: string) {
	if (typeof secret !== "string" || secret.length < 32)
		throw new TypeError("WebpointCMS preview: `secret` must be at least 32 characters.");
}

// ── The cookie ──────────────────────────────────────────────────────────────

/** `v1.<expiry, base36 seconds>.<session>.<HMAC-SHA256, base64url>` */
export async function sealPreviewCookie(session: string, expiresAt: Date, secret: string): Promise<string> {
	checkSecret(secret);
	if (!/^[A-Za-z0-9_-]+$/.test(session)) throw new TypeError("WebpointCMS preview: unexpected session format.");
	const body = `${VERSION}.${Math.floor(expiresAt.getTime() / 1000).toString(36)}.${session}`;
	return `${body}.${toBase64Url(await hmacSha256(secret, body))}`;
}

/** The session in a cookie value, or null when it is missing, forged or from another secret. */
export async function openPreviewCookie(
	value: string | null | undefined,
	secret: string,
	now: Date = new Date(),
): Promise<PreviewState | null> {
	checkSecret(secret);
	if (!value) return null;
	const parts = value.split(".");
	if (parts.length !== 4 || parts[0] !== VERSION) return null;
	const [, exp36, session, signature] = parts as [string, string, string, string];
	const given = fromBase64Url(signature);
	if (!given || !session) return null;
	const expected = await hmacSha256(secret, `${VERSION}.${exp36}.${session}`);
	if (!equalBytes(given, expected)) return null;
	const seconds = Number.parseInt(exp36, 36);
	if (!Number.isFinite(seconds)) return null;
	const expiresAt = new Date(seconds * 1000);
	// Past the grace period the cookie should be gone; treat it as absent.
	if (now.getTime() > expiresAt.getTime() + GRACE_SECONDS * 1000) return null;
	return { session, expiresAt, expired: now.getTime() >= expiresAt.getTime() };
}

/** Reads one cookie from a `Cookie` header. */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const index = part.indexOf("=");
		if (index === -1) continue;
		if (part.slice(0, index).trim() === name) {
			const raw = part.slice(index + 1).trim();
			try {
				return decodeURIComponent(raw);
			} catch {
				return raw;
			}
		}
	}
	return null;
}

type CookieSource = Request | Headers | string | null | undefined;

const cookieHeaderOf = (source: CookieSource) =>
	typeof source === "string" || source == null
		? source
		: source instanceof Headers
			? source.get("cookie")
			: source.headers.get("cookie");

/** The preview state of a request (or its `Cookie` header), whether active or ended; null when not previewing. */
export async function readPreviewState(
	source: CookieSource,
	options: PreviewCookieOptions,
): Promise<PreviewState | null> {
	return openPreviewCookie(readCookie(cookieHeaderOf(source), options.cookieName ?? PREVIEW_COOKIE), options.secret);
}

/**
 * The active preview session for this request, or null. Pass it to
 * `cms.withPreviewSession()`:
 *
 * ```ts
 * const cms = base.withPreviewSession(await getPreviewSession(request, { secret }));
 * ```
 */
export async function getPreviewSession(source: CookieSource, options: PreviewCookieOptions): Promise<string | null> {
	const state = await readPreviewState(source, options);
	return state && !state.expired ? state.session : null;
}

// ── Routes ──────────────────────────────────────────────────────────────────

function cookieAttributes(request: Request, sameSite: "lax" | "none", maxAge: number) {
	const secure = sameSite === "none" || new URL(request.url).protocol === "https:";
	return `Path=/; HttpOnly; SameSite=${sameSite === "none" ? "None" : "Lax"}; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

/** A path on this site: "/x", never "//host" or "/\host", which browsers read as another site. */
export function safeRedirectPath(path: unknown, fallback = "/"): string {
	if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || /[\\\r\n\t]/.test(path))
		return fallback;
	return path;
}

const noStore = {
	"Cache-Control": "private, no-store",
	"X-Robots-Tag": "noindex",
	// The entry URL carries the token; don't hand it to the next page's links.
	"Referrer-Policy": "no-referrer",
};

function reply(status: number, message: string) {
	return new Response(message, { status, headers: { ...noStore, "Content-Type": "text/plain; charset=utf-8" } });
}

function hostAllowed(request: Request, allowedHosts?: string[]) {
	if (!allowedHosts?.length) return true;
	const host = new URL(request.url).host.toLowerCase();
	return allowedHosts.some((allowed) => allowed.toLowerCase() === host);
}

const refusals: Record<string, [number, string]> = {
	token_used: [410, "This preview link was already used. Click “Preview site” in the editor again."],
	token_expired: [410, "This preview link expired. Click “Preview site” in the editor again."],
	token_invalid: [400, "This preview link is not valid."],
	wrong_project: [403, "This preview link belongs to another project than this site."],
};

/**
 * The route the editor's "Preview site" opens (`/api/preview?token=…`).
 * Exchanges the token, sets the signed cookie and redirects to the page the
 * CMS names.
 *
 * ```ts
 * // app/api/preview/route.ts (Next.js)
 * export const GET = (request: Request) => handlePreviewEntry(request, { client: cms, secret });
 * ```
 */
export async function handlePreviewEntry(request: Request, options: PreviewEntryOptions): Promise<Response> {
	checkSecret(options.secret);
	if (!hostAllowed(request, options.allowedHosts)) return reply(404, "Not found");
	const token = new URL(request.url).searchParams.get("token")?.trim();
	if (!token) return reply(400, "This preview link has no token.");

	let exchange: PreviewExchangeResponse;
	try {
		exchange = await options.client.exchangePreviewToken(token);
	} catch (error) {
		if (isWebpointError(error)) {
			const refusal = error.code ? refusals[error.code] : undefined;
			if (refusal) return reply(refusal[0], refusal[1]);
			if (error.status === 404) return reply(404, "Site-wide preview is not turned on for this CMS.");
			if (error.status === 401 || error.status === 403) return reply(502, "The site's API key was refused by the CMS.");
		}
		return reply(502, "The CMS could not be reached to start the preview. Try again.");
	}

	const expiresAt = new Date(exchange.expires_at);
	const valid = !Number.isNaN(expiresAt.getTime());
	const until = valid ? expiresAt : new Date(Date.now() + 2 * 60 * 60 * 1000);
	const cookie = await sealPreviewCookie(exchange.session, until, options.secret);
	const maxAge = Math.max(0, Math.floor((until.getTime() - Date.now()) / 1000)) + GRACE_SECONDS;
	const name = options.cookieName ?? PREVIEW_COOKIE;
	return new Response(null, {
		status: 302,
		headers: {
			...noStore,
			// The CMS's path only, never one from this request's URL.
			Location: safeRedirectPath(exchange.path),
			"Set-Cookie": `${name}=${cookie}; ${cookieAttributes(request, options.sameSite ?? "lax", maxAge)}`,
		},
	});
}

/**
 * Leaves preview: clears the cookie and goes to `?return=/some/path` (this
 * site only) or `/`.
 *
 * ```ts
 * // app/api/exit-preview/route.ts
 * export const GET = (request: Request) => handlePreviewExit(request);
 * ```
 */
export function handlePreviewExit(
	request: Request,
	options: { cookieName?: string; sameSite?: "lax" | "none"; allowedHosts?: string[] } = {},
): Response {
	if (!hostAllowed(request, options.allowedHosts)) return reply(404, "Not found");
	const name = options.cookieName ?? PREVIEW_COOKIE;
	return new Response(null, {
		status: 302,
		headers: {
			...noStore,
			Location: safeRedirectPath(new URL(request.url).searchParams.get("return")),
			"Set-Cookie": `${name}=; ${cookieAttributes(request, options.sameSite ?? "lax", 0)}`,
		},
	});
}
