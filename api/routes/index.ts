import { createSafeRouteHandler } from './_safe-routing.mjs';

const handlePost = createSafeRouteHandler();

export async function POST(request: Request): Promise<Response> {
  return handlePost(request);
}
