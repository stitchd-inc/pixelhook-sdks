import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-pixelhook-signature-v2';
export const TIMESTAMP_HEADER = 'x-pixelhook-timestamp';
export const EVENT_HEADER = 'x-pixelhook-event';
export const DEFAULT_TOLERANCE_SECONDS = 300;

export type VerifyResult = { valid: true } | { valid: false; reason: string };

export interface VerifyOptions {
	toleranceSeconds?: number;
	/** Current time in milliseconds; for tests. */
	now?: number;
}

/**
 * Verifies `X-Pixelhook-Signature-V2: sha256=<hex>`, an HMAC-SHA256 of `"<timestamp>.<raw body>"`
 * keyed with the webhook secret, and checks that `X-Pixelhook-Timestamp` is within the tolerance.
 */
export function verifySignature(
	rawBody: Buffer | string,
	signature: string | undefined,
	timestamp: string | undefined,
	secret: string,
	options: VerifyOptions = {},
): VerifyResult {
	if (!secret) return { valid: false, reason: 'No webhook secret is set on the node' };
	const ts = (timestamp ?? '').trim();
	if (!/^\d{1,12}$/.test(ts)) return { valid: false, reason: 'Missing or malformed timestamp' };

	const header = (signature ?? '').trim();
	const match = /^sha256=([0-9a-f]{64})$/i.exec(header);
	if (!match) return { valid: false, reason: 'Missing or malformed signature' };

	const expected = createHmac('sha256', secret)
		.update(`${ts}.`)
		.update(typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody)
		.digest();
	if (!timingSafeEqual(expected, Buffer.from(match[1], 'hex'))) {
		return { valid: false, reason: 'Signature does not match' };
	}

	const tolerance = options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
	const now = options.now ?? Date.now();
	if (tolerance > 0 && Math.abs(now - Number(ts) * 1000) > tolerance * 1000) {
		return { valid: false, reason: 'Timestamp is outside the allowed tolerance' };
	}
	return { valid: true };
}

/** Signs a body the way Pixelhook does; used by tests and handy for manual testing. */
export function signPayload(rawBody: string, secret: string, timestamp: number | string): string {
	const hex = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
	return `sha256=${hex}`;
}
