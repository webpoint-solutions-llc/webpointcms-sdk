import type { NextConfig } from "next";

const editor = process.env.NEXT_PUBLIC_EDITOR_ORIGIN ?? "";

const config: NextConfig = {
	// The builder's live pane frames /preview; allow only the CMS editor to do that.
	async headers() {
		return [
			{ source: "/preview", headers: [{ key: "Content-Security-Policy", value: `frame-ancestors 'self' ${editor}` }] },
		];
	},
};
export default config;
