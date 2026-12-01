import { getIncluded, isWebpointError } from "@webpointcms/client";
import { notFound } from "next/navigation";
import { RichTextBlock } from "@/components/RichTextBlock";
import { getCms } from "@/lib/cms";

export default async function Post({ params }: { params: Promise<{ slug: string }> }) {
	const { slug } = await params;
	const { client } = await getCms();
	try {
		const { payload } = await client.getBySlug("blog_post", slug, { include: ["author"] });
		const author = getIncluded<{ name: string }>(payload, "author");
		return (
			<article>
				<h1>{String(payload.data.title)}</h1>
				{author && <p className="byline">By {author.data.name}</p>}
				<RichTextBlock value={payload.data.content as any} />
			</article>
		);
	} catch (error) {
		if (isWebpointError(error) && error.isNotFound) notFound();
		throw error;
	}
}
