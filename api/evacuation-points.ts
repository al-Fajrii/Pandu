import {
  createGetEvacuationPointsHandler,
  createPostEvacuationPointsHandler,
} from './routes/_safe-routing.mjs';

const handleGet = createGetEvacuationPointsHandler();
const handlePost = createPostEvacuationPointsHandler();

export async function GET(request: Request): Promise<Response> {
  return handleGet(request);
}

export async function POST(request: Request): Promise<Response> {
  return handlePost(request);
}
