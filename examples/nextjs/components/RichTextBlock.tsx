"use client";

import { RichText, type RichTextValue } from "@webpointcms/react";

/** Rich text from the CMS as real elements (no HTML strings). */
export function RichTextBlock({ value }: { value: RichTextValue }) {
	return (
		<div className="rich-text">
			<RichText value={value} />
		</div>
	);
}
