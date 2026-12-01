"use client";

import { isExternalHref, type LinkValue, linkHref } from "@webpointcms/client";
import { RichText, type SliceComponentProps, SliceZone, useLivePreview } from "@webpointcms/react";
import { createContext, useContext } from "react";

// The site's own section components: all the design lives here, none in the CMS.

type Page = { id: string; slug?: string; data: { title?: string; sections?: any[] } };

const Paths = createContext<Record<string, string>>({});

function Button({ slice }: SliceComponentProps) {
	const paths = useContext(Paths);
	const data = slice.data as { label: string; to: LinkValue };
	const href = linkHref(data.to, { pagePath: (id) => paths[id] });
	if (!href) return <span className="button disabled">{data.label}</span>;
	return (
		<a
			className="button"
			href={href}
			{...(isExternalHref(href) && !href.startsWith("mailto:") ? { target: "_blank", rel: "noopener" } : {})}
		>
			{data.label}
		</a>
	);
}
const Buttons = ({ value }: { value: unknown }) => (
	<div className="buttons">
		<SliceZone slices={value as any[]} components={{ button: Button }} />
	</div>
);

const sections = {
	page_header: ({ slice: { data } }: SliceComponentProps<any>) => (
		<header className="hero">
			<h1>{data.title}</h1>
			{data.text && <p>{data.text}</p>}
			<Buttons value={data.buttons} />
		</header>
	),
	text: ({ slice: { data } }: SliceComponentProps<any>) => (
		<section className="text">
			{data.title && <h2>{data.title}</h2>}
			<RichText value={data.text} />
		</section>
	),
	faq: ({ slice: { data } }: SliceComponentProps<any>) => (
		<section className="faq" id="faq">
			<h2>{data.title}</h2>
			<SliceZone
				slices={data.items}
				components={{
					item: ({ slice: { data: item } }: SliceComponentProps<any>) => (
						<details>
							<summary>{item.question}</summary>
							<p>{item.answer}</p>
						</details>
					),
				}}
			/>
		</section>
	),
	call_to_action: ({ slice: { data } }: SliceComponentProps<any>) => (
		<section className="cta">
			<h2>{data.title}</h2>
			<Buttons value={data.buttons} />
		</section>
	),
};

const Unknown = ({ slice }: SliceComponentProps) => (
	<p className="unknown">No component for “{slice.type}” sections yet.</p>
);

export function PageView({ page, paths, live }: { page: Page; paths: Record<string, string>; live?: boolean }) {
	// In the builder's live pane, the editor sends each keystroke's draft here.
	const current = useLivePreview(
		page as any,
		live ? (process.env.NEXT_PUBLIC_EDITOR_ORIGIN ?? "") : "http://invalid.local",
	) as Page;
	return (
		<Paths.Provider value={paths}>
			<SliceZone
				slices={(current.data.sections ?? []) as any[]}
				components={sections}
				fallback={live ? Unknown : undefined}
			/>
		</Paths.Provider>
	);
}
