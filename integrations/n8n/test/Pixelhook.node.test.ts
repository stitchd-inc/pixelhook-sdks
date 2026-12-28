import type { IBinaryData, IDataObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PixelhookApi } from '../credentials/PixelhookApi.credentials';
import { Pixelhook } from '../nodes/Pixelhook/Pixelhook.node';
import { CLIENT_ID } from '../nodes/Pixelhook/GenericFunctions';
import { fakeContext, type FakeResponse } from './helpers';

// A fake clock: n8n's sleep advances it instead of waiting.
const clock = vi.hoisted(() => ({ now: 1_000_000, sleeps: [] as number[] }));
vi.mock('n8n-workflow', async (importOriginal) => ({
	...(await importOriginal<typeof import('n8n-workflow')>()),
	sleep: async (ms: number) => {
		clock.sleeps.push(ms);
		clock.now += ms;
	},
}));

beforeEach(() => {
	clock.now = 1_000_000;
	clock.sleeps = [];
	vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
});
afterEach(() => {
	vi.restoreAllMocks();
});

async function run(params: IDataObject, responses: FakeResponse[], continueOnFail = false) {
	const fake = fakeContext({ params, responses, continueOnFail });
	const output = await new Pixelhook().execute.call(fake.context);
	return { ...fake, items: output[0] };
}

const completedCapture = {
	id: 'cap_1',
	status: 'completed',
	pageTitle: 'Example Domain',
	targetUrl: 'https://example.com',
	finalUrl: 'https://example.com/',
	creditsCharged: 1,
	hasArtifact: true,
	extractedJson: { markdown: '# Example Domain' },
};

describe('Capture > Create', () => {
	const params = {
		resource: 'capture',
		operation: 'create',
		source: 'url',
		url: ' https://example.com ',
		formats: ['png', 'markdown'],
		deviceProfile: 'desktop',
		fullPage: true,
		waitForCompletion: true,
		timeout: 120,
		download: true,
		binaryPropertyName: 'screenshot',
		options: {
			blockAdsAndBanners: true,
			stealth: 'auto',
			proxyMode: 'always',
			proxyCountry: 'gb',
			additionalOptions: '{"waitMs": 500}',
		},
	};

	it('submits, polls, and downloads the image', async () => {
		const { items, requests } = await run(params, [
			{ statusCode: 202, body: { id: 'cap_1', status: 'queued', estimatedCredits: 1 } },
			{ body: { capture: { id: 'cap_1', status: 'running' } } },
			{ body: { capture: completedCapture } },
			{ headers: { 'content-type': 'image/png' }, body: Buffer.from('PNGDATA') },
		]);

		const [submit, poll1, poll2, download] = requests;
		expect(submit.method).toBe('POST');
		expect(submit.url).toBe('https://pixelhook.test/api/v1/captures');
		expect(submit.body).toEqual({
			url: 'https://example.com',
			formats: ['png', 'markdown'],
			deviceProfile: 'desktop',
			fullPage: true,
			blockAdsAndBanners: true,
			stealth: 'auto',
			proxyMode: 'always',
			proxyCountry: 'gb',
			waitMs: 500,
		});
		const headers = submit.headers as Record<string, string>;
		expect(headers['X-Pixelhook-Client']).toBe(CLIENT_ID);
		expect(headers['Idempotency-Key']).toMatch(/^[0-9a-f-]{36}$/);
		expect(poll1.url).toBe('https://pixelhook.test/api/v1/captures/cap_1');
		expect(poll2.url).toBe(poll1.url);
		expect(clock.sleeps).toEqual([1000]);
		expect(download.url).toBe('https://pixelhook.test/api/v1/captures/cap_1/artifact');
		expect(download.qs).toBeUndefined();
		expect(download.encoding).toBe('arraybuffer');

		expect(items).toHaveLength(1);
		expect(items[0].json).toMatchObject({ id: 'cap_1', status: 'completed', estimatedCredits: 1 });
		expect(items[0].pairedItem).toEqual({ item: 0 });
		const binary = items[0].binary?.screenshot as IBinaryData;
		expect(binary.fileName).toBe('cap_1.png');
		expect(binary.mimeType).toBe('image/png');
		expect(Buffer.from(binary.data, 'base64').toString()).toBe('PNGDATA');
	});

	it('returns the accepted job when not waiting', async () => {
		const { items, requests } = await run({ ...params, waitForCompletion: false }, [
			{
				statusCode: 202,
				body: { id: 'cap_2', status: 'queued', statusUrl: '/api/v1/captures/cap_2' },
			},
		]);
		expect(requests).toHaveLength(1);
		expect(items[0].json).toEqual({
			id: 'cap_2',
			status: 'queued',
			statusUrl: '/api/v1/captures/cap_2',
		});
	});

	it('throws when the capture fails', async () => {
		const failed = {
			id: 'cap_3',
			status: 'failed',
			errorCode: 'TARGET_HTTP_ERROR',
			errorMessage: 'The page responded 404',
		};
		const promise = run(params, [
			{ statusCode: 202, body: { id: 'cap_3', status: 'queued' } },
			{ body: { capture: failed } },
		]);
		await expect(promise).rejects.toThrow(NodeOperationError);
		await expect(
			run(params, [
				{ statusCode: 202, body: { id: 'cap_3', status: 'queued' } },
				{ body: { capture: failed } },
			]),
		).rejects.toThrow('Capture cap_3 failed: TARGET_HTTP_ERROR: The page responded 404');
	});

	it('outputs the failure instead with continueOnFail', async () => {
		const { items } = await run(
			params,
			[
				{ statusCode: 202, body: { id: 'cap_4', status: 'queued' } },
				{ body: { capture: { id: 'cap_4', status: 'blocked', errorCode: 'BLOCKED' } } },
			],
			true,
		);
		expect(items[0].json).toMatchObject({
			error: expect.stringContaining('Capture cap_4 blocked: BLOCKED'),
			code: 'BLOCKED',
			capture: { id: 'cap_4', status: 'blocked' },
		});
	});

	it('fails after the timeout', async () => {
		const running = { body: { capture: { id: 'cap_5', status: 'running' } } };
		const { remaining, ...rest } = fakeContext({
			params: { ...params, timeout: 10 },
			responses: [
				{ statusCode: 202, body: { id: 'cap_5', status: 'queued' } },
				...Array(20).fill(running),
			],
		});
		await expect(new Pixelhook().execute.call(rest.context)).rejects.toThrow(
			'Capture cap_5 did not finish within 10 seconds',
		);
		expect(clock.sleeps.reduce((a, b) => a + b, 0)).toBe(10_000);
		expect(remaining.length).toBeGreaterThan(0);
	});

	it('rejects two image formats before calling the API', async () => {
		const fake = fakeContext({ params: { ...params, formats: ['png', 'jpeg'] }, responses: [] });
		await expect(new Pixelhook().execute.call(fake.context)).rejects.toThrow(
			'at most one image format',
		);
		expect(fake.requests).toHaveLength(0);
	});
});

describe('Capture > Create with a preset', () => {
	it("keeps the preset's values and downloads the file it produced", async () => {
		const { items, requests } = await run(
			{
				resource: 'capture',
				operation: 'create',
				url: 'https://example.com',
				formats: ['png'],
				deviceProfile: 'desktop',
				fullPage: false,
				options: { preset: 'invoices' },
			},
			[
				{ statusCode: 202, body: { id: 'cap_1', status: 'queued' } },
				{ body: { capture: { ...completedCapture, formats: ['pdf'] } } },
				{ headers: { 'content-type': 'application/pdf' }, body: Buffer.from('%PDF') },
			],
		);
		expect(requests[0].body).toEqual({ url: 'https://example.com', preset: 'invoices' });
		expect(requests[2].qs).toEqual({ kind: 'pdf' });
		expect((items[0].binary?.data as IBinaryData).fileName).toBe('cap_1.pdf');
	});
});

describe('temporary failures', () => {
	const params = {
		resource: 'markdown',
		operation: 'extract',
		url: 'https://example.com',
		timeout: 60,
		options: {},
	};
	const accepted = { statusCode: 202, body: { id: 'cap_1', status: 'queued' } };
	const finished = { body: { capture: completedCapture } };
	const badGateway = { statusCode: 502, body: 'Bad gateway' };
	const reset = { networkError: 'read ECONNRESET' };
	const keyOf = (request: { headers?: unknown }) =>
		(request.headers as Record<string, string>)['Idempotency-Key'];

	it('keeps waiting for a job when status checks fail', async () => {
		const { items, requests } = await run(params, [
			accepted,
			...Array(5).fill(badGateway),
			reset,
			{ statusCode: 429, body: { error: { code: 'RATE_LIMITED', message: 'Slow down' } } },
			finished,
		]);
		expect(items[0].json.id).toBe('cap_1');
		expect(requests.filter((r) => r.method === 'POST')).toHaveLength(1);
	});

	it('submits again with the same key after a dropped connection', async () => {
		const { requests } = await run(params, [
			reset,
			{
				statusCode: 409,
				headers: { 'Retry-After': '1' },
				body: { error: { code: 'IDEMPOTENCY_KEY_IN_USE', message: 'In progress' } },
			},
			accepted,
			finished,
		]);
		expect(requests.slice(0, 3).map((r) => r.method)).toEqual(['POST', 'POST', 'POST']);
		expect(new Set(requests.slice(0, 3).map(keyOf)).size).toBe(1);
	});

	it('does not repeat a DELETE whose result is unknown', async () => {
		const fake = fakeContext({
			params: { resource: 'capture', operation: 'delete', captureId: 'cap_1' },
			responses: [badGateway],
		});
		await expect(new Pixelhook().execute.call(fake.context)).rejects.toThrow('HTTP_502');
		expect(fake.requests).toHaveLength(1);
	});

	it('gets the same job when Retry On Fail runs the node after an unfinished wait', async () => {
		const attempt = async (responses: FakeResponse[], executionId: string) => {
			const fake = fakeContext({ params: { ...params, timeout: 5 }, responses, executionId });
			const error = await new Pixelhook().execute.call(fake.context).then(
				() => null,
				(e: NodeOperationError) => e,
			);
			return { error, key: keyOf(fake.requests[0]) };
		};
		const first = await attempt([accepted, ...Array(30).fill(badGateway)], 'exec-a');
		expect(first.error?.message).toContain('Capture cap_1 did not finish within 5 seconds');
		expect(first.error?.description).toContain('HTTP_502');
		expect(first.error?.context.output).toMatchObject({ id: 'cap_1' });

		const second = await attempt([accepted, finished], 'exec-a');
		expect(second).toEqual({ error: null, key: first.key });
		// The job has ended: the next run is a new job. So is a run in another execution.
		expect((await attempt([accepted, finished], 'exec-a')).key).not.toBe(first.key);
		expect((await attempt([accepted, finished], 'exec-b')).key).not.toBe(first.key);
	});

	it('starts a new job when Retry On Fail runs the node after a failed capture', async () => {
		const keys = [];
		for (let i = 0; i < 2; i++) {
			const fake = fakeContext({
				params,
				executionId: 'exec-c',
				responses: [accepted, { body: { capture: { id: 'cap_1', status: 'failed' } } }],
			});
			await expect(new Pixelhook().execute.call(fake.context)).rejects.toThrow('Capture cap_1');
			keys.push(keyOf(fake.requests[0]));
		}
		expect(keys[0]).not.toBe(keys[1]);
	});

	it("keeps the job's ID when a status check is refused", async () => {
		const { items } = await run(
			params,
			[accepted, { statusCode: 401, body: { error: { code: 'INVALID_API_KEY', message: 'No' } } }],
			true,
		);
		expect(items[0].json).toEqual({ error: 'INVALID_API_KEY: No', id: 'cap_1' });
	});
});

describe('credentials', () => {
	const credential = new PixelhookApi();
	const credentials = { apiKey: 'pl_live_test' };

	it('adds the key to https requests and keeps other headers', async () => {
		const options = await credential.authenticate(credentials, {
			url: 'https://pixelhook.test/x',
			headers: { Accept: 'application/json' },
		});
		expect(options.headers).toEqual({
			Accept: 'application/json',
			Authorization: 'Bearer pl_live_test',
		});
	});

	it('never adds the key to a clear-text request, the credential test included', async () => {
		for (const options of [
			{ url: 'http://pixelhook.test/x' },
			{ url: '/api/v1/flows', baseURL: 'http://pixelhook.test' },
		]) {
			await expect(credential.authenticate(credentials, options)).rejects.toThrow('https://');
			expect(options).not.toHaveProperty('headers');
		}
		const local = { url: '/api/v1/flows', baseURL: 'http://localhost:3000' };
		await expect(credential.authenticate(credentials, local)).resolves.toHaveProperty('headers');
	});

	it('explains an insecure base URL before any request', async () => {
		const fake = fakeContext({
			params: { resource: 'capture', operation: 'get', captureId: 'cap_1' },
			responses: [],
			baseUrl: 'http://pixelhook.test',
		});
		await expect(new Pixelhook().execute.call(fake.context)).rejects.toThrow('must use https://');
		expect(fake.requests).toHaveLength(0);
	});
});

describe('API errors', () => {
	it('maps error responses to NodeApiError', async () => {
		const promise = run({ resource: 'capture', operation: 'get', captureId: 'cap_x' }, [
			{ statusCode: 404, body: { error: { code: 'NOT_FOUND', message: 'Capture not found' } } },
		]);
		await expect(promise).rejects.toBeInstanceOf(NodeApiError);
		await expect(
			run({ resource: 'capture', operation: 'get', captureId: 'cap_x' }, [
				{ statusCode: 404, body: { error: { code: 'NOT_FOUND', message: 'Capture not found' } } },
			]),
		).rejects.toThrow('NOT_FOUND: Capture not found');
	});

	it('retries a 429 that has a short Retry-After', async () => {
		const { items, requests } = await run(
			{ resource: 'capture', operation: 'get', captureId: 'cap_1' },
			[
				{
					statusCode: 429,
					headers: { 'Retry-After': '2' },
					body: { error: { code: 'RATE_LIMITED', message: 'Slow down' } },
				},
				{ body: { capture: completedCapture } },
			],
		);
		expect(requests).toHaveLength(2);
		expect(clock.sleeps).toEqual([2000]);
		expect(items[0].json.id).toBe('cap_1');
	});

	it('does not retry a 429 on a POST without an idempotency key', async () => {
		await expect(
			run(
				{
					resource: 'instruction',
					operation: 'translate',
					instruction: 'screenshot of example.com',
				},
				[
					{
						statusCode: 429,
						headers: { 'Retry-After': '1' },
						body: { error: { code: 'RATE_LIMITED', message: 'Slow down' } },
					},
				],
			),
		).rejects.toThrow('RATE_LIMITED: Slow down');
		expect(clock.sleeps).toEqual([]);
	});
});

describe('other operations', () => {
	it('Capture > Get Many follows the cursor up to the limit', async () => {
		const { items, requests } = await run(
			{
				resource: 'capture',
				operation: 'getAll',
				returnAll: false,
				limit: 3,
				filters: { status: 'completed' },
			},
			[
				{ body: { captures: [{ id: 'cap_a' }, { id: 'cap_b' }], nextCursor: 'c1' } },
				{ body: { captures: [{ id: 'cap_c' }, { id: 'cap_d' }], nextCursor: 'c2' } },
			],
		);
		expect(requests.map((r) => r.qs)).toEqual([
			{ limit: 3, status: 'completed' },
			{ limit: 1, status: 'completed', cursor: 'c1' },
		]);
		expect(items.map((i) => i.json.id)).toEqual(['cap_a', 'cap_b', 'cap_c']);
	});

	it('Capture > Download Artifact asks for the chosen kind', async () => {
		const { items, requests } = await run(
			{
				resource: 'capture',
				operation: 'download',
				captureId: 'cap_1',
				kind: 'pdf',
				binaryPropertyName: 'data',
			},
			[{ headers: { 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF') }],
		);
		expect(requests[0].qs).toEqual({ kind: 'pdf' });
		expect(items[0].json).toEqual({
			id: 'cap_1',
			kind: 'pdf',
			fileName: 'cap_1.pdf',
			mimeType: 'application/pdf',
		});
	});

	it('Markdown > Extract returns markdown, title and final URL', async () => {
		const { items, requests } = await run(
			{
				resource: 'markdown',
				operation: 'extract',
				url: 'https://example.com',
				timeout: 60,
				options: {},
			},
			[
				{ statusCode: 202, body: { id: 'cap_1', status: 'completed' } },
				{ body: { capture: completedCapture } },
			],
		);
		expect(requests[0].body).toEqual({ url: 'https://example.com', formats: ['markdown'] });
		expect(items[0].json).toEqual({
			id: 'cap_1',
			markdown: '# Example Domain',
			title: 'Example Domain',
			finalUrl: 'https://example.com/',
			creditsCharged: 1,
			diagnosticsSummary: null,
		});
	});

	it('Markdown > Extract returns the diagnostics summary', async () => {
		const { items } = await run(
			{
				resource: 'markdown',
				operation: 'extract',
				url: 'https://example.com',
				timeout: 60,
				options: { additionalOptions: '{"stealth": "auto"}' },
			},
			[
				{ statusCode: 202, body: { id: 'cap_1', status: 'completed' } },
				{
					body: {
						capture: {
							...completedCapture,
							diagnostics: {
								summary: 'stealth (auto): used, challenge cleared',
								stealth: { mode: 'auto', used: true },
								network: null,
								warnings: [],
								challengeDetected: false,
							},
						},
					},
				},
			],
		);
		expect(items[0].json.diagnosticsSummary).toBe('stealth (auto): used, challenge cleared');
	});

	it('Flow > Run waits for the run with numeric flow IDs', async () => {
		const run1 = { id: 'run_1', flowId: 7, status: 'completed', pagesCaptured: 2 };
		const { items, requests } = await run(
			{ resource: 'flow', operation: 'run', flowId: 7, waitForCompletion: true, timeout: 300 },
			[{ statusCode: 202, body: { id: 'run_1' } }, { body: { run: run1, captures: [] } }],
		);
		expect(requests[0].url).toBe('https://pixelhook.test/api/v1/flows/7/run');
		expect((requests[0].headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
		expect(requests[1].url).toBe('https://pixelhook.test/api/v1/flows/7/runs/run_1');
		expect(items[0].json).toEqual({ run: run1, captures: [] });
	});

	it('Flow > Run reports FLOW_PAUSED', async () => {
		await expect(
			run({ resource: 'flow', operation: 'run', flowId: '7', waitForCompletion: false }, [
				{ statusCode: 409, body: { error: { code: 'FLOW_PAUSED', message: 'Flow is paused' } } },
			]),
		).rejects.toThrow('FLOW_PAUSED: Flow is paused');
	});

	it('Flow > Get Alerts returns one item per alert', async () => {
		const { items, requests } = await run(
			{ resource: 'flow', operation: 'getAlerts', flowId: '7', limit: 5 },
			[{ body: { alerts: [{ id: 'a1' }, { id: 'a2' }] } }],
		);
		expect(requests[0].qs).toEqual({ limit: 5 });
		expect(items).toHaveLength(2);
	});

	it('Comparison > Create waits and returns the comparison', async () => {
		const comparison = { id: 'cmp_1', status: 'completed', results: [] };
		const { items, requests } = await run(
			{
				resource: 'comparison',
				operation: 'create',
				url: 'https://example.com',
				profiles: ['desktop', 'pixel_8'],
				waitForCompletion: true,
				timeout: 120,
				options: {},
			},
			[{ statusCode: 202, body: { id: 'cmp_1', status: 'queued' } }, { body: { comparison } }],
		);
		expect(requests[0].body).toEqual({
			url: 'https://example.com',
			profiles: ['desktop', 'pixel_8'],
		});
		expect(items[0].json).toEqual(comparison);
	});

	it('Audit > Create throws when the audit fails', async () => {
		await expect(
			run(
				{
					resource: 'audit',
					operation: 'create',
					url: 'https://example.com',
					waitForCompletion: true,
					timeout: 60,
					options: {},
				},
				[
					{ statusCode: 202, body: { id: 'aud_1', status: 'queued' } },
					{
						body: {
							audit: {
								id: 'aud_1',
								status: 'failed',
								error: { code: 'NAVIGATION_FAILED', message: 'DNS error' },
							},
						},
					},
				],
			),
		).rejects.toThrow('Audit aud_1 failed: NAVIGATION_FAILED: DNS error');
	});

	it('Instruction > Translate posts the instruction', async () => {
		const { items, requests } = await run(
			{
				resource: 'instruction',
				operation: 'translate',
				instruction: 'dark mode screenshot of example.com',
			},
			[
				{
					body: {
						config: { url: 'https://example.com', colorScheme: 'dark' },
						method: 'rules',
						warnings: [],
					},
				},
			],
		);
		expect(requests[0].body).toEqual({ instruction: 'dark mode screenshot of example.com' });
		expect(items[0].json.method).toBe('rules');
	});
});
