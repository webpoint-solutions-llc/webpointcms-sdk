"use client";

import { useEffect, useState } from "react";

/** The "Previewing drafts" bar, hidden inside the builder's live pane (it has its own frame). */
export function PreviewBar({ ended }: { ended?: boolean }) {
	const [framed, setFramed] = useState(false);
	useEffect(() => setFramed(window.top !== window), []);
	if (framed) return null;
	return ended ? (
		<div className="preview-bar ended">
			Your preview ended. <a href="/api/exit-preview">Back to the live site</a>
		</div>
	) : (
		<div className="preview-bar" data-testid="preview-bar">
			Previewing drafts · <a href="/api/exit-preview">Exit preview</a>
		</div>
	);
}
