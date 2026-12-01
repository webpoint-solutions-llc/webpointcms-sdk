import { PageView } from "@/components/PageView";
import { cms, pagePaths } from "@/lib/cms";

// The builder's live pane: one entry by its preview token, updated on every keystroke.
export default async function Preview({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
	const { token } = await searchParams;
	if (!token) return <p>Missing preview token.</p>;
	const [{ payload }, paths] = await Promise.all([cms.getPreview(token), pagePaths(cms)]);
	return <PageView page={payload as any} paths={paths} live />;
}
