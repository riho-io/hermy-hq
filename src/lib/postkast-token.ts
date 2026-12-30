import { createHmac } from "crypto";

export const TOKEN_TTL_S = 300;

/** Signed pass for the Argo server's Postkast API; app/auth.py hq_token_valid in the hermes repo checks it. */
export function postkastToken(secret: string, nowMs = Date.now()): { token: string; expires: number } {
  if (secret.length < 32) throw new Error("KESKUS_HQ_SECRET too short");
  const expires = Math.floor(nowMs / 1000) + TOKEN_TTL_S;
  return { token: `${expires}.${createHmac("sha256", secret).update(`postkast:${expires}`).digest("hex")}`, expires };
}
