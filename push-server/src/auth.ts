const project = "demo-segodnya-preview";
const jwksAddress = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
let cachedJwks: { at: number; keys: (JsonWebKey & { kid?: string })[] } | null = null;

export async function verifyFirebaseToken(token: string, fetcher: typeof fetch = fetch, now = Date.now()): Promise<string> {
  if (token.length > 12000) throw new Error("Invalid token");
  const pieces = token.split("."); if (pieces.length !== 3) throw new Error("Invalid token");
  const header = JSON.parse(new TextDecoder().decode(decode(pieces[0]))) as { alg?: string; kid?: string };
  const payload = JSON.parse(new TextDecoder().decode(decode(pieces[1]))) as { aud?: string; iss?: string; sub?: string; exp?: number; iat?: number };
  if (header.alg !== "RS256" || !header.kid || payload.aud !== project || payload.iss !== `https://securetoken.google.com/${project}` || !payload.sub || payload.sub.length > 128 || Number(payload.exp) * 1000 <= now || Number(payload.iat) * 1000 > now + 60000 || !Number.isFinite(payload.exp) || !Number.isFinite(payload.iat)) throw new Error("Invalid token claims");
  if (!cachedJwks || now - cachedJwks.at > 900000 || !cachedJwks.keys.some((key) => key.kid === header.kid)) {
    const response = await fetcher(jwksAddress); if (!response.ok) throw new Error("Unable to obtain verification keys");
    cachedJwks = { at: now, keys: (await response.json() as { keys: (JsonWebKey & { kid?: string })[] }).keys };
  }
  const jwk = cachedJwks.keys.find((key) => key.kid === header.kid); if (!jwk) throw new Error("Unknown token key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decode(pieces[2]).buffer, new TextEncoder().encode(`${pieces[0]}.${pieces[1]}`));
  if (!valid) throw new Error("Invalid token signature"); return payload.sub;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
let cachedOAuth: { token: string; until: number } | null = null;
export async function databaseReaderToken(secret: string): Promise<string> {
  if (cachedOAuth && cachedOAuth.until > Date.now() + 60000) return cachedOAuth.token;
  const account = JSON.parse(secret) as { project_id: string; client_email: string; private_key: string };
  if (account.project_id !== project || !account.client_email.endsWith(`@${project}.iam.gserviceaccount.com`)) throw new Error("Wrong service identity");
  const encoded = account.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
  const key = await crypto.subtle.importKey("pkcs8", decode(encoded).buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const body = base64url(new TextEncoder().encode(JSON.stringify({ iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
  const signed = `${header}.${body}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signed));
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${signed}.${base64url(new Uint8Array(signature))}` }) });
  if (!response.ok) throw new Error("Reader identity unavailable");
  const result = await response.json() as { access_token: string; expires_in: number };
  cachedOAuth = { token: result.access_token, until: Date.now() + result.expires_in * 1000 }; return result.access_token;
}
