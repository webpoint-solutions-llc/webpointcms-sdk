import { WebpointError, WebpointGraphQLError } from "./errors.js";
import { EtagStore, Http, type HttpConfig } from "./http.js";
import type {
	AnyData,
	AppTokenResponse,
	AppUserInfo,
	AppUserListItem,
	ContentItem,
	ContentListResponse,
	ContentResponse,
	CreateContentRequest,
	DocumentResponse,
	GetAllParams,
	GetBySlugParams,
	GetParams,
	ListParams,
	MyItemsResponse,
	PreviewExchangeResponse,
	PreviewResponse,
	PublicFormResponse,
	PurgeResponse,
	PushDeviceResponse,
	RegisterPushDeviceRequest,
	RequestOptions,
	SchemaMap,
	SignupResponse,
	TopItem,
	TransformParams,
	TransformResponse,
	UpdateContentRequest,
} from "./types.js";

export type ClientConfig = HttpConfig;

type Key<S> = keyof S & string;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const seg = encodeURIComponent;

/** Query parameters the delivery API reads; request options are left out. */
function contentQuery(params: ListParams = {}, withLocale: boolean): URLSearchParams {
	const q = new URLSearchParams();
	if (params.page !== undefined) q.set("page", String(params.page));
	if (params.limit !== undefined) q.set("limit", String(params.limit));
	if (withLocale && params.locale) q.set("locale", params.locale);
	if (params.fields?.length) q.set("fields", params.fields.join(","));
	if (params.include?.length) q.set("include", params.include.join(","));
	const sort = Array.isArray(params.sort) ? params.sort.join(",") : params.sort;
	if (sort) q.set("sort", sort);
	for (const clause of params.filter ?? []) q.append("filter", clause);
	return q;
}

function numbers(values: Record<string, number | string | undefined>): URLSearchParams {
	const q = new URLSearchParams();
	for (const [name, value] of Object.entries(values))
		if (value !== undefined && value !== "") q.set(name, String(value));
	return q;
}

/**
 * Creates a client for one WebpointCMS project. The API key decides the
 * project and environment. Every call returns the API's JSON as sent.
 *
 * ```ts
 * const cms = createClient<{ landing_page: LandingPage }>({
 *   endpoint: process.env.CMS_URL,
 *   apiKey: process.env.CMS_READ_KEY,
 * });
 * const { payload } = await cms.getBySlug("landing_page", "home", { locale: "en" });
 * ```
 */
export function createClient<S extends SchemaMap = Record<string, AnyData>>(config: ClientConfig) {
	const max = config.etagCache === true ? 500 : typeof config.etagCache === "number" ? config.etagCache : 0;
	return buildClient<S>(config, max > 0 ? new EtagStore(max) : null);
}

function buildClient<S extends SchemaMap>(config: ClientConfig, etags: EtagStore | null) {
	const http = new Http(config, etags);

	/** Sends a request and returns the response body unchanged. */
	const call = async <T>(
		method: Method,
		path: string,
		extra: {
			query?: URLSearchParams;
			body?: unknown;
			options?: RequestOptions;
			apiKey?: boolean | "optional";
			user?: boolean;
			requireUser?: boolean;
		} = {},
	) => (await http.request<T>({ method, path, ...extra })).body;

	// ── Content ──────────────────────────────────────────────────────────────

	/** `GET /content/{schema}`: one page of published entries. */
	function getByType<K extends Key<S>>(schema: K, params: ListParams = {}) {
		return call<ContentListResponse<S[K]>>("GET", `content/${seg(schema)}`, {
			query: contentQuery(params, true),
			options: params,
		});
	}

	/** `GET /content/{schema}/{slug}`. Any language version's slug works; `locale` picks the version returned. */
	function getBySlug<K extends Key<S>>(schema: K, slug: string, params: GetBySlugParams = {}) {
		return call<ContentResponse<S[K]>>("GET", `content/${seg(schema)}/${seg(slug)}`, {
			query: contentQuery(params, true),
			options: params,
		});
	}

	/** `GET /content/{schema}/id/{id}`: one language version by ID. */
	function getByID<K extends Key<S>>(schema: K, id: string, params: GetParams = {}) {
		return call<ContentResponse<S[K]>>("GET", `content/${seg(schema)}/id/${seg(id)}`, {
			query: contentQuery(params, false),
			options: params,
		});
	}

	/** Every published entry of a schema: the `payload` of each page, fetched 100 at a time. */
	async function getAllByType<K extends Key<S>>(schema: K, params: GetAllParams = {}): Promise<ContentItem<S[K]>[]> {
		const { max = Number.POSITIVE_INFINITY, ...rest } = params;
		const limit = Math.min(rest.limit ?? 100, 100);
		const all: ContentItem<S[K]>[] = [];
		for (let page = 1; all.length < max; page++) {
			const res = await getByType(schema, { ...rest, page, limit });
			const items = res?.payload ?? [];
			all.push(...items);
			if (!res?.pagination?.has_next || items.length === 0) break;
		}
		return all.slice(0, max);
	}

	/** The first item a list query matches. Throws a 404 WebpointError when nothing does. */
	async function getFirst<K extends Key<S>>(
		schema: K,
		params: Omit<ListParams, "page" | "limit"> = {},
	): Promise<ContentItem<S[K]>> {
		const res = await getByType(schema, { ...params, page: 1, limit: 1 });
		const first = res?.payload?.[0];
		if (!first)
			throw new WebpointError({
				message: `No published ${schema} matches this query`,
				status: 404,
				method: "GET",
				url: `${http.base}content/${seg(schema)}`,
			});
		return first;
	}

	/** Several items by ID (any language), in the order given; missing ones are left out. Up to 100. */
	async function getByIDs<K extends Key<S>>(
		schema: K,
		ids: readonly string[],
		params: Omit<ListParams, "page" | "limit"> = {},
	): Promise<ContentItem<S[K]>[]> {
		if (ids.length === 0) return [];
		const res = await getByType(schema, {
			...params,
			locale: params.locale ?? "all",
			page: 1,
			limit: Math.min(ids.length, 100),
			filter: [`id:in:${ids.join(",")}`, ...(params.filter ?? [])],
		});
		const byId = new Map((res?.payload ?? []).map((item) => [item.id, item]));
		return ids.flatMap((id) => byId.get(id) ?? []);
	}

	/** `POST /content/graphql`. Returns `data`; throws WebpointGraphQLError when `errors` come back. */
	async function graphql<T = Record<string, any>>(
		query: string,
		variables?: Record<string, unknown>,
		options?: RequestOptions,
	): Promise<T> {
		const body = await call<{ data?: T; errors?: WebpointGraphQLError["errors"] }>("POST", "content/graphql", {
			body: { query, variables },
			options,
		});
		if (body?.errors?.length) throw new WebpointGraphQLError(body.errors, body.data);
		return body?.data as T;
	}

	// ── Preview ──────────────────────────────────────────────────────────────

	/**
	 * `GET /preview/{token}`: the one entry an editor is previewing in the
	 * builder's live pane (`?token=flxp_…` on your preview URL). The token is
	 * the authorization; the API key is sent too when the client has one, so
	 * the site only ever gets drafts of its own project.
	 */
	function getPreview<TData = AnyData>(token: string, options?: RequestOptions) {
		return call<PreviewResponse<TData>>("GET", `preview/${seg(token)}`, { apiKey: "optional", user: false, options });
	}

	/**
	 * `POST /preview/exchange`: spends the single-use token from "Preview site"
	 * (`?token=flxs_…`, valid 2 minutes) for a 2-hour session. Call it from
	 * your server with the project's read key. `handlePreviewEntry` does this
	 * for you.
	 */
	function exchangePreviewToken(token: string, options?: RequestOptions) {
		return call<PreviewExchangeResponse>("POST", "preview/exchange", { body: { token }, user: false, options });
	}

	// ── Site users (/app-auth) ───────────────────────────────────────────────

	const post = <T>(path: string, body: unknown, options?: RequestOptions) =>
		call<T>("POST", `app-auth/${path}`, { body, options, user: false });
	const me = <T>(method: Method, path: string, body?: unknown, options?: RequestOptions) =>
		call<T>(method, `app-auth/me${path}`, { body, options, requireUser: true });

	const auth = {
		/** `POST /app-auth/signup`: `{ message }` (202) while email confirmation is on, tokens (201) when it's off. */
		signup: (body: { email: string; password: string; name?: string }, options?: RequestOptions) =>
			post<SignupResponse>("signup", body, options),
		/** `POST /app-auth/verify`: the link's token and the password used at sign-up. */
		verify: (body: { token: string; password: string }, options?: RequestOptions) =>
			post<AppTokenResponse>("verify", body, options),
		resendVerification: (body: { email: string }, options?: RequestOptions) =>
			post<{ message: string }>("resend-verification", body, options),
		login: (body: { email: string; password: string }, options?: RequestOptions) =>
			post<AppTokenResponse>("login", body, options),
		/** Each refresh token works once; store the new one this returns. */
		refresh: (body: { refresh_token: string }, options?: RequestOptions) =>
			post<AppTokenResponse>("refresh", body, options),
		logout: (body: { refresh_token: string }, options?: RequestOptions) => post<void>("logout", body, options),
		requestPasswordReset: (body: { email: string }, options?: RequestOptions) =>
			post<{ message: string }>("password-reset/request", body, options),
		/** Sets a new password from a reset link. Signs the user out everywhere. */
		resetPassword: (body: { token: string; password: string }, options?: RequestOptions) =>
			post<void>("password-reset", body, options),

		/** `GET /app-auth/me`. Needs a site-user token. */
		me: (options?: RequestOptions) => me<AppUserInfo>("GET", "", undefined, options),
		/** An empty name clears it. */
		updateMe: (body: { name: string }, options?: RequestOptions) => me<AppUserInfo>("PATCH", "", body, options),
		/** Multipart field `image`: JPEG, PNG, WebP or GIF up to 5 MB. */
		setAvatar: (image: Blob, filename = "avatar", options?: RequestOptions) => {
			const form = new FormData();
			form.set("image", image, filename);
			return me<AppUserInfo>("PUT", "/avatar", form, options);
		},
		removeAvatar: (options?: RequestOptions) => me<AppUserInfo>("DELETE", "/avatar", undefined, options),
		/** Signs other devices out; use the returned tokens on this one. */
		changePassword: (body: { current_password: string; new_password: string }, options?: RequestOptions) =>
			me<AppTokenResponse>("POST", "/password", body, options),
		/** Deletes the account, its photo, devices and sessions. */
		deleteAccount: (body: { password: string }, options?: RequestOptions) => me<void>("POST", "/delete", body, options),
	};

	// ── Lists each site user keeps ───────────────────────────────────────────

	/** A list defined under Site users → Lists, such as favourites or history. */
	function list<TValue = unknown>(listKey: string) {
		const base = `app-auth/me/lists/${seg(listKey)}`;
		const mine = <T>(method: Method, path: string, body?: unknown, options?: RequestOptions, query?: URLSearchParams) =>
			call<T>(method, base + path, { body, options, query, requireUser: true });
		return {
			/** `GET /app-auth/me/lists/{list}`. `sort`: "recent" (default) or "position". */
			items: (params: RequestOptions & { sort?: "recent" | "position"; page?: number; limit?: number } = {}) =>
				mine<MyItemsResponse<TValue>>(
					"GET",
					"",
					undefined,
					params,
					numbers({ sort: params.sort, page: params.page, limit: params.limit }),
				),
			/** Adds or updates an item. Omitted fields keep their saved value. */
			save: (key: string, body: { value?: TValue; position?: number } = {}, options?: RequestOptions) =>
				mine<AppUserListItem<TValue>>("PUT", `/${seg(key)}`, body, options),
			remove: (key: string, options?: RequestOptions) => mine<void>("DELETE", `/${seg(key)}`, undefined, options),
			/** Empties the signed-in user's list. */
			clear: (options?: RequestOptions) => mine<void>("DELETE", "", undefined, options),
			/** Numbers the items 1, 2, 3… in this order. */
			reorder: (body: { keys: string[] }, options?: RequestOptions) => mine<void>("PUT", "/order", body, options),
			/** `GET /app-lists/{list}/counts`: how many people have each item. Needs Public counts. Up to 100 keys. */
			counts: (keys: readonly string[], options?: RequestOptions) =>
				call<Record<string, number>>("GET", `app-lists/${seg(listKey)}/counts`, {
					query: numbers({ keys: keys.join(",") }),
					options,
				}),
			/** `GET /app-lists/{list}/top`: the items most people added or changed lately. */
			top: (params: RequestOptions & { days?: number; limit?: number } = {}) =>
				call<TopItem[]>("GET", `app-lists/${seg(listKey)}/top`, {
					query: numbers({ days: params.days, limit: params.limit }),
					options: params,
				}),
		};
	}

	// ── Forms (the form's token is the authorization) ────────────────────────

	const forms = {
		/** `GET /forms/{token}`: a public form's questions. */
		get: (token: string, options?: RequestOptions) =>
			call<PublicFormResponse>("GET", `forms/${seg(token)}`, { apiKey: false, user: false, options }),
		/**
		 * `POST /forms/{token}/submissions`. `website` is the spam trap: pass your
		 * hidden input's value (empty for people) so bots that fill it are dropped.
		 */
		submit: (token: string, body: { data: Record<string, unknown>; website?: string }, options?: RequestOptions) =>
			call<Record<string, never>>("POST", `forms/${seg(token)}/submissions`, {
				body: { website: "", ...body },
				apiKey: false,
				user: false,
				options,
			}),
	};

	// ── Push devices ─────────────────────────────────────────────────────────

	const push = {
		/** `POST /push/devices`. With a site-user token set, the device is tied to that user. */
		registerDevice: (body: RegisterPushDeviceRequest, options?: RequestOptions) =>
			call<PushDeviceResponse>("POST", "push/devices", { body, options }),
		unregisterDevice: (body: { token: string }, options?: RequestOptions) =>
			call<void>("POST", "push/devices/unregister", { body, options }),
	};

	// ── Media ────────────────────────────────────────────────────────────────

	const media = {
		/** `GET /content/media/{media_id}/transform`: a resized or re-encoded copy of a media-library image. */
		transform: (mediaId: string, params: TransformParams, options?: RequestOptions) =>
			call<TransformResponse>("GET", `content/media/${seg(mediaId)}/transform`, {
				query: numbers({ ...params } as Record<string, number | string | undefined>),
				options,
			}),
	};

	// ── Writes (write / admin scope keys; keep these keys on your server) ────

	const write = {
		/** `POST /content/{schema}`: a new draft. Required fields must be filled. */
		create: <K extends Key<S>>(schema: K, body: CreateContentRequest<S[K]>, options?: RequestOptions) =>
			call<DocumentResponse<S[K]>>("POST", `content/${seg(schema)}`, { body, options }),
		/**
		 * `PUT /content/{schema}/id/{id}`. `data` **replaces** the entry's data,
		 * it isn't merged: send every field, e.g. `{ ...doc.draft_data, title }`.
		 */
		update: <K extends Key<S>>(schema: K, id: string, body: UpdateContentRequest<S[K]>, options?: RequestOptions) =>
			call<DocumentResponse<S[K]>>("PUT", `content/${seg(schema)}/id/${seg(id)}`, { body, options }),
		/** `DELETE /content/{schema}/id/{id}`: archives the entry and returns it. */
		archive: <K extends Key<S>>(schema: K, id: string, options?: RequestOptions) =>
			call<DocumentResponse<S[K]>>("DELETE", `content/${seg(schema)}/id/${seg(id)}`, { options }),
		/** `POST /content/purge`: clears the delivery cache, for one schema or all. Needs an admin key. */
		purgeCache: (schema?: Key<S>, options?: RequestOptions) =>
			call<PurgeResponse>("POST", "content/purge", { query: numbers({ schema_api_id: schema }), options }),
	};

	const self = {
		/** The resolved API base, e.g. `https://cms.example.com/api/v1/`. */
		endpoint: http.base,
		getByType,
		getBySlug,
		getByID,
		getAllByType,
		getFirst,
		getByIDs,
		graphql,
		getPreview,
		exchangePreviewToken,
		auth,
		list,
		forms,
		push,
		media,
		write,
		/**
		 * A copy of this client acting as a signed-in site user (sends
		 * `X-User-Token`), for locked schemas, lists and `auth.me()`. Shares the
		 * ETag cache.
		 */
		withUserToken(userToken: HttpConfig["userToken"]) {
			return buildClient<S>({ ...config, userToken }, etags);
		},
		/**
		 * A copy of this client that reads drafts with a preview session, or
		 * this client itself when `session` is empty. Its content reads are
		 * never cached.
		 */
		withPreviewSession(session: string | null | undefined) {
			return session ? buildClient<S>({ ...config, previewSession: session }, etags) : self;
		},
		/** True when this client reads drafts. */
		isPreview: !!config.previewSession,
	};
	return self;
}

export type WebpointClient<S extends SchemaMap = Record<string, AnyData>> = ReturnType<typeof createClient<S>>;
