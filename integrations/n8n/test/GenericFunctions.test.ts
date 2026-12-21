import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import {
	artifactKindForFormats,
	asNodeError,
	buildCaptureBody,
	buildRequestOptions,
	CLIENT_ID,
	fileNameFor,
	parseJsonObject,
	PACKAGE_VERSION,
	pollUntil,
	isTerminal,
	retryAfterMs,
	toNodeApiError,
} from '../nodes/Pixelhook/GenericFunctions';
import pkg from '../package.json';
import { testNode } from './helpers';

describe('buildRequestOptions', () => {
	it('joins the base URL and path and sends the client header', () => {
		const options = buildRequestOptions('https://pixelhook.test//', {
			method: 'GET',
			path: '/api/v1/flows',
		});
		expect(options.url).toBe('https://pixelhook.test/api/v1/flows');
		expect(options.headers).toEqual({
			'X-Pixelhook-Client': `pixelhook-n8n/${PACKAGE_VERSION}`,
			Accept: 'application/json',
		});
		expect(options.json).toBe(true);
		expect(options.returnFullResponse).toBe(true);
		expect(options.ignoreHttpStatusErrors).toBe(true);
		expect(options.qs).toBeUndefined();
	});

	it('defaults to https://pixelhook.dev', () => {
		expect(buildRequestOptions('', { method: 'GET', path: '/x' }).url).toBe(
			'https://pixelhook.dev/x',
		);
		expect(buildRequestOptions(undefined, { method: 'GET', path: '/x' }).url).toBe(
			'https://pixelhook.dev/x',
		);
	});

	it('adds the idempotency key, JSON body and non-empty query values', () => {
		const options = buildRequestOptions('https://pixelhook.test', {
			method: 'POST',
			path: '/api/v1/captures',
			body: { url: 'https://example.com' },
			qs: { limit: 10, status: undefined, cursor: '' },
			idempotencyKey: 'key-1',
		});
		expect(options.method).toBe('POST');
		expect(options.body).toEqual({ url: 'https://example.com' });
		expect(options.qs).toEqual({ limit: 10 });
		expect((options.headers as Record<string, string>)['Idempotency-Key']).toBe('key-1');
	});

	it('requests binary bodies as array buffers', () => {
		const options = buildRequestOptions('https://pixelhook.test', {
			method: 'GET',
			path: '/api/v1/captures/cap_1/artifact',
			qs: { kind: 'pdf' },
			binary: true,
		});
		expect(options.encoding).toBe('arraybuffer');
		expect(options.json).toBeUndefined();
		expect(options.qs).toEqual({ kind: 'pdf' });
	});

	it('keeps the client version in sync with package.json', () => {
		expect(PACKAGE_VERSION).toBe(pkg.version);
		expect(CLIENT_ID).toBe(`pixelhook-n8n/${pkg.version}`);
	});
});

describe('buildCaptureBody', () => {
	it('merges additional options, with explicit fields winning', () => {
		const body = buildCaptureBody({
			source: 'url',
			url: 'https://example.com',
			html: '<p>ignored</p>',
			formats: ['png', 'markdown'],
			deviceProfile: 'iphone_15_pro',
			fullPage: true,
			waitForSelector: '#app',
			blockAdsAndBanners: true,
			colorScheme: 'dark',
			preset: 'docs',
			stealth: 'auto',
			proxyMode: 'always',
			proxyCountry: 'de',
			additional: { waitMs: 2000, fullPage: false, html: '<p>x</p>', stealth: 'off' },
		});
		expect(body).toEqual({
			url: 'https://example.com',
			formats: ['png', 'markdown'],
			deviceProfile: 'iphone_15_pro',
			fullPage: true,
			waitForSelector: '#app',
			blockAdsAndBanners: true,
			colorScheme: 'dark',
			preset: 'docs',
			stealth: 'auto',
			proxyMode: 'always',
			proxyCountry: 'de',
			waitMs: 2000,
		});
	});

	it('captures HTML and defaults to PNG', () => {
		const body = buildCaptureBody({ source: 'html', html: '<h1>Hi</h1>', formats: [] });
		expect(body).toEqual({ html: '<h1>Hi</h1>', formats: ['png'] });
	});

	it('rejects bad input', () => {
		expect(() => buildCaptureBody({ source: 'url', formats: ['png'] })).toThrow('URL is required');
		expect(() => buildCaptureBody({ source: 'html', formats: ['png'] })).toThrow(
			'HTML is required',
		);
		expect(() =>
			buildCaptureBody({ source: 'url', url: 'https://a.b', formats: ['png', 'webp'] }),
		).toThrow('at most one image format');
		expect(() =>
			buildCaptureBody({ source: 'url', url: 'https://a.b', formats: ['json'] }),
		).toThrow('extractSelectors');
		expect(
			buildCaptureBody({
				source: 'url',
				url: 'https://a.b',
				formats: ['json'],
				additional: { extractSelectors: { title: 'h1' } },
			}).extractSelectors,
		).toEqual({ title: 'h1' });
	});
});

describe('small helpers', () => {
	it('picks the artifact to download', () => {
		expect(artifactKindForFormats(['markdown', 'jpeg'])).toBeNull();
		expect(artifactKindForFormats(['pdf', 'text'])).toBe('pdf');
		expect(artifactKindForFormats(['video'])).toBe('video');
		expect(artifactKindForFormats(['markdown'])).toBeUndefined();
	});

	it('names files from the content type', () => {
		expect(fileNameFor('cap_1', 'image/png')).toBe('cap_1.png');
		expect(fileNameFor('cap_1', 'application/pdf; charset=binary', 'pdf')).toBe('cap_1.pdf');
		expect(fileNameFor('cap_1', undefined, 'mhtml')).toBe('cap_1.mhtml');
		expect(fileNameFor('cap_1', 'application/octet-stream')).toBe('cap_1.bin');
	});

	it('reads Retry-After as seconds or a date', () => {
		expect(retryAfterMs({ 'Retry-After': '3' })).toBe(3000);
		expect(retryAfterMs({ 'retry-after': new Date(10_000).toUTCString() }, 4000)).toBe(6000);
		expect(retryAfterMs({})).toBeNull();
	});

	it('parses the JSON options field', () => {
		expect(parseJsonObject(testNode, '{"waitMs": 1}', 'f', 0)).toEqual({ waitMs: 1 });
		expect(parseJsonObject(testNode, { a: 1 }, 'f', 0)).toEqual({ a: 1 });
		expect(parseJsonObject(testNode, '', 'f', 0)).toEqual({});
		expect(() => parseJsonObject(testNode, '{bad', 'f', 0)).toThrow(NodeOperationError);
		expect(() => parseJsonObject(testNode, '[1]', 'f', 0)).toThrow('must be a JSON object');
	});

	it('knows the terminal statuses', () => {
		expect(['completed', 'failed', 'blocked'].every(isTerminal)).toBe(true);
		expect(isTerminal('running')).toBe(false);
		expect(isTerminal(undefined)).toBe(false);
	});
});

describe('toNodeApiError', () => {
	it('uses the API error code and message', () => {
		const error = toNodeApiError(
			testNode,
			{
				statusCode: 400,
				headers: {},
				body: { error: { code: 'VALIDATION_ERROR', message: 'formats: two image formats' } },
			},
			3,
		);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error.message).toBe('VALIDATION_ERROR: formats: two image formats');
		expect(error.httpCode).toBe('400');
		expect(error.context.itemIndex).toBe(3);
		expect(error.errorResponse).toMatchObject({ code: 'VALIDATION_ERROR', statusCode: 400 });
	});

	it('explains rate limits with Retry-After', () => {
		const error = toNodeApiError(testNode, {
			statusCode: 429,
			headers: { 'retry-after': '12' },
			body: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
		});
		expect(error.message).toBe('RATE_LIMITED: Too many requests');
		expect(error.description).toBe('Rate limited. Retry after 12 seconds.');
		expect(error.errorResponse).toMatchObject({ retryAfter: '12' });
	});

	it('handles Buffer, text and empty bodies', () => {
		const fromBuffer = toNodeApiError(testNode, {
			statusCode: 404,
			headers: {},
			body: Buffer.from(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No artifact' } })),
		});
		expect(fromBuffer.message).toBe('NOT_FOUND: No artifact');

		const fromText = toNodeApiError(testNode, {
			statusCode: 502,
			headers: {},
			body: 'Bad gateway',
		});
		expect(fromText.message).toBe('HTTP_502: Bad gateway');

		const empty = toNodeApiError(testNode, { statusCode: 500, headers: {}, body: undefined });
		expect(empty.message).toBe('HTTP_500: Pixelhook request failed with HTTP 500');
	});

	it('asNodeError keeps node errors and wraps others', () => {
		const apiError = toNodeApiError(testNode, { statusCode: 400, headers: {}, body: {} });
		expect(asNodeError(testNode, apiError, 1)).toBe(apiError);
		const wrapped = asNodeError(testNode, new Error('socket hang up'), 2);
		expect(wrapped).toBeInstanceOf(NodeApiError);
		expect(wrapped.context.itemIndex).toBe(2);
	});
});

describe('pollUntil', () => {
	function clock() {
		let now = 0;
		const sleeps: number[] = [];
		return {
			sleeps,
			now: () => now,
			sleep: async (ms: number) => {
				sleeps.push(ms);
				now += ms;
			},
		};
	}

	it('returns at once when the first result is done', async () => {
		const c = clock();
		const result = await pollUntil(async () => 'completed', isTerminal, {
			timeoutMs: 10_000,
			...c,
		});
		expect(result).toEqual({ value: 'completed', done: true });
		expect(c.sleeps).toEqual([]);
	});

	it('backs off from 1 s to 5 s until completion', async () => {
		const c = clock();
		const statuses = ['queued', 'running', 'running', 'running', 'running', 'running', 'completed'];
		let calls = 0;
		const result = await pollUntil(async () => statuses[calls++], isTerminal, {
			timeoutMs: 120_000,
			...c,
		});
		expect(result).toEqual({ value: 'completed', done: true });
		expect(c.sleeps).toEqual([1000, 1500, 2250, 3375, 5000, 5000]);
	});

	it('treats failed and blocked as done', async () => {
		const c = clock();
		const statuses = ['running', 'failed'];
		let calls = 0;
		const result = await pollUntil(async () => statuses[calls++], isTerminal, {
			timeoutMs: 60_000,
			...c,
		});
		expect(result).toEqual({ value: 'failed', done: true });
	});

	it('stops at the timeout with done: false', async () => {
		const c = clock();
		let calls = 0;
		const result = await pollUntil(
			async () => {
				calls++;
				return 'running';
			},
			isTerminal,
			{ timeoutMs: 7000, ...c },
		);
		expect(result).toEqual({ value: 'running', done: false });
		expect(c.sleeps).toEqual([1000, 1500, 2250, 2250]);
		expect(c.now()).toBe(7000);
		expect(calls).toBe(5);
	});
});
