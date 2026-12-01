import { WebpointError } from "./errors.js";
import type { RequestOptions } from "./types.js";

type MaybePromise<T> = T | Promise<T>;

export type UserTokenSource =
	| string
	| null
	| undefined
	| (() => MaybePromise<string | null | undefined>);

export interface HttpConfig {
	endpoint: string;
	apiKey?: string;
	userToken?: UserTokenSource;
	fetch?: typeof globalThis.fetch;
	/** Milliseconds before a request is abandoned. Default 10000; 0 turns it off. */
	timeout?: number;
	/** Times a failed GET is tried again (network, 429, 5xx). Default 2. */
	retries?: number;
	headers?: Record<string, string>;
	fetchOptions?: RequestInit & Record<string, unknown>;
	/**
	 * A site-wide preview session (from `exchangePreviewToken`). Content reads
	 * then return drafts, sent as `X-Preview-Session`, and are never cached.
	 * Usually set with `client.withPreviewSession(session)`.
	 */
	previewSession?: string | null;
	/**
	 * Remember ETags and send `If-None-Match`, so unchanged content costs a 304.
	 * Useful on servers, where `fetch` keeps no HTTP cache. `true` keeps up to
	 * 500 responses; a number sets the cap. Off by default.
	 */
	etagCache?: boolean | number;
}

export interface HttpRequest {
	method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	/** Relative to `/api/v1/`. */
	path: string;
	query?: URLSearchParams;
	/** A plain value is sent as JSON; FormData is sent as is. */
	body?: unknown;
	/**
	 * Send the API key. Default true. `"optional"` sends it only when the client
	 * has one; `false` never does (form links carry their own token).
	 */
	apiKey?: boolean | "optional";
	/** Send the site-user token when there is one. Default true. */
	user?: boolean;
	/** Fail before sending when no site-user token is set. */
	requireUser?: boolean;
	options?: RequestOptions;
}

export interface HttpResponse<T> {
	status: number;
	body: T;
	headers: Headers;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The ETag store, shared by a client and the copies `withUserToken` makes. */
export class EtagStore {
	private entries = new Map<string, { etag: string; body: unknown }>();
	constructor(private max: number) {}
	get(key: string) {
		return this.entries.get(key);
	}
	set(key: string, etag: string, body: unknown) {
		this.entries.delete(key);
		this.entries.set(key, { etag, body });
		if (this.entries.size > this.max) {
			const oldest = this.entries.keys().next().value;
			if (oldest !== undefined) this.entries.delete(oldest);
		}
	}
}

export function apiBase(endpoint: string): string {
	if (!endpoint) throw new TypeError("WebpointCMS client: `endpoint` is required, e.g. https://cms.example.com");
	const url = new URL(endpoint);
	const path = url.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
	return `${url.origin}${path}/api/v1/`;
}

export class Http {
	readonly base: string;
	private fetchImpl: typeof globalThis.fetch;

	constructor(
		readonly config: HttpConfig,
		readonly etags: EtagStore | null,
	) {
		this.base = apiBase(config.endpoint);
		const f = config.fetch ?? globalThis.fetch;
		if (typeof f !== "function")
			throw new TypeError("WebpointCMS client: no global fetch; pass `fetch` in the client options.");
		this.fetchImpl = f.bind(globalThis);
	}

	async resolveUserToken(options?: RequestOptions): Promise<string | null> {
		if (options && options.userToken !== undefined) return options.userToken || null;
		const source = this.config.userToken;
		const token = typeof source === "function" ? await source() : source;
		return token || null;
	}

	async request<T>(req: HttpRequest): Promise<HttpResponse<T>> {
		const method = req.method ?? "GET";
		const url = new URL(req.path.replace(/^\/+/, ""), this.base);
		if (req.query) url.search = req.query.toString();

		const headers = new Headers(this.config.headers);
		headers.set("Accept", "application/json");
		const apiKey = req.apiKey ?? true;
		if (apiKey === true && !this.config.apiKey)
			throw new TypeError(`WebpointCMS client: \`apiKey\` is required for ${method} ${url.pathname}`);
		if (apiKey !== false && this.config.apiKey) headers.set("X-API-Key", this.config.apiKey);

		// Drafts: only content reads take a preview session, and nothing about them may be cached.
		const preview = !!this.config.previewSession && req.path.replace(/^\/+/, "").startsWith("content/");
		if (preview) headers.set("X-Preview-Session", this.config.previewSession!);
		const userToken = req.user === false ? null : await this.resolveUserToken(req.options);
		if (req.requireUser && !userToken)
			throw new TypeError(
				`WebpointCMS client: ${method} ${url.pathname} needs a signed-in site user; set \`userToken\` or use withUserToken().`,
			);
		if (userToken) headers.set("X-User-Token", userToken);

		let body: BodyInit | undefined;
		if (req.body instanceof FormData) body = req.body;
		else if (req.body !== undefined) {
			headers.set("Content-Type", "application/json");
			body = JSON.stringify(req.body);
		}

		const cacheKey =
			this.etags && method === "GET" && !preview ? `${url}\n${this.config.apiKey ?? ""}\n${userToken ?? ""}` : null;

		const init: RequestInit & Record<string, unknown> = { ...this.config.fetchOptions, ...req.options?.fetchOptions };
		if (preview) {
			init.cache = "no-store";
			delete init.next; // Next.js data-cache options would contradict no-store
		}
		const cached = cacheKey ? this.etags!.get(cacheKey) : undefined;
		if (cached) headers.set("If-None-Match", cached.etag);

		const retries = method === "GET" ? Math.max(0, this.config.retries ?? 2) : 0;
		const timeout = this.config.timeout ?? 10_000;
		const userSignal = req.options?.signal;

		for (let attempt = 0; ; attempt++) {
			const signals = [userSignal, timeout > 0 ? AbortSignal.timeout(timeout) : undefined].filter(
				(s): s is AbortSignal => !!s,
			);
			const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

			let response: Response;
			try {
				response = await this.fetchImpl(url, {
					...init,
					method,
					headers,
					body,
					signal,
				});
			} catch (cause) {
				// The caller cancelled: hand their abort back untouched.
				if (userSignal?.aborted) throw cause;
				const timedOut = cause instanceof DOMException && cause.name === "TimeoutError";
				const error = new WebpointError({
					message: timedOut
						? `WebpointCMS did not answer within ${timeout} ms (${method} ${url.pathname})`
						: `Could not reach WebpointCMS (${method} ${url.pathname})`,
					status: 0,
					method,
					url: url.toString(),
					cause,
				});
				if (attempt < retries) {
					await sleep(backoff(attempt, null));
					continue;
				}
				throw error;
			}

			if (response.status === 304 && cached) {
				return { status: 200, body: cached.body as T, headers: response.headers };
			}

			if (response.ok) {
				const parsed = await readBody(response);
				const etag = response.headers.get("ETag");
				if (cacheKey && etag) this.etags!.set(cacheKey, etag, parsed);
				return { status: response.status, body: parsed as T, headers: response.headers };
			}

			const errorBody = await readBody(response).catch(() => undefined);
			const retryAfter = parseRetryAfter(response.headers.get("Retry-After"));
			const retryable = response.status === 429 || response.status >= 500;
			if (retryable && attempt < retries) {
				await sleep(backoff(attempt, retryAfter));
				continue;
			}
			throw new WebpointError({
				message: errorMessage(errorBody, response),
				status: response.status,
				method,
				url: url.toString(),
				body: errorBody,
				retryAfter,
			});
		}
	}
}

async function readBody(response: Response): Promise<unknown> {
	if (response.status === 204) return undefined;
	const text = await response.text();
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function errorMessage(body: unknown, response: Response): string {
	if (body && typeof body === "object") {
		const message = (body as Record<string, unknown>).message ?? (body as Record<string, unknown>).error;
		if (typeof message === "string" && message) return message;
	}
	if (typeof body === "string" && body.trim() && body.length < 300) return body.trim();
	return `WebpointCMS answered ${response.status} ${response.statusText}`.trim();
}

function parseRetryAfter(value: string | null): number | null {
	if (!value) return null;
	const seconds = Number(value);
	if (Number.isFinite(seconds)) return Math.max(0, seconds);
	const date = Date.parse(value);
	return Number.isNaN(date) ? null : Math.max(0, (date - Date.now()) / 1000);
}

function backoff(attempt: number, retryAfter: number | null): number {
	if (retryAfter !== null) return Math.min(retryAfter * 1000, 30_000);
	return Math.min(250 * 2 ** attempt, 5_000);
}
