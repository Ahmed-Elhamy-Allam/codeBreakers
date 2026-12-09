/**
 * POST /api/hint
 * Returns a clue derived from the secret (math or position, never a digit),
 * or with kind 'xray' reveals one digit (the X-Ray power-up). Point/time
 * cost is enforced client+store side.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sendJson, badRequest, methodNotAllowed, serverError, readBody } from './_lib/http.js';
import { buildHint, buildReveal } from './_lib/codegen.js';
import { getSecretCode } from './_lib/kv.js';
import type { HintRequest } from '../src/types/game.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') return methodNotAllowed(res);

  const body = readBody<Partial<HintRequest>>(req);
  const { roomCode, playerId, round, kind, previous, known } = body;

  if (!roomCode || !playerId || round == null) {
    return badRequest(res, 'roomCode, playerId and round are required');
  }

  try {
    const stored = await getSecretCode(roomCode, round, playerId);
    if (!stored) return badRequest(res, 'No active code for this player/round');
    if (kind === 'xray') {
      const knownPos = Array.isArray(known) ? known.filter((p) => Number.isInteger(p)) : [];
      const { hint, position } = buildReveal(stored.digits, knownPos);
      return sendJson(res, 200, { ok: true, hint, position });
    }
    const seen = Array.isArray(previous) ? previous.filter((h) => typeof h === 'string') : [];
    sendJson(res, 200, { ok: true, hint: buildHint(stored.digits, Math.random, seen) });
  } catch (err) {
    serverError(res, `Failed to build hint: ${(err as Error).message}`);
  }
}
