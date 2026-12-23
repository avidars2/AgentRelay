// A heuristic for well-known shapes, including those the commit check of this
// repository knows: PEM private keys, sk- and rk- keys, GitHub and Slack tokens,
// AWS key ids, Google API keys, Bearer tokens, JWTs and quoted values of 12 or
// more characters after password, api key or access token, where the key may be
// quoted too, as in JSON. A sent text that matches is refused before it is stored or sent. Text that arrives is masked
// before it is stored. Anything else passes and is stored as it is: unquoted or
// short passwords, JSON inside a JSON string, AWS secret keys, Basic
// authorization, hex tokens and split tokens. It does not prove that a stored text holds no credential.
const credentials = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|rk)-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(?:password|api[_-]?key|access[_-]?token)["']?\s*[:=]\s*["'][^"']{12,}["']/gi
];

export function redact(text: string) {
  return credentials.reduce((clean, shape) => clean.replace(shape, "[redacted]"), text);
}

export function hasCredential(text: string) {
  return redact(text) !== text;
}
