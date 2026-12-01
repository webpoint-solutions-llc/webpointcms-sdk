import { handlePreviewEntry } from "@webpointcms/client";
import { cms, previewSecret } from "@/lib/cms";

export const GET = (request: Request) => handlePreviewEntry(request, { client: cms, secret: previewSecret });
