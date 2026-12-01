/** Any non-2xx answer from WebpointCMS, or a request that never got one. */
export class WebpointError extends Error {
	override name = "WebpointError";
	/** HTTP status, or 0 when the request failed before an answer (network, timeout). */
	readonly status: number;
	readonly method: string;
	readonly url: string;
	/** The parsed error body, when there was one. */
	readonly body: unknown;
	/** Seconds to wait, from `Retry-After`, when the server sent it. */
	readonly retryAfter: number | null;

	constructor(init: {
		message: string;
		status: number;
		method: string;
		url: string;
		body?: unknown;
		retryAfter?: number | null;
		cause?: unknown;
	}) {
		super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
		this.status = init.status;
		this.method = init.method;
		this.url = init.url;
		this.body = init.body;
		this.retryAfter = init.retryAfter ?? null;
	}

	get isNotFound() {
		return this.status === 404;
	}
	/** Missing or wrong API key, or a locked schema without a valid site-user token. */
	get isUnauthorized() {
		return this.status === 401;
	}
	get isForbidden() {
		return this.status === 403;
	}
	get isConflict() {
		return this.status === 409;
	}
	get isRateLimited() {
		return this.status === 429;
	}
	get isNetworkError() {
		return this.status === 0;
	}
	/**
	 * The CMS's machine-readable reason, when its message is one (e.g.
	 * `preview_expired`, `token_used`, `token_expired`, `token_invalid`,
	 * `wrong_project`). Otherwise null.
	 */
	get code(): string | null {
		return /^[a-z][a-z0-9_]*$/.test(this.message) ? this.message : null;
	}
	/** The preview session ended or is unknown: the site should leave preview mode. */
	get isPreviewExpired() {
		return this.status === 401 && this.code === "preview_expired";
	}
	/** Worth trying again later: network failure, rate limit or server error. */
	get isRetryable() {
		return this.status === 0 || this.status === 429 || this.status >= 500;
	}
}

/** GraphQL answered 200 but with `errors`. */
export class WebpointGraphQLError extends Error {
	override name = "WebpointGraphQLError";
	readonly errors: { message: string; path?: (string | number)[]; [key: string]: unknown }[];
	/** Whatever partial `data` came back next to the errors. */
	readonly data: unknown;

	constructor(errors: WebpointGraphQLError["errors"], data: unknown) {
		super(errors.map((error) => error.message).join("; ") || "GraphQL error");
		this.errors = errors;
		this.data = data;
	}
}

export function isWebpointError(error: unknown): error is WebpointError {
	return error instanceof WebpointError;
}
