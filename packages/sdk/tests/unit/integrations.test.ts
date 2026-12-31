import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import nock from 'nock';
import { createClient } from '../../src/index.ts';
import { createIntegrationsModule } from '../../src/modules/integrations.ts';

describe('Core Integrations - InvokeLLM', () => {
  let base44: ReturnType<typeof createClient>;
  let scope: nock.Scope;
  const appId = 'test-app-id';
  const serverUrl = 'https://base44.app';

  beforeEach(() => {
    base44 = createClient({
      serverUrl,
      appId,
    });

    scope = nock(serverUrl);
  });

  afterEach(() => {
    nock.cleanAll();
  });

  test('InvokeLLM should pass model parameter to the API', async () => {
    const params = {
      prompt: 'Explain quantum computing',
      model: 'gpt_5',
    };

    scope
      .post(`/api/apps/${appId}/integration-endpoints/Core/InvokeLLM`, params)
      .reply(200, 'Quantum computing uses qubits...');

    const result = await base44.integrations.Core.InvokeLLM(params);
    expect(result).toBe('Quantum computing uses qubits...');
    expect(scope.isDone()).toBe(true);
  });

  test('InvokeLLM should work without model parameter', async () => {
    const params = {
      prompt: 'Explain quantum computing',
    };

    scope
      .post(`/api/apps/${appId}/integration-endpoints/Core/InvokeLLM`, params)
      .reply(200, 'Quantum computing uses qubits...');

    const result = await base44.integrations.Core.InvokeLLM(params);
    expect(result).toBe('Quantum computing uses qubits...');
    expect(scope.isDone()).toBe(true);
  });

  test('InvokeLLM should pass model alongside other optional parameters', async () => {
    const params = {
      prompt: 'Analyze this text',
      model: 'claude_sonnet_4_6' as const,
      response_json_schema: {
        type: 'object',
        properties: {
          sentiment: { type: 'string' },
        },
      },
    };

    const mockResponse = { sentiment: 'positive' };

    scope
      .post(`/api/apps/${appId}/integration-endpoints/Core/InvokeLLM`, params)
      .reply(200, mockResponse);

    const result = await base44.integrations.Core.InvokeLLM(params);
    expect(result).toEqual(mockResponse);
    expect(scope.isDone()).toBe(true);
  });
});

describe('Core Integrations - bucket file calls', () => {
  const appId = 'test-app-id';

  // Calls the module with a stub axios and returns what it posted.
  async function capturePost(endpoint: string, params: Record<string, any>) {
    const post = vi.fn().mockResolvedValue({ file_uri: 'private/app/file.pdf' });
    const integrations = createIntegrationsModule({ post } as any, appId);
    await integrations.Core[endpoint](params);
    expect(post).toHaveBeenCalledTimes(1);
    const [url, body, config] = post.mock.calls[0];
    return { url, body, config };
  }

  test('UploadPrivateFile sends bucket as text and data as JSON text', async () => {
    const file = new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' });
    const data = { customer_id: 'cus_123', tags: ['a', 'b'], nested: { paid: false, amount: 12.5 } };

    const { url, body, config } = await capturePost('UploadPrivateFile', {
      file,
      bucket: 'invoices',
      data,
    });

    expect(url).toBe(`/apps/${appId}/integration-endpoints/Core/UploadPrivateFile`);
    expect(config.headers['Content-Type']).toBe('multipart/form-data');
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get('bucket')).toBe('invoices');
    expect(typeof form.get('data')).toBe('string');
    expect(form.get('data')).not.toBe('[object Object]');
    expect(JSON.parse(form.get('data') as string)).toEqual(data);
    const sentFile = form.get('file') as File;
    expect(sentFile).toBeInstanceOf(File);
    expect(sentFile.name).toBe('invoice.pdf');
  });

  test('multipart encoding of strings, numbers, and booleans is unchanged', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadPrivateFile', {
      file,
      name: 'report',
      count: 3,
      flag: true,
    });
    const form = body as FormData;
    expect(form.get('name')).toBe('report');
    expect(form.get('count')).toBe('3');
    expect(form.get('flag')).toBe('true');
  });

  test('UploadPrivateFile without bucket sends only the file', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadPrivateFile', { file });
    const form = body as FormData;
    expect([...form.keys()]).toEqual(['file']);
  });

  test.each(['UploadPublicFile', 'UploadFile'])('%s sends bucket and JSON metadata', async (endpoint) => {
    const file = new File(['png'], 'shoe.png', { type: 'image/png' });
    const data = { sku: 'SKU-1' };
    const { url, body, config } = await capturePost(endpoint, { file, bucket: 'Products', data });
    expect(url).toBe(`/apps/${appId}/integration-endpoints/Core/${endpoint}`);
    expect(config.headers['Content-Type']).toBe('multipart/form-data');
    const form = body as FormData;
    expect(form.get('bucket')).toBe('Products');
    expect(JSON.parse(form.get('data') as string)).toEqual(data);
    expect((form.get('file') as File).name).toBe('shoe.png');
  });

  test('UploadFile without a bucket sends only the file', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadFile', { file });
    expect([...(body as FormData).keys()]).toEqual(['file']);
  });

  test('file management calls send IDs and pagination as JSON', async () => {
    const file_id = '6b280d6c454c3030b44780bf';
    const core = createClient({ serverUrl: 'https://base44.app', appId }).integrations.Core;
    const path = `/api/apps/${appId}/integration-endpoints/Core`;
    const list = { bucket: 'Receipts', limit: 50, cursor: 'c1' };
    const file = {
      file_id, bucket: list.bucket, file_uri: 'mp/private/app/file.pdf', name: 'file.pdf',
      size: 42, content_type: 'application/pdf', created_date: '2026-03-01T00:00:00Z',
      created_by_id: null, data: {}, visibility: 'private', folder: null,
    };
    const data = { paid: true };
    const upload = { file_id, file_uri: file.file_uri };
    const link = { signed_url: 'https://example.com/receipt.pdf' };
    const scope = nock('https://base44.app')
      .post(`${path}/ListFiles`, list).reply(200, { files: [file], next_cursor: null })
      .post(`${path}/CreateFileSignedUrl`, { file_id, expires_in: 600 }).reply(200, link)
      .post(`${path}/CreateFileSignedUrl`, { file_uri: file.file_uri }).reply(200, link)
      .post(`${path}/CreateFileSignedUrl`, upload).reply(200, link)
      .post(`${path}/UpdateFile`, { file_id, data }).reply(200, { file_id, updated: true })
      .post(`${path}/DeleteFile`, { file_id }).reply(200, { file_id, deleted: true });
    const page = await core.ListFiles(list);
    expect(page).toEqual({ files: [file], next_cursor: null });
    const id = page.files[0].file_id;
    expect(await core.CreateFileSignedUrl({ file_id: id, expires_in: 600 })).toEqual(link);
    expect(await core.CreateFileSignedUrl({ file_uri: file.file_uri })).toEqual(link);
    expect(await core.CreateFileSignedUrl(upload)).toEqual(link);
    expect(await core.UpdateFile({ file_id: id, data })).toEqual({ file_id, updated: true });
    expect(await core.DeleteFile({ file_id: id })).toEqual({ file_id, deleted: true });
    expect(scope.isDone()).toBe(true);
  });
});
