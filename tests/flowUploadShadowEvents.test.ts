// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { attachFlowFileInPage, normalizeFlowUploadResult } from '../src/providers/flow/mediaTransport';

it('keeps the requested asset name when Chromium omits an async injection result', () => {
  expect(normalizeFlowUploadResult(undefined, 'reference-image.jpg')).toEqual({ name: 'reference-image.jpg' });
});

it('uses the actual injected filename when Chromium returns it', () => {
  expect(normalizeFlowUploadResult({ name: 'uploaded-reference.jpg' }, 'fallback.jpg')).toEqual({ name: 'uploaded-reference.jpg' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('sends Flow file input events through the uploader shadow root and returns the synchronous handshake', () => {
  vi.stubGlobal('location', new URL('https://flow.google.com/project/test'));

  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const upload = document.createElement('button');
  upload.textContent = 'Upload image';
  upload.getBoundingClientRect = () => ({ x: 0, y: 0, width: 100, height: 30, top: 0, right: 100, bottom: 30, left: 0, toJSON: () => ({}) });
  upload.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    shadow.append(input);
    input.click();
  });
  document.body.append(host, upload);

  const observed: string[] = [];
  document.addEventListener('input', (event) => observed.push(`${event.type}:${event.composed}`));
  document.addEventListener('change', (event) => observed.push(`${event.type}:${event.composed}`));

  const result = attachFlowFileInPage({
    id: 'canvas-ref',
    name: 'reference.png',
    mimeType: 'image/png',
    base64: btoa('image-bytes'),
  }, 'upload-request-1');

  expect(result).toEqual({ id: 'upload-request-1', name: 'reference.png', state: 'dispatched' });
  expect(shadow.querySelector<HTMLInputElement>('input')?.files?.[0]?.name).toBe('reference.png');
  expect(observed).toEqual(['input:true', 'change:true']);
});

it('intercepts a file input that already exists inside an open shadow root', () => {
  vi.stubGlobal('location', new URL('https://flow.google.com/project/test'));
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.png,.jpg,.jpeg,.webp,.mp4';
  shadow.append(input);
  const upload = document.createElement('button');
  upload.innerHTML = '<mat-icon>upload</mat-icon><span class="sidebar-footer-btn-text">Tải nội dung nghe nhìn lên</span>';
  upload.getBoundingClientRect = () => ({ x: 0, y: 0, width: 100, height: 30, top: 0, right: 100, bottom: 30, left: 0, toJSON: () => ({}) });
  const uploadClick = vi.fn();
  upload.addEventListener('click', uploadClick);
  document.body.append(host, upload);

  const observed: string[] = [];
  input.addEventListener('input', () => observed.push('input'));
  input.addEventListener('change', () => observed.push('change'));
  const result = attachFlowFileInPage({
    id: 'canvas-ref', name: 'shadow-input.png', mimeType: 'image/png', base64: btoa('image-bytes'),
  }, 'shadow-upload-1');

  expect(result).toMatchObject({ id: 'shadow-upload-1', name: 'shadow-input.png', state: 'dispatched' });
  expect(input.files?.[0]?.name).toBe('shadow-input.png');
  expect(observed).toEqual(['input', 'change']);
  expect(uploadClick).not.toHaveBeenCalled();
});

it('intercepts Flow file inputs that open the picker through showPicker()', () => {
  vi.stubGlobal('location', new URL('https://flow.google.com/project/test'));
  const originalShowPicker = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'showPicker');
  const showPicker = vi.fn();
  Object.defineProperty(HTMLInputElement.prototype, 'showPicker', { configurable: true, writable: true, value: showPicker });
  const upload = document.createElement('button');
  upload.textContent = 'Upload image';
  upload.getBoundingClientRect = () => ({ x: 0, y: 0, width: 100, height: 30, top: 0, right: 100, bottom: 30, left: 0, toJSON: () => ({}) });
  upload.addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    document.body.append(input);
    input.showPicker();
  });
  document.body.append(upload);

  const result = attachFlowFileInPage({
    id: 'canvas-ref', name: 'show-picker.png', mimeType: 'image/png', base64: btoa('image-bytes'),
  }, 'show-picker-upload');

  expect(result).toMatchObject({ id: 'show-picker-upload', state: 'dispatched' });
  expect(document.querySelector<HTMLInputElement>('input')?.files?.[0]?.name).toBe('show-picker.png');
  expect(showPicker).not.toHaveBeenCalled();
  if (originalShowPicker) Object.defineProperty(HTMLInputElement.prototype, 'showPicker', originalShowPicker);
  else delete (HTMLInputElement.prototype as any).showPicker;
});
