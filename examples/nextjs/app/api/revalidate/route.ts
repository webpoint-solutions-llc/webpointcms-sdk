import { handleWebhook } from "@webpointcms/client";
import { revalidateTag } from "next/cache";

export const POST = (request: Request) =>
	handleWebhook(request, {
		secret: process.env.WPCMS_WEBHOOK_SECRET!,
		onEvent: () => revalidateTag("webpointcms", "max"),
	});
