/**
 * POST /api/create-code
 * Generates a secret code for a player for the given round and stores it in
 * KV (or one code shared by several players, via `playerIds`). Returns only
 * the code LENGTH to the client — never the digits.
 */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sendJson, badRequest, methodNotAllowed, serverError, readBody } from './_lib/http.js';
import { generateCode } from './_lib/codegen.js';
import { storeSecretCode } from './_lib/kv.js';
import type { CreateCodeRequest } from '../src/types/game.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== 'POST') return methodNotAllowed(res);

  const body = readBody<Partial<CreateCodeRequest>>(req);
  const { roomCode, playerId, playerIds, codeLength, hardMode, round, lockCorrect } = body;

  if (!roomCode || !playerId || round == null) {
    return badRequest(res, 'roomCode, playerId and round are required');
  }
  const len = codeLength ?? 4;
  if (!Number.isInteger(len) || len < 3 || len > 8) {
    return badRequest(res, 'codeLength must be an integer between 3 and 8');
  }

  // Shared codes (Relay / Boss Vault / sudden death): one code, many holders.
  let holders = [playerId];
  if (playerIds !== undefined) {
    if (
      !Array.isArray(playerIds) ||
      playerIds.length === 0 ||
      playerIds.length > 64 ||
      !playerIds.every((id) => typeof id === 'string' && id.length > 0) ||
      !playerIds.includes(playerId)
    ) {
      return badRequest(res, 'playerIds must be a list of player ids that includes playerId');
    }
    holders = [...new Set(playerIds)];
  }

  try {
    const digits = generateCode(len, Boolean(hardMode));
    await Promise.all(
      holders.map((id) =>
        storeSecretCode(roomCode, round, id, {
          digits,
          hardMode: Boolean(hardMode),
          lockCorrect: Boolean(lockCorrect),
        }),
      ),
    );
    sendJson(res, 200, { ok: true, codeLength: len });
  } catch (err) {
    serverError(res, `Failed to create code: ${(err as Error).message}`);
  }
}
