/** Minimal Vercel req/res doubles for calling serverless handlers directly. */
import type { VercelRequest, VercelResponse } from '@vercel/node';

export interface CapturedResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  json<T = Record<string, unknown>>(): T;
}

export function mockReq(body: unknown, method = 'POST'): VercelRequest {
  return { method, body } as unknown as VercelRequest;
}

export function mockRes(): VercelResponse & CapturedResponse {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '',
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader(k: string, v: string) {
      res.headers[k] = v;
      return res;
    },
    send(b: string) {
      res.body = b;
      return res;
    },
    json<T>() {
      return JSON.parse(res.body) as T;
    },
  };
  return res as unknown as VercelResponse & CapturedResponse;
}

type Handler = (req: VercelRequest, res: VercelResponse) => Promise<void>;

export async function call<T = Record<string, unknown>>(
  handler: Handler,
  body: unknown,
  method = 'POST',
): Promise<{ status: number; json: T }> {
  const res = mockRes();
  await handler(mockReq(body, method), res);
  return { status: res.statusCode, json: res.json<T>() };
}
