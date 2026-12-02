import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * R9: X-Signature = HMAC-SHA256 (hex chữ thường) của raw body, khoá là secret.
 * Thiếu header, thiếu secret hoặc sai chữ ký đều trả false. So sánh thời gian hằng.
 */
export function isValidSignature(
  raw: Buffer,
  header: string | undefined,
  secret: string | undefined,
): boolean {
  if (!header || !secret) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'))
  const given = Buffer.from(header)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
