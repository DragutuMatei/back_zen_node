/**
 * Scoate ID token-ul din header-ul Authorization.
 *
 * Versiunea 16 a aplicatiei trimite, dintr-o greseala de escape, un `\` in fata
 * tokenului. Il ignoram: un 401 ar face acele versiuni sa delogheze utilizatorul.
 */
export function bearerToken(req) {
  const header = String(req.headers?.authorization || "");
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim().replace(/^\\+/, "");
  return !token || token === "null" || token === "undefined" ? null : token;
}
