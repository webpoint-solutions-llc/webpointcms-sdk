import { isWebpointError } from "@webpointcms/client";
import { notFound, redirect } from "next/navigation";
import { PageView } from "@/components/PageView";
import { getCms, pagePaths } from "@/lib/cms";

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
	const { slug } = await params;
	const { client } = await getCms();
	try {
		const [{ payload }, paths] = await Promise.all([
			client.getBySlug("page", slug?.join("/") || "home"),
			pagePaths(client),
		]);
		return <PageView page={payload as any} paths={paths} />;
	} catch (error) {
		if (isWebpointError(error) && error.isNotFound) notFound();
		if (isWebpointError(error) && error.isPreviewExpired) redirect("/api/exit-preview");
		throw error;
	}
}
