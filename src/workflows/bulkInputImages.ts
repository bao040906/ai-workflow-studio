import { db, type StoredMedia } from '../storage/db';
import type { WorkflowDefinition } from './types';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_BYTES = 250 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 50_000_000;

const MIME_BY_SIGNATURE: Array<{ mime: string; bytes: number[]; offset?: number }> = [
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/webp', bytes: [0x52, 0x49, 0x46, 0x46], offset: 0 },
];

export interface StartImageNodeInfo {
  id: string;
  label: string;
  slug?: string;
  x: number;
  y: number;
  mediaName?: string;
}

export interface BulkImageReplacement {
  workflow: WorkflowDefinition;
  startNodeIds: string[];
  storedMediaIds: string[];
}

export function getStartImageNodes(workflow: WorkflowDefinition): StartImageNodeInfo[] {
  const hasInput = new Set(workflow.edges.map(edge => edge.target));
  return workflow.nodes
    .filter(node => node.data.type === 'reference_media' && !hasInput.has(node.id))
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id))
    .map(node => ({
      id: node.id,
      label: node.data.label,
      slug: node.data.slug,
      x: node.position.x,
      y: node.position.y,
      mediaName: node.data.config?.mediaName,
    }));
}

async function validateImage(file: File): Promise<{ mimeType: string; width: number; height: number }> {
  if (!(file instanceof Blob)) throw new Error('Every image must be a browser File or Blob.');
  if (file.size === 0) throw new Error('An image file is empty: ' + (file.name || 'unnamed file'));
  if (file.size > MAX_IMAGE_BYTES) throw new Error((file.name || 'Image') + ' exceeds the 10 MiB per-image limit.');

  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = MIME_BY_SIGNATURE.filter(signature => signature.bytes.every((byte, index) => head[(signature.offset || 0) + index] === byte));
  const mimeType = matches.find(signature => signature.mime === 'image/webp'
    ? head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
    : true)?.mime;
  if (!mimeType) throw new Error((file.name || 'File') + ' is not a valid PNG, JPEG, or WebP image.');
  if (file.type && file.type !== mimeType) throw new Error((file.name || 'Image') + ' has a file type that does not match its image data.');

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([file], { type: mimeType }));
  } catch {
    throw new Error((file.name || 'Image') + ' could not be decoded by the browser.');
  }
  const width = bitmap.width;
  const height = bitmap.height;
  bitmap.close();
  if (!width || !height || width * height > MAX_IMAGE_PIXELS) {
    throw new Error((file.name || 'Image') + ' has invalid or excessively large dimensions.');
  }
  return { mimeType, width, height };
}

export async function storeA1ImageDataUrl(
  dataUrl: string,
  name: string,
  jobId: string,
): Promise<{ id: string; name: string; mimeType: string }> {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!match) throw new Error('A1_CANVAS_IMAGE_DATA_INVALID');
  const encoded = match[2].replace(/\s/g, '');
  if (encoded.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8) throw new Error('IMAGE_TOO_LARGE');
  let binary: string;
  try { binary = atob(encoded); } catch { throw new Error('A1_CANVAS_IMAGE_DATA_INVALID'); }
  if (!binary.length || binary.length > MAX_IMAGE_BYTES) throw new Error('IMAGE_TOO_LARGE');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  const safeName = (name || 'product-reference.png').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180);
  const file = new File([bytes], safeName, { type: match[1] });
  const validated = await validateImage(file);
  const safeJob = jobId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 100);
  if (!safeJob) throw new Error('A1_CANVAS_JOB_ID_INVALID');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const safeHash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 20);
  const id = 'a1_canvas_' + safeJob + '_' + safeHash;
  await db.media.put({
    id, name: safeName, mimeType: validated.mimeType, size: file.size, data: file,
    createdAt: Date.now(), provenance: { source: 'upload', taskId: jobId },
  });
  return { id, name: safeName, mimeType: validated.mimeType };
}

function resetDownstream(workflow: WorkflowDefinition, sourceIds: Set<string>): WorkflowDefinition['nodes'] {
  const affected = new Set(sourceIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of workflow.edges) {
      if (affected.has(edge.source) && !affected.has(edge.target)) {
        affected.add(edge.target);
        changed = true;
      }
    }
  }
  return workflow.nodes.map(node => affected.has(node.id)
    ? { ...node, data: { ...node.data, status: 'idle', result: undefined, error: undefined, progress: undefined } }
    : node);
}

export async function replaceStartNodeImages(
  workflow: WorkflowDefinition,
  files: File[] | FileList,
): Promise<BulkImageReplacement> {
  const startNodes = getStartImageNodes(workflow);
  const selectedFiles = Array.from(files);
  if (!startNodes.length) throw new Error('This project has no start Image/Video reference nodes.');
  if (!selectedFiles.length) throw new Error('Select at least one image.');
  if (selectedFiles.length !== 1 && selectedFiles.length !== startNodes.length) {
    throw new Error('Select one image to reuse for all ' + startNodes.length + ' start nodes, or exactly ' + startNodes.length + ' images to map one per node.');
  }
  const totalBytes = selectedFiles.reduce((total, file) => total + file.size, 0);
  if (totalBytes > MAX_BATCH_BYTES) throw new Error('The selected images exceed the 250 MiB batch limit.');

  const validated = await Promise.all(selectedFiles.map(validateImage));
  const now = Date.now();
  const mediaRecords: StoredMedia[] = selectedFiles.map((file, index) => ({
    id: 'canvas_input_' + crypto.randomUUID(),
    name: file.name || 'canvas-reference-' + (index + 1) + '.' + validated[index].mimeType.split('/')[1],
    mimeType: validated[index].mimeType,
    size: file.size,
    data: file,
    createdAt: now,
    provenance: { source: 'upload' },
  }));
  await db.media.bulkPut(mediaRecords);

  const assignments = selectedFiles.length === 1
    ? startNodes.map(() => mediaRecords[0])
    : mediaRecords;
  const sourceIds = new Set(startNodes.map(node => node.id));
  const next = structuredClone(workflow);
  next.nodes = resetDownstream(next, sourceIds).map(node => {
    const index = startNodes.findIndex(start => start.id === node.id);
    if (index < 0) return node;
    const media = assignments[index];
    const config = { ...node.data.config, mediaId: media.id, mediaName: media.name, mediaUrl: undefined };
    return { ...node, data: { ...node.data, config } };
  });
  return { workflow: next, startNodeIds: [...sourceIds], storedMediaIds: mediaRecords.map(media => media.id) };
}

export async function storedBlobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Could not read the stored reference image.'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Stored reference image did not produce a data URL.'));
    reader.readAsDataURL(blob);
  });
}
