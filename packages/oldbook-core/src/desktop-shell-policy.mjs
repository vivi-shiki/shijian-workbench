export function makeDesktopPaths({ appData, documents, version }) {
  if (!appData || !documents || !version) throw new Error("Desktop locations and version are required");
  const normalizedData = appData.replaceAll("\\", "/").replace(/\/$/, "");
  const normalizedDocuments = documents.replaceAll("\\", "/").replace(/\/$/, "");
  return { projects: `${normalizedDocuments}/诗笺项目`, settings: `${normalizedData}/settings.enc`,
    logs: `${normalizedData}/logs`, backups: `${normalizedDocuments}/诗笺备份` };
}

export function createApiAccessPolicy({ token, origin }) {
  if (!token || !origin) throw new Error("Desktop session token and origin are required");
  return { authorize({ origin: requestOrigin, headers = {}, pathname, method }) {
    if (requestOrigin !== origin || headers["x-oldbook-session"] !== token) return false;
    if (pathname.startsWith("/api/")) return ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method);
    if (method !== "GET") return false;
    const segments = pathname.split("/");
    if (segments.some(segment => segment === ".." || segment === "." || /%2e/i.test(segment))) return false;
    return /^\/data\/projects\/[a-z0-9][a-z0-9-]*\/pages\/[a-z0-9][a-z0-9._-]*\.(png|jpe?g|webp|bmp|tiff?)$/i.test(pathname);
  } };
}

export function sanitizeDiagnostics(input) {
  const secretValues = Object.entries(input || {}).filter(([key, value]) =>
    /secret|token|key|password/i.test(key) && typeof value === "string" && value).map(([, value]) => value);
  const output = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (/secret|token|key|password|page_text|source_path|content|image|ocr|document/i.test(key) && key !== "error") continue;
    if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue;
    let text = String(value);
    for (const secret of secretValues) text = text.replaceAll(secret, "[REDACTED]");
    text = text.replace(/Bearer\s+[^\s;]+/gi, "Bearer [REDACTED]")
      .replace(/[A-Za-z]:[\\/](?:[^\s;]+[\\/])*[^\s;]+/g, "[LOCAL PATH]");
    output[key] = text;
  }
  return output;
}
