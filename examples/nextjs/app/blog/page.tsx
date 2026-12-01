import { getCms } from "@/lib/cms";

export default async function Blog() {
	const { client } = await getCms();
	const { payload } = await client.getByType("blog_post", { sort: "-published_at" });
	return (
		<section>
			<h1>Blog</h1>
			{payload.length === 0 ? (
				<p data-testid="no-posts">No posts yet.</p>
			) : (
				<ul>
					{payload.map((post) => (
						<li key={post.id}>
							<a href={`/blog/${post.slug}`}>{String(post.data.title)}</a>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
