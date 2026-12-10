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

  test('UploadFile sends bucket, folder, and data as form fields', async () => {
    const file = new File(['png'], 'shoe.png', { type: 'image/png' });
    const data = { sku: 'SKU-1' };
    const { url, body, config } = await capturePost('UploadFile', {
      file,
      bucket: 'product-images',
      folder: 'shoes/summer',
      data,
    });
    expect(url).toBe(`/apps/${appId}/integration-endpoints/Core/UploadFile`);
    expect(config.headers['Content-Type']).toBe('multipart/form-data');
    const form = body as FormData;
    expect(form.get('bucket')).toBe('product-images');
    expect(form.get('folder')).toBe('shoes/summer');
    expect(JSON.parse(form.get('data') as string)).toEqual(data);
    expect((form.get('file') as File).name).toBe('shoe.png');
  });

  test('UploadFile without bucket or folder sends only the file', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadFile', { file });
    expect([...(body as FormData).keys()]).toEqual(['file']);
  });

  test('UploadPrivateFile sends folder as text', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadPrivateFile', { file, bucket: 'invoices', folder: '2026/march' });
    expect((body as FormData).get('folder')).toBe('2026/march');
  });

  test('rls is sent as JSON text on uploads when passed', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const rls = { read: { created_by_id: '{{user.id}}' } };
    for (const endpoint of ['UploadFile', 'UploadPrivateFile']) {
      const { body } = await capturePost(endpoint, { file, rls });
      const form = body as FormData;
      expect(typeof form.get('rls')).toBe('string');
      expect(JSON.parse(form.get('rls') as string)).toEqual(rls);
    }
  });

  test('rls is not sent on uploads when omitted', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    for (const endpoint of ['UploadFile', 'UploadPrivateFile']) {
      const { body } = await capturePost(endpoint, { file, bucket: 'b' });
      expect((body as FormData).has('rls')).toBe(false);
    }
  });

  test('UpdateFile sends rls when passed, passes null through, and omits it otherwise', async () => {
    const rls = { delete: { created_by_id: '{{user.id}}' } };
    const set = await capturePost('UpdateFile', { file_uri: 'private/app/f', rls });
    expect(set.body).toEqual({ file_uri: 'private/app/f', rls });

    const cleared = await capturePost('UpdateFile', { file_uri: 'private/app/f', rls: null });
    expect(cleared.body).toEqual({ file_uri: 'private/app/f', rls: null });
    expect(JSON.parse(JSON.stringify(cleared.body))).toHaveProperty('rls', null);

    const omitted = await capturePost('UpdateFile', { file_uri: 'private/app/f', data: {} });
    expect(omitted.body).not.toHaveProperty('rls');
  });

  test('rls null on an upload is sent as JSON null', async () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const { body } = await capturePost('UploadPrivateFile', { file, rls: null });
    expect(JSON.parse((body as FormData).get('rls') as string)).toBeNull();
  });

  test('UpdateFile, DeleteFile, and ListFiles send JSON bodies', async () => {
    const update = {
      file_uri: 'private/app/file.pdf',
      data: { status: 'paid' },
      bucket: 'invoices',
      folder: '2026/march',
    };
    const updated = await capturePost('UpdateFile', update);
    expect(updated.url).toBe(`/apps/${appId}/integration-endpoints/Core/UpdateFile`);
    expect(updated.body).toEqual(update);
    expect(updated.config.headers['Content-Type']).toBe('application/json');

    const deleted = await capturePost('DeleteFile', { file_uri: 'private/app/file.pdf' });
    expect(deleted.url).toBe(`/apps/${appId}/integration-endpoints/Core/DeleteFile`);
    expect(deleted.body).toEqual({ file_uri: 'private/app/file.pdf' });

    const list = { bucket: 'invoices', limit: 50, cursor: 'c1', folder: '2026/march' };
    const listed = await capturePost('ListFiles', list);
    expect(listed.url).toBe(`/apps/${appId}/integration-endpoints/Core/ListFiles`);
    expect(listed.body).toEqual(list);
    expect(listed.config.headers['Content-Type']).toBe('application/json');
  });
});
