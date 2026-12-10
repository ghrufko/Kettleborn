/**
 * Cloud Save P10 — account deletion, the request logic (no imports, so it
 * runs unchanged under Deno in the Edge Function and under Node in tests).
 *
 * A signed-in player may delete exactly ONE account: their own. The user id
 * comes only from verifying the caller's own access token, never from the
 * request body. Deleting the auth user cascades to every synced row
 * (all sync_* tables reference auth.users ON DELETE CASCADE).
 */
export interface DeleteAccountDeps {
  /** Verifies an access token and returns its user id, or null if invalid/expired. */
  getUserIdFromToken(token: string): Promise<string | null>;
  /** Deletes the auth user (server-side privilege; never available to clients). */
  deleteUser(userId: string): Promise<{ error: string | null }>;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

export async function handleDeleteAccount(request: Request, deps: DeleteAccountDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return json(401, { error: 'not_signed_in' });

  const userId = await deps.getUserIdFromToken(match[1].trim());
  if (!userId) return json(401, { error: 'not_signed_in' });

  const { error } = await deps.deleteUser(userId);
  if (error) return json(500, { error: 'delete_failed' });
  return json(200, { deleted: true });
}

/**
 * The function's server keys are missing or invalid (see keys.ts): refuse
 * every request without touching any account. The response never says
 * which key or why — that goes only to the function's own log.
 */
export function handleUnavailable(request: Request): Response {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  return json(503, { error: 'unavailable' });
}
