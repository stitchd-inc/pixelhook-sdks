import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import {
	artifactKindForFormats,
	buildCaptureBody,
	fileNameFor,
	getHeader,
	isTerminal,
	newIdempotencyKey,
	parseJsonObject,
	pixelhookJson,
	pixelhookRequest,
	pollUntil,
} from './GenericFunctions';

type Handler = (this: IExecuteFunctions, itemIndex: number) => Promise<INodeExecutionData[]>;

const enc = (value: unknown) => encodeURIComponent(String(value));
const one = (json: IDataObject): INodeExecutionData[] => [{ json }];
const many = (list: IDataObject[]): INodeExecutionData[] => list.map((json) => ({ json }));

function param<T>(ctx: IExecuteFunctions, name: string, i: number, fallback?: T): T {
	return ctx.getNodeParameter(name, i, fallback) as T;
}

/** Polls `path` until `pick(body).status` is completed, failed or blocked. */
async function waitForJob(
	ctx: IExecuteFunctions,
	path: string,
	pick: (body: IDataObject) => IDataObject | undefined,
	label: string,
	i: number,
): Promise<IDataObject> {
	const timeout = param<number>(ctx, 'timeout', i, 120);
	const { value, done } = await pollUntil(
		() => pixelhookJson.call(ctx, { method: 'GET', path }, i),
		(body) => isTerminal(pick(body)?.status),
		{ timeoutMs: timeout * 1000 },
	);
	if (!done) {
		const error = new NodeOperationError(
			ctx.getNode(),
			`${label} did not finish within ${timeout} seconds`,
			{
				itemIndex: i,
				description: 'Raise "Timeout (Seconds)", or fetch the result later with the Get operation.',
			},
		);
		error.context.output = { status: pick(value)?.status, result: value };
		throw error;
	}
	return value;
}

/** Throws a NodeOperationError for a job that ended `failed` or `blocked`. */
function assertCompleted(
	ctx: IExecuteFunctions,
	label: string,
	record: IDataObject,
	outputKey: string,
	i: number,
): void {
	if (record.status === 'completed') return;
	const nested = (record.error ?? {}) as IDataObject;
	const code = String(record.errorCode ?? nested.code ?? String(record.status).toUpperCase());
	const message = String(record.errorMessage ?? nested.message ?? `${label} ${record.status}`);
	const error = new NodeOperationError(
		ctx.getNode(),
		`${label} ${record.id ?? ''} ${record.status}: ${code}: ${message}`.replace(/\s+/g, ' '),
		{ itemIndex: i, description: 'Failed jobs are not charged.' },
	);
	error.context.output = { code, [outputKey]: record };
	throw error;
}

async function downloadArtifact(
	ctx: IExecuteFunctions,
	captureId: string,
	kind: string | null,
	i: number,
) {
	const response = await pixelhookRequest.call(
		ctx,
		{
			method: 'GET',
			path: `/api/v1/captures/${enc(captureId)}/artifact`,
			qs: kind ? { kind } : undefined,
			binary: true,
		},
		i,
	);
	const mimeType = getHeader(response.headers, 'content-type')?.split(';')[0].trim();
	const data = Buffer.from(response.body as Buffer);
	return ctx.helpers.prepareBinaryData(data, fileNameFor(captureId, mimeType, kind), mimeType);
}

function jsonOption(ctx: IExecuteFunctions, options: IDataObject, i: number): IDataObject {
	return parseJsonObject(ctx.getNode(), options.additionalOptions, 'Additional Options (JSON)', i);
}

// ----- Capture -----

const captureCreate: Handler = async function (i) {
	const options = param<IDataObject>(this, 'options', i, {});
	const additional = jsonOption(this, options, i);
	let body: IDataObject;
	try {
		body = buildCaptureBody({
			source: param(this, 'source', i, 'url'),
			url: param<string>(this, 'url', i, '').trim(),
			html: param<string>(this, 'html', i, ''),
			formats: param<string[]>(this, 'formats', i, ['png']),
			deviceProfile: param(this, 'deviceProfile', i, 'desktop'),
			fullPage: param(this, 'fullPage', i, false),
			waitForSelector: options.waitForSelector as string | undefined,
			blockAdsAndBanners: options.blockAdsAndBanners as boolean | undefined,
			colorScheme: options.colorScheme as string | undefined,
			preset: options.preset as string | undefined,
			stealth: options.stealth as string | undefined,
			proxyMode: options.proxyMode as string | undefined,
			proxyCountry: options.proxyCountry as string | undefined,
			additional,
		});
	} catch (error) {
		throw new NodeOperationError(this.getNode(), (error as Error).message, { itemIndex: i });
	}

	const accepted = await pixelhookJson.call(
		this,
		{
			method: 'POST',
			path: '/api/v1/captures',
			body,
			idempotencyKey: (options.idempotencyKey as string) || newIdempotencyKey(),
		},
		i,
	);
	if (!param<boolean>(this, 'waitForCompletion', i, true)) return one(accepted);

	const result = await waitForJob(
		this,
		`/api/v1/captures/${enc(accepted.id)}`,
		(b) => b.capture as IDataObject | undefined,
		`Capture ${accepted.id}`,
		i,
	);
	const capture = { ...(result.capture as IDataObject) };
	if (accepted.estimatedCredits !== undefined) capture.estimatedCredits = accepted.estimatedCredits;
	assertCompleted(this, 'Capture', capture, 'capture', i);

	const item: INodeExecutionData = { json: capture };
	const kind = artifactKindForFormats(body.formats as string[]);
	if (
		param<boolean>(this, 'download', i, true) &&
		kind !== undefined &&
		capture.hasArtifact !== false
	) {
		const property = param<string>(this, 'binaryPropertyName', i, 'data');
		item.binary = { [property]: await downloadArtifact(this, String(capture.id), kind, i) };
	}
	return [item];
};

const captureGet: Handler = async function (i) {
	const id = param<string>(this, 'captureId', i);
	const body = await pixelhookJson.call(
		this,
		{ method: 'GET', path: `/api/v1/captures/${enc(id)}` },
		i,
	);
	return one((body.capture as IDataObject) ?? body);
};

const captureGetAll: Handler = async function (i) {
	const returnAll = param<boolean>(this, 'returnAll', i, false);
	const limit = returnAll ? Infinity : param<number>(this, 'limit', i, 50);
	const filters = param<IDataObject>(this, 'filters', i, {});
	const results: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const page = await pixelhookJson.call(
			this,
			{
				method: 'GET',
				path: '/api/v1/captures',
				qs: { limit: Math.min(100, limit - results.length), status: filters.status, cursor },
			},
			i,
		);
		results.push(...((page.captures as IDataObject[]) ?? []));
		cursor = (page.nextCursor as string | null | undefined) ?? undefined;
	} while (cursor && results.length < limit);
	return many(results.slice(0, limit));
};

const captureDelete: Handler = async function (i) {
	const id = param<string>(this, 'captureId', i);
	const body = await pixelhookJson.call(
		this,
		{ method: 'DELETE', path: `/api/v1/captures/${enc(id)}` },
		i,
	);
	return one({ id, deleted: true, ...body });
};

const captureDownload: Handler = async function (i) {
	const id = param<string>(this, 'captureId', i);
	const kind = param<string>(this, 'kind', i, 'image');
	const property = param<string>(this, 'binaryPropertyName', i, 'data');
	const binary = await downloadArtifact(this, id, kind === 'image' ? null : kind, i);
	return [
		{
			json: { id, kind, fileName: binary.fileName, mimeType: binary.mimeType },
			binary: { [property]: binary },
		},
	];
};

// ----- Markdown -----

const markdownExtract: Handler = async function (i) {
	const options = param<IDataObject>(this, 'options', i, {});
	const body: IDataObject = {
		...jsonOption(this, options, i),
		url: param<string>(this, 'url', i).trim(),
		formats: ['markdown'],
	};
	if (options.waitForSelector) body.waitForSelector = options.waitForSelector;
	if (options.blockAdsAndBanners !== undefined)
		body.blockAdsAndBanners = options.blockAdsAndBanners;

	const accepted = await pixelhookJson.call(
		this,
		{ method: 'POST', path: '/api/v1/captures', body, idempotencyKey: newIdempotencyKey() },
		i,
	);
	const result = await waitForJob(
		this,
		`/api/v1/captures/${enc(accepted.id)}`,
		(b) => b.capture as IDataObject | undefined,
		`Capture ${accepted.id}`,
		i,
	);
	const capture = result.capture as IDataObject;
	assertCompleted(this, 'Capture', capture, 'capture', i);
	const extracted = (capture.extractedJson ?? {}) as IDataObject;
	return one({
		id: capture.id,
		markdown: extracted.markdown ?? '',
		title: capture.pageTitle ?? null,
		finalUrl: capture.finalUrl ?? capture.targetUrl ?? null,
		creditsCharged: capture.creditsCharged,
		diagnosticsSummary: (capture.diagnostics as IDataObject | undefined)?.summary ?? null,
	});
};

// ----- Flow -----

const flowGetAll: Handler = async function (i) {
	const body = await pixelhookJson.call(this, { method: 'GET', path: '/api/v1/flows' }, i);
	const flows = (body.flows as IDataObject[]) ?? [];
	const returnAll = param<boolean>(this, 'returnAll', i, false);
	return many(returnAll ? flows : flows.slice(0, param<number>(this, 'limit', i, 50)));
};

const flowRun: Handler = async function (i) {
	const flowId = param<string>(this, 'flowId', i);
	const accepted = await pixelhookJson.call(
		this,
		{
			method: 'POST',
			path: `/api/v1/flows/${enc(flowId)}/run`,
			idempotencyKey: newIdempotencyKey(),
		},
		i,
	);
	if (!param<boolean>(this, 'waitForCompletion', i, false))
		return one({ flowId, runId: accepted.id, ...accepted });
	const result = await waitForJob(
		this,
		`/api/v1/flows/${enc(flowId)}/runs/${enc(accepted.id)}`,
		(b) => b.run as IDataObject | undefined,
		`Flow run ${accepted.id}`,
		i,
	);
	return one(result);
};

const flowGetRun: Handler = async function (i) {
	const flowId = param<string>(this, 'flowId', i);
	const runId = param<string>(this, 'runId', i);
	return one(
		await pixelhookJson.call(
			this,
			{ method: 'GET', path: `/api/v1/flows/${enc(flowId)}/runs/${enc(runId)}` },
			i,
		),
	);
};

const flowAction = (action: 'pause' | 'resume'): Handler =>
	async function (i) {
		const flowId = param<string>(this, 'flowId', i);
		const body = await pixelhookJson.call(
			this,
			{ method: 'POST', path: `/api/v1/flows/${enc(flowId)}/${action}` },
			i,
		);
		return one((body.flow as IDataObject) ?? { id: flowId, ...body });
	};

const flowGetAlerts: Handler = async function (i) {
	const flowId = param<string>(this, 'flowId', i);
	const body = await pixelhookJson.call(
		this,
		{
			method: 'GET',
			path: `/api/v1/flows/${enc(flowId)}/alerts`,
			qs: { limit: param(this, 'limit', i, 50) },
		},
		i,
	);
	return many((body.alerts as IDataObject[]) ?? []);
};

// ----- Comparison and Audit -----

function jobResource(
	resource: 'comparison' | 'audit',
	label: string,
	path: string,
	buildBody: (ctx: IExecuteFunctions, i: number) => IDataObject,
): Record<'create' | 'get', Handler> {
	const pick = (body: IDataObject) => body[resource] as IDataObject | undefined;
	const output = (body: IDataObject) => (body.result as IDataObject) ?? pick(body) ?? body;
	return {
		async create(i) {
			const accepted = await pixelhookJson.call(
				this,
				{ method: 'POST', path, body: buildBody(this, i), idempotencyKey: newIdempotencyKey() },
				i,
			);
			if (!param<boolean>(this, 'waitForCompletion', i, true)) return one(accepted);
			const result = await waitForJob(
				this,
				`${path}/${enc(accepted.id)}`,
				pick,
				`${label} ${accepted.id}`,
				i,
			);
			assertCompleted(this, label, pick(result) ?? {}, resource, i);
			return one(output(result));
		},
		async get(i) {
			const id = param<string>(this, `${resource}Id`, i);
			return one(
				output(await pixelhookJson.call(this, { method: 'GET', path: `${path}/${enc(id)}` }, i)),
			);
		},
	};
}

const comparison = jobResource('comparison', 'Comparison', '/api/v1/comparisons', (ctx, i) => ({
	...jsonOption(ctx, param<IDataObject>(ctx, 'options', i, {}), i),
	url: param<string>(ctx, 'url', i).trim(),
	profiles: param<string[]>(ctx, 'profiles', i, ['desktop', 'iphone_15_pro']),
}));

const audit = jobResource('audit', 'Audit', '/api/v1/audits', (ctx, i) => ({
	...jsonOption(ctx, param<IDataObject>(ctx, 'options', i, {}), i),
	url: param<string>(ctx, 'url', i).trim(),
}));

// ----- Instruction -----

const instructionTranslate: Handler = async function (i) {
	return one(
		await pixelhookJson.call(
			this,
			{
				method: 'POST',
				path: '/api/v1/captures/translate',
				body: { instruction: param<string>(this, 'instruction', i) },
			},
			i,
		),
	);
};

export const handlers: Record<string, Record<string, Handler>> = {
	capture: {
		create: captureCreate,
		get: captureGet,
		getAll: captureGetAll,
		delete: captureDelete,
		download: captureDownload,
	},
	markdown: { extract: markdownExtract },
	flow: {
		getAll: flowGetAll,
		run: flowRun,
		getRun: flowGetRun,
		pause: flowAction('pause'),
		resume: flowAction('resume'),
		getAlerts: flowGetAlerts,
	},
	comparison,
	audit,
	instruction: { translate: instructionTranslate },
};
