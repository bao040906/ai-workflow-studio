import { it, expect, vi } from 'vitest';
import { canonicalizeFlowMediaUrl, encodeFlowImage, prepareFlowImageForTab, readFlowAsbImageInPage } from '../src/providers/flow/mediaTransport';

it('reads an old Flow image from the Flow page for upload into the current project', async () => {
  vi.stubGlobal('location', { hostname: 'flow.google.com' });
  const fetcher = vi.fn().mockResolvedValue({
    ok: true,
    url: 'https://flow.google.com/asb/old-image',
    headers: { get: () => 'image/png' },
    blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    const result = await readFlowAsbImageInPage('https://flow.google.com/asb/old-image');
    expect(fetcher).toHaveBeenCalledWith('https://flow.google.com/asb/old-image', { credentials: 'include' });
    expect(result.mimeType).toBe('image/png');
    expect(atob(result.base64)).toBe(String.fromCharCode(137, 80, 78, 71));
    await expect(readFlowAsbImageInPage('https://other.example/asb/image')).rejects.toThrow('FLOW_REFERENCE_INVALID_ASB_URL');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('Chrome JSON messaging preserves reference bytes and MIME', async () => {
  const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  const wire = JSON.parse(JSON.stringify(await encodeFlowImage({ id: 'start', name: 'start.png', blob })));
  expect(atob(wire.base64)).toBe(String.fromCharCode(137, 80, 78, 71));
  expect(wire.mimeType).toBe('image/png');
});

it('rejects unsupported reference files and oversize files before sending', async () => {
  await expect(encodeFlowImage({ id: 'bad', blob: new Blob(['svg'], { type: 'image/svg+xml' }) })).rejects.toThrow('FORMAT');
  await expect(
    encodeFlowImage({ id: 'big', blob: new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: 'image/png' }) })
  ).rejects.toThrow('TOO_LARGE');
});

it('recognizes PNG bytes when the server provides generic MIME', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
  const wire = await encodeFlowImage({ id: 'generic', blob: new Blob([bytes], { type: 'application/octet-stream' }) });
  expect(wire.mimeType).toBe('image/png');
  expect(atob(wire.base64!)).toBe(String.fromCharCode(...bytes));
});

it('reports a product webpage rather than pretending it is an image', async () => {
  await expect(
    encodeFlowImage({ id: 'page', blob: new Blob(['<!doctype html><html>product</html>'], { type: 'text/html' }) })
  ).rejects.toThrow('FLOW_REFERENCE_IS_WEBPAGE');
});

it('reports the actual unsupported MIME without merely renaming the file', async () => {
  await expect(encodeFlowImage({ id: 'avif', blob: new Blob(['avif'], { type: 'image/avif' }) })).rejects.toThrow(
    'received image/avif'
  );
});

it('a) Flow /asb/ URL with name and existingName never calls fetch() and preserves metadata', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const wire = await encodeFlowImage({
      id: 'ref-named',
      url: 'https://flow.google.com/asb/nail-finished-001',
      name: 'Finished nail asset',
      existingName: 'Finished nail asset',
      mimeType: 'image/png',
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(wire.url).toBe('https://flow.google.com/asb/nail-finished-001');
    expect(wire.name).toBe('Finished nail asset');
    expect(wire.existingName).toBe('Finished nail asset');
    expect(wire.base64).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('b) Flow /asb/ URL with url only never calls fetch() and preserves url for DOM resolution', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const wireFromObj = await encodeFlowImage({
      id: 'ref-url-only',
      url: 'https://flow.google.com/asb/nail-finished-002',
    });
    const wireFromStr = await encodeFlowImage('https://flow.google.com/asb/nail-finished-003', 'ref-str');
    expect(fetcher).not.toHaveBeenCalled();
    expect(wireFromObj).toEqual({
      id: 'ref-url-only',
      name: '',
      url: 'https://flow.google.com/asb/nail-finished-002',
      mimeType: 'image/png',
    });
    expect(wireFromStr).toEqual({
      id: 'ref-str',
      name: '',
      url: 'https://flow.google.com/asb/nail-finished-003',
      mimeType: 'image/png',
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('c) canonicalizes Flow thumbnail URLs across =s512-rw, =w1024, and query params', () => {
  expect(canonicalizeFlowMediaUrl('https://flow.google.com/asb/asset123=s512-rw?authuser=0')).toBe(
    'https://flow.google.com/asb/asset123'
  );
  expect(canonicalizeFlowMediaUrl('https://flow.google.com/asb/asset123=s1024')).toBe(
    'https://flow.google.com/asb/asset123'
  );
  expect(canonicalizeFlowMediaUrl('https://flow.google.com/asb/asset123=w800-h600-rw')).toBe(
    'https://flow.google.com/asb/asset123'
  );
});

it('d) base64 reference image preserves bytes for fresh upload without calling fetch()', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const b64 = btoa('png-binary-payload');
    const wire = await encodeFlowImage({
      id: 'upload-b64',
      name: 'custom-nail.png',
      mimeType: 'image/png',
      base64: `data:image/png;base64,${b64}`,
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(wire.base64).toBe(b64);
    expect(wire.mimeType).toBe('image/png');
    expect(wire.name).toContain('custom-nail.png');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('uses credentials:omit only for external non-Flow URLs', async () => {
  const fetcher = vi.fn(
    async () => new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }))
  );
  vi.stubGlobal('fetch', fetcher);
  try {
    await encodeFlowImage({ id: 'external', url: 'https://dragonnail.com/cdn/image.png' });
    expect(fetcher).toHaveBeenLastCalledWith('https://dragonnail.com/cdn/image.png', { credentials: 'omit' });
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps public image URLs intact until the Flow tab opens its upload picker', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const url = 'https://dragonnail.com/cdn/shop/files/reference.jpg?v=2';
    const wire = await prepareFlowImageForTab({
      id: 'workflow-ref-0',
      name: 'reference.jpg',
      url,
      mimeType: 'image/jpeg',
      base64: btoa('stale-or-duplicated-payload'),
    });
    expect(wire).toMatchObject({
      id: 'workflow-ref-0',
      name: 'reference.jpg',
      mimeType: 'image/jpeg',
      url,
    });
    expect(wire.base64).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('prepares local data URL references with searchable upload names', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const value = { id: 'workflow-ref-0', url: `data:image/webp;base64,${btoa('local-image')}` };
    const first = await prepareFlowImageForTab(value);
    const second = await prepareFlowImageForTab(value);
    expect(first.name).toMatch(/^ai-studio-workflow-ref-0-[\w-]+-reference\.webp$/);
    expect(second.name).not.toBe(first.name);
    expect(first.base64).toBe(btoa('local-image'));
    expect(first.url).toBeUndefined();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('gives separate upload attempts unique names so old search results cannot match', async () => {
  const value = { id: 'same', blob: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }) };
  expect((await encodeFlowImage(value)).name).not.toBe((await encodeFlowImage(value)).name);
  const priorName = 'ai-studio-same-older-reference.png';
  const repeated = { id: 'same', name: priorName, blob: value.blob };
  const first = await encodeFlowImage(repeated);
  const second = await encodeFlowImage(repeated);
  expect(first.name).not.toBe(priorName);
  expect(first.name).not.toBe(second.name);
});

it('decodes local data:image/jpeg and data:image/webp URLs without calling fetch()', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const jpg = await encodeFlowImage({ id: 'j', url: `data:image/jpeg;base64,${btoa('jpg-bytes')}` });
    const webp = await encodeFlowImage({ id: 'w', url: `data:image/webp;base64,${btoa('webp-bytes')}` });
    expect(fetcher).not.toHaveBeenCalled();
    expect(jpg.mimeType).toBe('image/jpeg');
    expect(webp.mimeType).toBe('image/webp');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('rejects empty 0-byte response and login-page redirect with specific error codes', async () => {
  const emptyFetch = vi.fn(async () => new Response(new Blob([], { type: 'image/png' }), { status: 200 }));
  vi.stubGlobal('fetch', emptyFetch);
  try {
    await expect(encodeFlowImage({ id: 'empty', url: 'https://cdn.example.com/empty.png' })).rejects.toThrow(
      'FLOW_REFERENCE_EMPTY_RESPONSE'
    );
  } finally {
    vi.unstubAllGlobals();
  }

  const loginFetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    redirected: true,
    url: 'https://accounts.google.com/ServiceLogin?continue=https://flow.google.com/',
    headers: new Headers({ 'content-type': 'text/html' }),
    blob: async () => new Blob(['<!doctype html><html>Sign in</html>'], { type: 'text/html' }),
  }));
  vi.stubGlobal('fetch', loginFetch);
  try {
    await expect(encodeFlowImage({ id: 'auth', url: 'https://example.com/private-image' })).rejects.toThrow(
      'FLOW_REFERENCE_AUTH_REQUIRED'
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
