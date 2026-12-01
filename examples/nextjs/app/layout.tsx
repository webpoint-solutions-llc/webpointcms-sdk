import type { ReactNode } from "react";
import { PreviewBar } from "@/components/PreviewBar";
import { getCms } from "@/lib/cms";
import "./style.css";

export const metadata = { title: "Acme · WebpointCMS example" };

export default async function Layout({ children }: { children: ReactNode }) {
	const { client, previewEnded } = await getCms();
	return (
		<html lang="en">
			<body>
				{client.isPreview && <PreviewBar />}
				{previewEnded && <PreviewBar ended />}
				<nav>
					<a href="/">Home</a> <a href="/about">About</a> <a href="/blog">Blog</a>
				</nav>
				<main>{children}</main>
			</body>
		</html>
	);
}
