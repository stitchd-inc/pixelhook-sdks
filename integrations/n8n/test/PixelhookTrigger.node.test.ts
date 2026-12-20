import type { IDataObject, IWebhookFunctions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { PixelhookTrigger } from '../nodes/PixelhookTrigger/PixelhookTrigger.node';
import { signPayload, verifySignature } from '../nodes/PixelhookTrigger/signature';

const secret = 'whsec_test';
const body = { event: 'capture.completed', id: 'cap_1', jobId: 'cap_1', status: 'completed' };
const raw = JSON.stringify(body);
const nowMs = 1_700_000_000_000;
const ts = String(nowMs / 1000);

describe('verifySignature', () => {
	it('accepts a valid signature', () => {
		expect(verifySignature(raw, signPayload(raw, secret, ts), ts, secret, { now: nowMs })).toEqual({
			valid: true,
		});
		expect(
			verifySignature(
				Buffer.from(raw),
				signPayload(raw, secret, ts).toUpperCase().replace('SHA256=', 'sha256='),
				ts,
				secret,
				{
					now: nowMs + 299_000,
				},
			).valid,
		).toBe(true);
	});

	it('rejects a wrong signature, secret or body', () => {
		const signature = signPayload(raw, secret, ts);
		expect(verifySignature(raw, signature, ts, 'other', { now: nowMs }).valid).toBe(false);
		expect(verifySignature(`${raw} `, signature, ts, secret, { now: nowMs }).valid).toBe(false);
		expect(
			verifySignature(raw, signature, String(Number(ts) + 1), secret, { now: nowMs }).valid,
		).toBe(false);
		expect(verifySignature(raw, 'sha256=abc', ts, secret, { now: nowMs })).toEqual({
			valid: false,
			reason: 'Missing or malformed signature',
		});
		expect(verifySignature(raw, undefined, ts, secret, { now: nowMs }).valid).toBe(false);
		expect(verifySignature(raw, signature, undefined, secret, { now: nowMs }).valid).toBe(false);
		expect(verifySignature(raw, signature, ts, '', { now: nowMs }).valid).toBe(false);
	});

	it('rejects stale and future timestamps', () => {
		const signature = signPayload(raw, secret, ts);
		expect(verifySignature(raw, signature, ts, secret, { now: nowMs + 301_000 })).toEqual({
			valid: false,
			reason: 'Timestamp is outside the allowed tolerance',
		});
		expect(verifySignature(raw, signature, ts, secret, { now: nowMs - 301_000 }).valid).toBe(false);
		expect(
			verifySignature(raw, signature, ts, secret, { now: nowMs + 500_000, toleranceSeconds: 600 })
				.valid,
		).toBe(true);
	});
});

function webhookContext(options: {
	headers: IDataObject;
	params?: IDataObject;
	rawBody?: Buffer;
	payload?: IDataObject;
}) {
	const response = { status: vi.fn(), json: vi.fn() };
	response.status.mockReturnValue(response);
	const payload = options.payload ?? body;
	const request: IDataObject = { rawBody: options.rawBody };
	if (!options.rawBody) {
		request.readRawBody = vi.fn(async () => {
			request.rawBody = Buffer.from(JSON.stringify(payload));
		});
	}
	const params: IDataObject = { secret, events: [], options: {}, ...options.params };
	const context = {
		getRequestObject: () => request,
		getResponseObject: () => response,
		getHeaderData: () => options.headers,
		getBodyData: () => payload,
		getNodeParameter: (name: string, fallback?: unknown) =>
			name in params ? params[name] : fallback,
	};
	return { context: context as unknown as IWebhookFunctions, response, request };
}

function signedHeaders(rawBody: string, timestamp = String(Math.floor(Date.now() / 1000))) {
	return {
		'x-pixelhook-signature-v2': signPayload(rawBody, secret, timestamp),
		'x-pixelhook-timestamp': timestamp,
		'x-pixelhook-event': 'capture.completed',
	};
}

describe('PixelhookTrigger.webhook', () => {
	const trigger = new PixelhookTrigger();

	it('emits the parsed body for a valid delivery', async () => {
		const { context } = webhookContext({ headers: signedHeaders(raw), rawBody: Buffer.from(raw) });
		expect(await trigger.webhook.call(context)).toEqual({ workflowData: [[{ json: body }]] });
	});

	it('reads the raw body when n8n has not buffered it yet', async () => {
		const { context, request } = webhookContext({ headers: signedHeaders(raw) });
		expect(await trigger.webhook.call(context)).toEqual({ workflowData: [[{ json: body }]] });
		expect(request.readRawBody).toHaveBeenCalled();
	});

	it('responds 401 to an invalid signature', async () => {
		const headers = {
			...signedHeaders(raw),
			'x-pixelhook-signature-v2': `sha256=${'0'.repeat(64)}`,
		};
		const { context, response } = webhookContext({ headers, rawBody: Buffer.from(raw) });
		expect(await trigger.webhook.call(context)).toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(401);
		expect(response.json).toHaveBeenCalledWith({
			error: { code: 'INVALID_SIGNATURE', message: 'Signature does not match' },
		});
	});

	it('responds 401 to a stale timestamp', async () => {
		const old = String(Math.floor(Date.now() / 1000) - 3600);
		const { context, response } = webhookContext({
			headers: signedHeaders(raw, old),
			rawBody: Buffer.from(raw),
		});
		expect(await trigger.webhook.call(context)).toEqual({ noWebhookResponse: true });
		expect(response.status).toHaveBeenCalledWith(401);
	});

	it('ignores events that are not selected', async () => {
		const { context } = webhookContext({
			headers: signedHeaders(raw),
			rawBody: Buffer.from(raw),
			params: { events: ['audit.completed'] },
		});
		expect(await trigger.webhook.call(context)).toEqual({
			webhookResponse: { received: true, ignored: true },
		});
	});

	it('has no-op webhook lifecycle methods (no subscription API)', async () => {
		const methods = trigger.webhookMethods.default;
		const ctx = {} as never;
		expect(await methods.checkExists.call(ctx)).toBe(true);
		expect(await methods.create.call(ctx)).toBe(true);
		expect(await methods.delete.call(ctx)).toBe(true);
	});
});
