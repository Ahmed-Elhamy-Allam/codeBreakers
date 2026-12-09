/**
 * Fetch an Ably token request from our serverless endpoint, with errors a
 * human can act on. Plain `vite` can't run /api functions; when the dev
 * proxy is off (or the deployment is down) this used to fail silently and
 * leave the player on "Connecting…" forever while Ably retried in a loop.
 */
import type * as Ably from 'ably';

export class ServerUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ServerUnreachableError';
  }
}

export function explainAuthFailure(status: number): string {
  if (status === 404) {
    return import.meta.env.DEV
      ? "Can't reach the game server: /api isn't running. Use `npm run dev` (proxies to the deployed API), `npm run dev:vercel`, or `npm run dev:offline`."
      : "Can't reach the game server (404). Please try again later.";
  }
  if (status === 500) return 'The game server is misconfigured (missing Ably key?). Ask the host to check it.';
  if (status === 0) return "Can't reach the game server. Check your internet connection.";
  return `The game server refused to connect us (${status}).`;
}

export async function fetchAblyToken(body: { clientId: string; roomCode?: string }): Promise<Ably.TokenRequest> {
  let res: Response;
  try {
    res = await fetch('/api/auth-ably', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ServerUnreachableError(explainAuthFailure(0));
  }
  if (!res.ok) throw new ServerUnreachableError(explainAuthFailure(res.status));
  return (await res.json()) as Ably.TokenRequest;
}
