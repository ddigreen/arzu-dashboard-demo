import { env } from 'cloudflare:workers';
import { handleRequest } from '@/lib/arzu/api.mjs';
export const GET = (request: Request) => handleRequest(request, env);
export const POST = (request: Request) => handleRequest(request, env);
export const DELETE = (request: Request) => handleRequest(request, env);
