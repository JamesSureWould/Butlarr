const API_KEY_PATTERNS: RegExp[] = [
  /(X-Api-Key['"]?\s*[:=]\s*['"]?)([A-Za-z0-9_-]{6,})/gi,
  /(apikey=)([A-Za-z0-9_-]{6,})/gi,
];

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '100.100.100.200',
]);

export function maskApiKey(apiKey: string | null | undefined): string {
  if (!apiKey) {
    return '****';
  }
  const cleaned = apiKey.trim();
  if (cleaned.length <= 4) {
    return '****';
  }
  const maskLength = Math.min(12, cleaned.length - 4);
  return `${'*'.repeat(maskLength)}${cleaned.slice(-4)}`;
}

export function redactSecrets(text: string, knownSecrets: Iterable<string>): string {
  let result = text;
  for (const secret of knownSecrets) {
    if (secret.length >= 6 && result.includes(secret)) {
      result = result.split(secret).join(maskApiKey(secret));
    }
  }
  for (const pattern of API_KEY_PATTERNS) {
    result = result.replace(
      pattern,
      (_match, prefix: string, secretValue: string) =>
        `${prefix}${maskApiKey(secretValue)}`,
    );
  }
  return result;
}

export function validateArrUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Base URL is required');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL must be a valid http:// or https:// URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL must use http:// or https://');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Base URL must not contain embedded credentials');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    throw new Error('Base URL must include a hostname');
  }

  if (
    BLOCKED_METADATA_HOSTS.has(host) ||
    host.startsWith('169.254.') ||
    host.startsWith('fe80:')
  ) {
    throw new Error('Cloud metadata and link-local hosts are not allowed');
  }

  return trimmed;
}
