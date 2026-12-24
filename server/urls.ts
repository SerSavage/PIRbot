const CREDENTIAL_PARAMS = ["key", "token", "access_token", "client_secret"];

export function stripCredentialParams(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw);
    for (const param of CREDENTIAL_PARAMS) {
      url.searchParams.delete(param);
    }
    return url.toString();
  } catch {
    return raw.replace(/([?&](?:key|token|access_token|client_secret)=)[^&]*/gi, "");
  }
}

const ALLOWED_MEDIA_HOSTS = new Set([
  "trello.com",
  "www.trello.com",
  "api.trello.com",
  "trello-attachments.s3.amazonaws.com",
]);

export function isAllowedTrelloMediaUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") {
      return false;
    }
    const host = url.hostname.toLowerCase();
    if (ALLOWED_MEDIA_HOSTS.has(host)) {
      return true;
    }
    return host.endsWith(".trello.com") || host.endsWith(".trellocdn.com");
  } catch {
    return false;
  }
}

export function toClientMediaPath(raw: string | null): string | null {
  const cleaned = stripCredentialParams(raw);
  if (!cleaned || !isAllowedTrelloMediaUrl(cleaned)) {
    return null;
  }
  return `/api/media?src=${encodeURIComponent(cleaned)}`;
}

export function withServerTrelloAuth(raw: string, key: string, token: string): string {
  const url = new URL(raw);
  if (key && token) {
    url.searchParams.set("key", key);
    url.searchParams.set("token", token);
  }
  return url.toString();
}
