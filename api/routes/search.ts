import { createRouteSearchHandler } from './_safe-routing.mjs';

const handlePost = createRouteSearchHandler();

export async function POST(request: Request): Promise<Response> {
  return handlePost(request);
}
