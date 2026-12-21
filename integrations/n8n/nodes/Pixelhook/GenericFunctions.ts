import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
	INode,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';
import { randomUUID } from 'node:crypto';

/** Keep in sync with package.json (a test checks this). */
export const PACKAGE_VERSION = '0.2.1';
export const CLIENT_ID = `pixelhook-n8n/${PACKAGE_VERSION}`;
export const DEFAULT_BASE_URL = 'https://pixelhook.dev';
export const CREDENTIAL_NAME = 'pixelhookApi';

export const TERMINAL_STATUSES = ['completed', 'failed', 'blocked'];
export const IMAGE_FORMATS = ['png', 'jpeg', 'avif', 'webp', 'tiff', 'gif'];

/** 429 responses are retried this many times when they carry a short `Retry-After`. */
const MAX_RATE_LIMIT_RETRIES = 2;
const MAX_RETRY_AFTER_MS = 30_000;

export interface PixelhookRequest {
	method: IHttpRequestMethods;
	path: string;
	body?: IDataObject;
	qs?: IDataObject;
	/** Sent as `Idempotency-Key`. Job submissions should always set one. */
	idempotencyKey?: string;
	/** Return the body as a Buffer (artifact downloads). */
	binary?: boolean;
}

export function normalizeBaseUrl(baseUrl: unknown): string {
	const value = typeof baseUrl === 'string' ? baseUrl.trim() : '';
	return (value || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function newIdempotencyKey(): string {
	return randomUUID();
}

/** Builds the options passed to `httpRequestWithAuthentication` (auth is added by the credential). */
export function buildRequestOptions(
	baseUrl: unknown,
	request: PixelhookRequest,
): IHttpRequestOptions {
	const headers: IDataObject = {
		'X-Pixelhook-Client': CLIENT_ID,
		Accept: request.binary ? '*/*' : 'application/json',
	};
	if (request.idempotencyKey) headers['Idempotency-Key'] = request.idempotencyKey;

	const options: IHttpRequestOptions = {
		method: request.method,
		url: `${normalizeBaseUrl(baseUrl)}${request.path}`,
		headers,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	};
	const qs = compact(request.qs);
	if (qs) options.qs = qs;
	if (request.binary) {
		options.encoding = 'arraybuffer';
	} else {
		options.json = true;
		if (request.body !== undefined) options.body = request.body;
	}
	return options;
}

function compact(values: IDataObject | undefined): IDataObject | undefined {
	if (!values) return undefined;
	const result: IDataObject = {};
	for (const [key, value] of Object.entries(values)) {
		if (value !== undefined && value !== null && value !== '') result[key] = value;
	}
	return Object.keys(result).length ? result : undefined;
}

export function getHeader(headers: IDataObject | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const lower = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === lower) {
			const first = Array.isArray(value) ? value[0] : value;
			return first === undefined || first === null ? undefined : String(first);
		}
	}
	return undefined;
}

/** `Retry-After` in milliseconds (delta seconds or an HTTP date), or `null` when absent. */
export function retryAfterMs(headers: IDataObject | undefined, now = Date.now()): number | null {
	const value = getHeader(headers, 'retry-after');
	if (!value) return null;
	if (/^\d+(\.\d+)?$/.test(value.trim())) return Math.round(Number(value) * 1000);
	const date = Date.parse(value);
	return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function parseBody(body: unknown): unknown {
	if (Buffer.isBuffer(body) || body instanceof ArrayBuffer) {
		body = Buffer.from(body as Buffer).toString('utf8');
	}
	if (typeof body === 'string') {
		try {
			return JSON.parse(body);
		} catch {
			return body;
		}
	}
	return body;
}

/** Maps a Pixelhook error response (`{ error: { code, message } }`) to a NodeApiError. */
export function toNodeApiError(
	node: INode,
	response: Pick<IN8nHttpFullResponse, 'statusCode' | 'headers' | 'body'>,
	itemIndex?: number,
): NodeApiError {
	const { statusCode } = response;
	const parsed = parseBody(response.body);
	const apiError =
		parsed && typeof parsed === 'object' ? (parsed as { error?: IDataObject }).error : undefined;
	const code =
		typeof apiError?.code === 'string' && apiError.code ? apiError.code : `HTTP_${statusCode}`;
	const message =
		typeof apiError?.message === 'string' && apiError.message
			? apiError.message
			: typeof parsed === 'string' && parsed.trim()
				? parsed.trim().slice(0, 300)
				: `Pixelhook request failed with HTTP ${statusCode}`;

	const retryAfter = getHeader(response.headers, 'retry-after');
	let description: string | undefined;
	if (statusCode === 401) description = 'Check the API key in your Pixelhook credentials.';
	if (statusCode === 429) {
		description = retryAfter
			? `Rate limited. Retry after ${retryAfter} seconds.`
			: 'Rate limited. Try again later.';
	}

	const errorResponse: JsonObject = { code, message, statusCode };
	if (retryAfter) errorResponse.retryAfter = retryAfter;
	return new NodeApiError(node, errorResponse, {
		message: `${code}: ${message}`,
		description,
		httpCode: String(statusCode),
		itemIndex,
	});
}

/** Returns NodeApiError / NodeOperationError unchanged; wraps anything else (network errors). */
export function asNodeError(
	node: INode,
	error: unknown,
	itemIndex: number,
): NodeApiError | NodeOperationError {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) {
		if (error.context && error.context.itemIndex === undefined) error.context.itemIndex = itemIndex;
		return error;
	}
	return new NodeApiError(node, (error ?? {}) as JsonObject, { itemIndex });
}

/** The n8n contexts that can call the API (node execution and option loading). */
export type RequestContext = IExecuteFunctions | ILoadOptionsFunctions;

export async function pixelhookRequest(
	this: RequestContext,
	request: PixelhookRequest,
	itemIndex = 0,
): Promise<IN8nHttpFullResponse> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME, itemIndex);
	const options = buildRequestOptions(credentials.baseUrl, request);
	const retryable =
		request.method === 'GET' || request.method === 'DELETE' || Boolean(request.idempotencyKey);

	for (let attempt = 0; ; attempt++) {
		const response = (await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL_NAME,
			options,
		)) as IN8nHttpFullResponse;
		if (response.statusCode < 400) return response;

		const wait = retryAfterMs(response.headers);
		if (
			response.statusCode === 429 &&
			retryable &&
			attempt < MAX_RATE_LIMIT_RETRIES &&
			wait !== null &&
			wait <= MAX_RETRY_AFTER_MS
		) {
			await sleep(wait);
			continue;
		}
		throw toNodeApiError(this.getNode(), response, itemIndex);
	}
}

/** JSON request: returns the parsed body. */
export async function pixelhookJson(
	this: RequestContext,
	request: PixelhookRequest,
	itemIndex = 0,
): Promise<IDataObject> {
	const response = await pixelhookRequest.call(this, request, itemIndex);
	const body = response.body;
	return body && typeof body === 'object' && !Buffer.isBuffer(body) ? (body as IDataObject) : {};
}

export interface PollOptions {
	timeoutMs: number;
	initialDelayMs?: number;
	maxDelayMs?: number;
	sleep?: (ms: number) => Promise<void>;
	now?: () => number;
}

export interface PollResult<T> {
	value: T;
	done: boolean;
}

/**
 * Calls `fetch` until `isDone` returns true or the timeout passes. Waits 1 s after the first
 * attempt, then 1.5x longer each time, up to 5 s. `done: false` means the timeout passed.
 */
export async function pollUntil<T>(
	fetch: () => Promise<T>,
	isDone: (value: T) => boolean,
	options: PollOptions,
): Promise<PollResult<T>> {
	const now = options.now ?? Date.now;
	const wait = options.sleep ?? sleep;
	const maxDelay = options.maxDelayMs ?? 5000;
	const deadline = now() + options.timeoutMs;
	let delay = options.initialDelayMs ?? 1000;

	for (;;) {
		const value = await fetch();
		if (isDone(value)) return { value, done: true };
		const remaining = deadline - now();
		if (remaining <= 0) return { value, done: false };
		await wait(Math.min(delay, remaining));
		delay = Math.min(delay * 1.5, maxDelay);
	}
}

export function isTerminal(status: unknown): boolean {
	return typeof status === 'string' && TERMINAL_STATUSES.includes(status);
}

/** Parses an "Additional Options (JSON)" field: an object, a JSON string, or empty. */
export function parseJsonObject(
	node: INode,
	value: unknown,
	field: string,
	itemIndex: number,
): IDataObject {
	if (value === undefined || value === null || value === '') return {};
	let parsed = value;
	if (typeof value === 'string') {
		try {
			parsed = JSON.parse(value);
		} catch {
			throw new NodeOperationError(node, `${field} is not valid JSON`, { itemIndex });
		}
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new NodeOperationError(node, `${field} must be a JSON object`, { itemIndex });
	}
	return parsed as IDataObject;
}

export interface CaptureInput {
	source: 'url' | 'html';
	url?: string;
	html?: string;
	formats: string[];
	deviceProfile?: string;
	fullPage?: boolean;
	waitForSelector?: string;
	blockAdsAndBanners?: boolean;
	colorScheme?: string;
	preset?: string;
	stealth?: string;
	proxyMode?: string;
	proxyCountry?: string;
	additional?: IDataObject;
}

/**
 * Builds the `POST /api/v1/captures` body. Explicit fields win over "Additional Options (JSON)".
 * Throws a plain Error message on invalid input; the caller wraps it.
 */
export function buildCaptureBody(input: CaptureInput): IDataObject {
	const body: IDataObject = { ...(input.additional ?? {}) };
	if (input.source === 'html') {
		if (!input.html) throw new Error('HTML is required when the source is HTML');
		body.html = input.html;
		delete body.url;
	} else {
		if (!input.url) throw new Error('URL is required');
		body.url = input.url;
		delete body.html;
	}

	const formats = input.formats.length ? input.formats : ['png'];
	const images = formats.filter((format) => IMAGE_FORMATS.includes(format));
	if (images.length > 1) {
		throw new Error(`Choose at most one image format per capture (got ${images.join(', ')})`);
	}
	if (formats.includes('json') && !body.extractSelectors) {
		throw new Error(
			'The JSON format needs "extractSelectors" in Additional Options (JSON), for example {"extractSelectors": {"title": "h1"}}',
		);
	}
	body.formats = formats;

	if (input.deviceProfile) body.deviceProfile = input.deviceProfile;
	if (input.fullPage !== undefined) body.fullPage = input.fullPage;
	if (input.waitForSelector) body.waitForSelector = input.waitForSelector;
	if (input.blockAdsAndBanners !== undefined) body.blockAdsAndBanners = input.blockAdsAndBanners;
	if (input.colorScheme) body.colorScheme = input.colorScheme;
	if (input.preset) body.preset = input.preset;
	if (input.stealth) body.stealth = input.stealth;
	if (input.proxyMode) body.proxyMode = input.proxyMode;
	if (input.proxyCountry) body.proxyCountry = input.proxyCountry;
	return body;
}

/** Which stored artifact to download for a set of formats: the image, else PDF, else video. */
export function artifactKindForFormats(formats: string[]): string | null | undefined {
	if (formats.some((format) => IMAGE_FORMATS.includes(format))) return null;
	if (formats.includes('pdf')) return 'pdf';
	if (formats.includes('video')) return 'video';
	return undefined;
}

const EXTENSIONS: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/avif': 'avif',
	'image/webp': 'webp',
	'image/tiff': 'tiff',
	'image/gif': 'gif',
	'application/pdf': 'pdf',
	'video/mp4': 'mp4',
	'video/webm': 'webm',
	'text/html': 'html',
	'multipart/related': 'mhtml',
	'message/rfc822': 'mhtml',
};

export function fileNameFor(
	id: string,
	mimeType: string | undefined,
	kind?: string | null,
): string {
	const mime = (mimeType ?? '').split(';')[0].trim().toLowerCase();
	const extension = EXTENSIONS[mime] ?? (kind || 'bin');
	return `${id}.${extension}`;
}
