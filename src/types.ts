// Response and request types mirror the WebpointCMS API exactly (field names,
// nesting, snake_case), so the API docs apply to them as written.

/** Any JSON object. Schemas' `data` default to this when no type map is given. */
export type AnyData = Record<string, unknown>;

/**
 * Maps each schema's API ID to the shape of its `data`, e.g.
 * `{ landing_page: LandingPage; article: Article }`. Pass it to
 * `createClient<MySchemas>()` and every content call is typed by schema.
 */
export type SchemaMap = Record<string, AnyData>;

// ── Content ─────────────────────────────────────────────────────────────────

/** One published entry (one language version), as the delivery API sends it. */
export interface ContentItem<TData = AnyData> {
	id: string;
	slug?: string;
	locale?: string;
	data: TData;
	created_at?: string;
	updated_at?: string;
	published_at?: string;
	/**
	 * Relations asked for with `include`, keyed by field. A single relation is
	 * one item, a list relation is an array in stored order. Unpublished or
	 * locked targets are left out.
	 */
	included?: Record<string, ContentItem | ContentItem[]>;
	/** Content only this language version has, after `data`. */
	local_blocks?: unknown[];
	/** Shared by every language version of the entry (language switchers, hreflang). */
	entry_id?: string;
}

export interface SchemaRef {
	id?: string;
	api_id: string;
	name: string;
}

export interface Pagination {
	total: number;
	page: number;
	limit: number;
	total_pages: number;
	has_next: boolean;
	has_previous: boolean;
	next_cursor?: string;
	prev_cursor?: string;
}

/** `GET /content/{schema}` */
export interface ContentListResponse<TData = AnyData> {
	payload: ContentItem<TData>[];
	pagination: Pagination;
	schema: SchemaRef;
}

/** `GET /content/{schema}/{slug}` and `GET /content/{schema}/id/{id}` */
export interface ContentResponse<TData = AnyData> {
	payload: ContentItem<TData>;
	schema: SchemaRef;
	resolved_locale?: string;
}

/** `GET /preview/{token}` */
export interface PreviewResponse<TData = AnyData> {
	payload: ContentItem<TData>;
	schema: SchemaRef;
	preview: true;
	/** Site settings and page list, when the entry belongs to a built-in site. */
	site?: {
		settings: ContentItem | null;
		pages: {
			id: string;
			slug?: string;
			locale: string;
			data: { title: string; slug?: string; show_in_search?: boolean };
			updated_at?: string;
		}[];
	};
}

/** `POST /preview/exchange`: the session the site sends as `X-Preview-Session`. */
export interface PreviewExchangeResponse {
	session: string;
	/** Where to open the site. Always use this, never a path from the site's own URL. */
	path: string;
	expires_at: string;
}

/** The body of every webhook delivery. */
export interface WebhookPayload<TData = Record<string, unknown>> {
	event_id: string;
	/** e.g. `document.published`, `document.archived`, `schema.updated`. */
	event: string;
	workspace_id: string;
	timestamp: string;
	/** Event details; document events carry `document_id`. */
	data: TData;
}

// ── Request options ─────────────────────────────────────────────────────────

/** Options every call accepts. */
export interface RequestOptions {
	signal?: AbortSignal;
	/**
	 * Extra `fetch` init merged into this request, e.g. Next.js
	 * `{ next: { revalidate: 60, tags: ["page"] } }` or `{ cache: "no-store" }`.
	 */
	fetchOptions?: RequestInit & Record<string, unknown>;
	/** Overrides the client's site-user access token (`X-User-Token`) for this call. */
	userToken?: string | null;
}

/** Query parameters of the single-entry endpoints. */
export interface GetParams extends RequestOptions {
	/** Data fields to return. System fields always come back. Max 20. */
	fields?: string[];
	/** Relation (or slice-zone) fields to resolve into `included`. Max 5. */
	include?: string[];
}

export interface GetBySlugParams extends GetParams {
	/** BCP 47 tag. Without it the default language is returned. */
	locale?: string;
}

/** Query parameters of `GET /content/{schema}`. */
export interface ListParams extends GetBySlugParams {
	/** 1-based. Default 1. */
	page?: number;
	/** 1..100. Default 20. */
	limit?: number;
	/** `"-published_at"` or `["-published_at", "title"]`. Max 5. */
	sort?: string | string[];
	/**
	 * `field:op:value` clauses, sent as repeated `filter` parameters. Build them
	 * with `filter.*`, e.g. `[filter.has("tags", "news")]`. Max 10.
	 * `locale: "all"` returns every language version.
	 */
	filter?: string[];
}

export interface GetAllParams extends Omit<ListParams, "page"> {
	/** Stop after this many items. Default: no cap. */
	max?: number;
}

// ── Site users (/app-auth) ──────────────────────────────────────────────────

export interface AppUserInfo {
	id: string;
	email: string;
	name: string | null;
	avatar_url: string | null;
	verified_at: string | null;
}

export interface AppTokenResponse {
	access_token: string;
	/** Seconds the access token lasts. */
	expires_in: number;
	refresh_token: string;
	user: AppUserInfo;
}

export interface AppAcceptedResponse {
	message: string;
}

/**
 * Sign-up answers 202 `{ message }` while email confirmation is on, or 201
 * with tokens when it is off. Tell them apart with `"access_token" in result`.
 */
export type SignupResponse = AppAcceptedResponse | AppTokenResponse;

// ── Lists each site user keeps ──────────────────────────────────────────────

export interface AppUserListItem<TValue = unknown> {
	key: string;
	value: TValue | null;
	position: number | null;
	created_at: string;
	updated_at: string;
}

export interface MyItemsResponse<TValue = unknown> {
	payload: AppUserListItem<TValue>[];
	pagination: Pagination;
}

export interface TopItem {
	key: string;
	users: number;
}

// ── Forms ───────────────────────────────────────────────────────────────────

export interface FormField {
	name: string;
	type: string;
	required: boolean;
	array: boolean;
	inlineEnum?: string[];
	decorators?: Record<string, unknown>;
	label?: string;
	help?: string;
	placeholder?: string;
	optionLabels?: Record<string, string>;
}

/** `GET /forms/{token}` */
export interface PublicFormResponse {
	title: string;
	description: string;
	submit_label: string;
	success_message: string;
	locale: string;
	fields: FormField[];
}

// ── Push ────────────────────────────────────────────────────────────────────

export type PushPlatform = "ios" | "android" | "web";

export interface RegisterPushDeviceRequest {
	token: string;
	platform: PushPlatform;
	enabled?: boolean;
}

export interface PushDeviceResponse {
	platform: PushPlatform;
	enabled: boolean;
	/** True when the device is tied to the signed-in site user. */
	signed_in: boolean;
}

// ── Media ───────────────────────────────────────────────────────────────────

/** Query parameters of `GET /content/media/{id}/transform`. */
export interface TransformParams {
	/** Width, 1..4096 */
	w?: number;
	/** Height, 1..4096 */
	h?: number;
	format?: "jpeg" | "png" | "gif" | "webp";
	/** 1..100 */
	quality?: number;
	fit?: "cover" | "contain" | "fill";
	/** 0..100 */
	blur?: number;
}

export interface TransformResponse {
	url: string;
	width: number;
	height: number;
	format: string;
	size: number;
	cache_hit: boolean;
}

// ── Writes ──────────────────────────────────────────────────────────────────

export interface CreateContentRequest<TData = AnyData> {
	data: TData;
	slug?: string;
	locale?: string;
	message?: string;
}

export interface UpdateContentRequest<TData = AnyData> {
	/** Replaces the entry's data (not merged): send every field. */
	data?: TData;
	slug?: string;
	message?: string;
	/** Refuses the save (409) if the entry changed since this revision was read. */
	expected_updated_at?: string;
}

/** An entry as the write endpoints return it (draft and published copies). */
export interface DocumentResponse<TData = AnyData> {
	id: string;
	workspace_id: string;
	project_id: string;
	schema: SchemaRef;
	slug?: string;
	locale: string;
	draft_data: TData | null;
	published_data: TData | null;
	status: string;
	created_at: string;
	updated_at: string;
	published_at?: string;
	scheduled_at?: string;
	scheduled_archive_at?: string;
	translation_group_id?: string;
	is_original?: boolean;
	[key: string]: unknown;
}

export interface PurgeResponse {
	message: string;
	keys_purged: number;
	schema_api_id: string;
}
