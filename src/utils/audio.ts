export function getSampleRateFromMime(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (!match) return 24000;
  const rate = Number(match[1]);
  return Number.isFinite(rate) ? rate : 24000;
}

export function ensureBase64(input: unknown): string {
  if (typeof input !== 'string' || input.length === 0) {
    throw new Error('Invalid base64 audio payload');
  }
  return input;
}
