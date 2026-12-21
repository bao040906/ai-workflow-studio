export interface FileProduct { title: string; productUrl: string; imageUrl: string; sku: string; source: string }
export interface FileInputResult { products: FileProduct[]; warnings: string[] }
const MAX_BYTES = 10 * 1024 * 1024;

export function publicUrl(value: string, base?: string): string {
  const url = new URL(value, base);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || !host.includes('.')
    || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local') || host.endsWith('.localhost')) throw Error('Link phải là HTTPS công khai.');
  url.hash = '';
  return url.href;
}

function publicImageUrl(value: string, base: string): string {
  const candidate = value.trim();
  // WHATWG URL treats "https:files/..." as a relative URL when a base is supplied.
  // Reject scheme-like values unless they are an explicit HTTPS URL; normal relative paths remain valid.
  if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^https:\/\//i.test(candidate)) throw Error('URL ảnh có scheme không hợp lệ.');
  return publicUrl(candidate, base);
}

function firstPublicImageUrl(values: unknown[], base: string): string {
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue;
    try { return publicImageUrl(value, base); } catch { /* Try the next image source. */ }
  }
  return '';
}

export async function fetchInputText(url: string): Promise<string> {
  const response = await fetch(publicUrl(url), { credentials: 'omit', signal: AbortSignal.timeout(45000) });
  if (!response.ok) throw Error(`Không đọc được link (HTTP ${response.status}).`);
  publicUrl(response.url || url);
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw Error('File vượt 10 MB.');
  if (!response.body) throw Error('Link không trả nội dung.');
  const reader = response.body.getReader(); const decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    while (true) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel(); throw Error('File vượt 10 MB.'); }
      text += decoder.decode(part.value, { stream: true });
    }
    return text + decoder.decode();
  } finally { reader.releaseLock(); }
}

export function parseFileRecords(text: string): Record<string, any>[] {
  text = text.replace(/^\uFEFF/, '').trim();
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error('File vượt 10 MB.');
  if (/^[\[{]/.test(text)) {
    const data = JSON.parse(text);
    const rows = Array.isArray(data) ? data : data.products || data.items || data.data;
    if (!Array.isArray(rows)) throw Error('JSON cần danh sách products/items hoặc một mảng sản phẩm.');
    return rows.map(row => typeof row === 'string' ? { url: row } : row).filter(row => row && typeof row === 'object');
  }
  // Quoted CSV supports embedded commas/newlines and escaped quotation marks.
  const firstLine = text.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(';') ? ';' : ',';
  if (/(title|name|url|link|handle|tên|tên_sản_phẩm)/i.test(firstLine) && firstLine.includes(delimiter) && !/^https?:/i.test(firstLine)) {
    const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"' && quoted && text[i+1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = !quoted;
      else if (c === delimiter && !quoted) { row.push(cell); cell = ''; }
      else if ((c === '\n' || c === '\r') && !quoted) {
        if (c === '\r' && text[i+1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (quoted) throw Error('CSV thiếu dấu đóng ngoặc kép.');
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const headers = (rows.shift() || []).map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
    // Shopify exports omit the product title on additional image/variant rows.
    let carry: Record<string, any> = {};
    return rows.map(values => {
      const record = Object.fromEntries(headers.map((h, i) => [h, values[i]?.trim() || '']));
      if (record.handle && record.handle === carry.handle) for (const key of ['title', 'product_url']) record[key] ||= carry[key];
      carry = record; return record;
    });
  }
  const urls = text.match(/https:\/\/[^\s<>"'\])]+/gi) || [];
  return urls.map(url => ({ url: url.replace(/[.,;]+$/, '') }));
}

function first(row: Record<string, any>, keys: string[]): string {
  for (const key of keys) if (typeof row[key] === 'string' && row[key].trim()) return row[key].trim();
  return '';
}

export function readProductPage(html: string, pageUrl: string): Partial<FileProduct> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const candidates: any[] = [];
  const visit = (value: any) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if ([value['@type']].flat().includes('Product')) candidates.push(value);
    if (value['@graph']) visit(value['@graph']);
    if (value.mainEntity) visit(value.mainEntity);
  };
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { visit(JSON.parse(script.textContent || '')); } catch { /* Fall back to page metadata. */ }
  }
  const product = candidates[0];
  const meta = (key: string) => doc.querySelector(`meta[property="${key}"],meta[name="${key}"]`)?.getAttribute('content') || '';
  const image = [product?.image].flat()[0];
  const imageCandidates: unknown[] = typeof image === 'string' ? [image] : [image?.url, image?.contentUrl];
  // Keep JSON-LD first, then use the standard OG image and Shopify secure URL metadata.
  const imageUrl = firstPublicImageUrl(imageCandidates, pageUrl)
    || firstPublicImageUrl([meta('og:image'), meta('og:image:secure_url')], pageUrl);
  // OG fallback requires a product page, not a collection/home page preview.
  const isProduct = !!product || meta('og:type').includes('product') || /\/products?\//.test(new URL(pageUrl).pathname);
  if (!isProduct) throw Error('Link chưa xác định được là trang sản phẩm.');
  return {
    title: String(product?.name || meta('og:title') || doc.querySelector('h1')?.textContent || '').trim(),
    imageUrl, sku: String(product?.sku || ''), productUrl: pageUrl,
  };
}

export async function readFileProducts(text: string, progress?: (message: string) => void, fetchText: (url: string) => Promise<string> = fetchInputText): Promise<FileInputResult> {
  const records = parseFileRecords(text);
  if (!records.length) throw Error('Không tìm thấy dữ liệu hoặc link sản phẩm trong file.');
  const products: FileProduct[] = [], warnings: string[] = [], seen = new Set<string>();
  for (let index = 0; index < Math.min(records.length,300) && products.length < 30; index++) {
    const raw = records[index];
    try {
      let productUrl = first(raw, ['product_url','productUrl','url','link','product_link','onlineStoreUrl']);
      let title = first(raw, ['title','name','product_title','product_name','Title','tên_sản_phẩm','tên']);
      let imageUrl = first(raw, ['image_url','imageUrl','image_src','image','Image Src','image_src','featured_image'])
        || raw.image?.src || raw.images?.[0]?.src || raw.images?.[0]?.url || (typeof raw.images?.[0] === 'string' ? raw.images[0] : '');
      let sku = first(raw, ['sku','variant_sku','Variant SKU']);
      const source = first(raw, ['source','site','domain']);
      if (!productUrl && raw.handle && source) productUrl = `https://${source.replace(/^https?:\/\//, '').replace(/\/$/, '')}/products/${raw.handle}`;
      productUrl = publicUrl(productUrl);
      const key = new URL(productUrl); key.search = '';
      if (seen.has(key.href)) continue;
      progress?.(`Đọc sản phẩm ${products.length + 1}/30 · ${title || productUrl}`);
      if (!title || !imageUrl) {
        const details = readProductPage(await fetchText(productUrl), productUrl);
        title ||= details.title || ''; imageUrl ||= details.imageUrl || ''; sku ||= details.sku || '';
      }
      if (!title || !imageUrl) throw Error('Thiếu tên hoặc ảnh sản phẩm.');
      imageUrl = publicImageUrl(imageUrl, productUrl);
      seen.add(key.href);
      products.push({ title: title.replace(/\s+/g,' ').slice(0,500), productUrl, imageUrl, sku: sku || `FILE-${products.length + 1}`, source: new URL(productUrl).hostname });
    } catch (error: any) { warnings.push(`Dòng ${index + 1}: ${error.message}`); }
  }
  if (!products.length) throw Error(`Không có sản phẩm hợp lệ. ${warnings.slice(0,3).join(' ')}`);
  return { products, warnings };
}
