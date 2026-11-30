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

  test('UploadPrivateFile sends bucket and folder as text and data as JSON text', async () => {
    const file = new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' });
    const data = { customer_id: 'cus_123', tags: ['a', 'b'], nested: { paid: false, amount: 12.5 } };

    const { url, body, config } = await capturePost('UploadPrivateFile', {
      file,
      bucket: 'invoices',
      folder: '2026/Q3',
      data,
    });

    expect(url).toBe(`/apps/${appId}/integration-endpoints/Core/UploadPrivateFile`);
    expect(config.headers['Content-Type']).toBe('multipart/form-data');
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get('bucket')).toBe('invoices');
    expect(form.get('folder')).toBe('2026/Q3');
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

  test('UpdatePrivateFile, DeletePrivateFile, and ListPrivateFiles send JSON bodies', async () => {
    const update = { file_uri: 'private/app/file.pdf', folder: '2026/Q4', data: { status: 'paid' } };
    const updated = await capturePost('UpdatePrivateFile', update);
    expect(updated.url).toBe(`/apps/${appId}/integration-endpoints/Core/UpdatePrivateFile`);
    expect(updated.body).toEqual(update);
    expect(updated.config.headers['Content-Type']).toBe('application/json');

    const deleted = await capturePost('DeletePrivateFile', { file_uri: 'private/app/file.pdf' });
    expect(deleted.url).toBe(`/apps/${appId}/integration-endpoints/Core/DeletePrivateFile`);
    expect(deleted.body).toEqual({ file_uri: 'private/app/file.pdf' });

    const list = { bucket: 'invoices', folder: '2026', include_subfolders: true, limit: 50, cursor: 'c1' };
    const listed = await capturePost('ListPrivateFiles', list);
    expect(listed.url).toBe(`/apps/${appId}/integration-endpoints/Core/ListPrivateFiles`);
    expect(listed.body).toEqual(list);
    expect(listed.config.headers['Content-Type']).toBe('application/json');
  });
});
