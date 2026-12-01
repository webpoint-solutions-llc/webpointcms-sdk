import {
	createClient,
	defaultPagePath,
	openPreviewCookie,
	PREVIEW_COOKIE,
	type WebpointClient,
} from "@webpointcms/client";
import { cookies } from "next/headers";

export const cms = createClient({
	endpoint: process.env.CMS_URL!,
	apiKey: process.env.CMS_READ_KEY!,
	// Every published read is tagged so the publish webhook can refresh it.
	fetchOptions: { cache: "force-cache", next: { tags: ["webpointcms"] } },
});

export const previewSecret = process.env.WPCMS_PREVIEW_SECRET!;

/** The client for this request: drafts while the editor previews, published content otherwise. */
export async function getCms(): Promise<{ client: WebpointClient; previewEnded: boolean }> {
	const state = await openPreviewCookie((await cookies()).get(PREVIEW_COOKIE)?.value, previewSecret);
	return {
		client: cms.withPreviewSession(state && !state.expired ? state.session : null),
		previewEnded: !!state?.expired,
	};
}

/** Page entry ID → path, for page:<id> links. Plain data, so it can go to client components. */
export async function pagePaths(client: WebpointClient): Promise<Record<string, string>> {
	const pages = await client.getAllByType("page", { fields: ["title"] });
	return Object.fromEntries(pages.map((page) => [page.id, defaultPagePath(page)]));
}
