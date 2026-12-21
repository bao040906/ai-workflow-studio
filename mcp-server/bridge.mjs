import {handleFileAgent,isFileAgentBusy} from './file-agent.mjs';
import {isEditorRunning} from './video-editor.mjs';
import {handleUpdates} from './updater.mjs';
/**
 * AI Workflow Studio - Local MCP (Model Context Protocol) Bridge Server
 * Persistent JSON synchronization & HTTP JSON-RPC 2.0 API for Antigravity & Claude Desktop.
 */

import http from 'http';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile,spawn } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { timingSafeEqual } from 'crypto';
import { streamAniNailCatalog, testAniNailConnection } from './aninail-shopify.mjs';
import { streamDragonCatalog, testDragonCatalogConnection } from './dragon-catalog.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local-only credentials without adding a dotenv dependency. The root
// .gitignore excludes this file; values already supplied by the process win.
function loadLocalEnvFile() {
  const filename = path.join(__dirname, '.env');
  if (!fs.existsSync(filename)) return;
  for (const line of fs.readFileSync(filename, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || match[1].startsWith('#') || process.env[match[1]]) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    process.env[match[1]] = value;
  }
}
loadLocalEnvFile();

const JOBS_FILE = process.env.MCP_JOBS_FILE || path.join(__dirname, 'shared-mcp-jobs.json');

const PORT = Number(process.env.MCP_PORT || 8765);
const HOST = '127.0.0.1';
const MAX_SHEET_BODY_BYTES = 8 * 1024 * 1024;
const execFileAsync = promisify(execFile);

async function postGoogleAppsScript(url, payload) {
  let target = url;
  let method = 'POST';
  let body = JSON.stringify(payload);
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetch(target, {
      method,
      redirect: 'manual',
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
      body: method === 'POST' ? body : undefined,
      // Leave headroom for a large catalog commit; Apps Script executions can
      // legitimately take several minutes when applying tens of thousands of rows.
      signal: AbortSignal.timeout(330_000),
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('CATALOG_SHEET_REDIRECT_INVALID');
    const redirected = new URL(location, target);
    if (redirected.protocol !== 'https:' || !['script.google.com', 'script.googleusercontent.com'].includes(redirected.hostname)) {
      throw new Error('CATALOG_SHEET_REDIRECT_REJECTED');
    }
    // Apps Script ContentService redirects the completed response to a one-time
    // googleusercontent URL. Match Fetch's POST redirect rules: 301/302/303
    // switch to GET; 307/308 preserve the original request body.
    if ([301, 302, 303].includes(response.status)) {
      method = 'GET';
      body = undefined;
    }
    target = redirected.href;
  }
  throw new Error('CATALOG_SHEET_REDIRECT_LIMIT');
}

function handleCatalogSheetRequest(req, res, pathname) {
  const routeActions = {
    '/catalog/sheet/test': 'test',
    '/catalog/sheet/stage': 'stage',
    '/catalog/sheet/finalize': 'finalize',
    '/catalog/sheet/selected': 'selected',
    '/catalog/sheet/ack': 'ack',
    '/catalog/sheet/fail': 'fail',
    '/catalog/sheet/pipeline': 'pipeline',
  };
  const action = routeActions[pathname];
  if (req.method !== 'POST' || !action) {
    res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, errorCode: 'CATALOG_BRIDGE_ROUTE_NOT_FOUND' }));
    return;
  }
  const endpoint = String(process.env.GOOGLE_SHEETS_WEBAPP_URL || '').trim();
  const syncToken = String(process.env.GOOGLE_SHEETS_SYNC_TOKEN || '').trim();
  if (!endpoint || !syncToken) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, errorCode: 'CATALOG_SHEET_NOT_CONFIGURED' }));
    return;
  }
  try {
    const parsedEndpoint = new URL(endpoint);
    if (parsedEndpoint.protocol !== 'https:' || parsedEndpoint.hostname !== 'script.google.com' || !/^\/macros\/s\/[^/]+\/exec\/?$/.test(parsedEndpoint.pathname)) throw new Error();
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, errorCode: 'CATALOG_SHEET_CONFIG_INVALID' }));
    return;
  }
  let body = '';
  let bytes = 0;
  let tooLarge = false;
  req.on('data', chunk => {
    if (tooLarge) return;
    bytes += chunk.length;
    if (bytes > MAX_SHEET_BODY_BYTES) {
      tooLarge = true;
      req.pause();
      res.writeHead(413, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ success: false, errorCode: 'CATALOG_SHEET_BATCH_TOO_LARGE' }));
      return;
    }
    body += chunk.toString('utf8');
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    try {
      const request = JSON.parse(body || '{}');
      if (request.action !== action) throw new Error('CATALOG_SHEET_ACTION_INVALID');
      const response = await postGoogleAppsScript(endpoint, { ...request, token: syncToken });
      const responseText = await response.text();
      let result;
      try { result = JSON.parse(responseText); } catch { throw new Error('CATALOG_SHEET_RESPONSE_INVALID'); }
      if (!response.ok || !result?.success) {
        const errorCode = /^[A-Z0-9_]+$/.test(String(result?.errorCode || '')) ? result.errorCode : 'CATALOG_SHEET_REQUEST_REJECTED';
        res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        const errorDetail = String(result?.errorDetail || '').replace(/[\r\n]/g, ' ').slice(0, 240);
        const requestId = String(result?.requestId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
        res.end(JSON.stringify({ success: false, errorCode, errorDetail, requestId }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(JSON.stringify({ success: true, result: result.result || result }));
    } catch (error) {
      const rawMessage = String(error?.message || 'Upstream request failed');
      const errorCode = /^[A-Z0-9_]+$/.test(rawMessage) ? rawMessage : 'CATALOG_SHEET_UPSTREAM_FAILED';
      const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const causeCode = String(error?.cause?.code || '');
      const errorDetail = (errorCode === 'CATALOG_SHEET_UPSTREAM_FAILED'
        ? `${String(error?.name || 'Error')}: ${rawMessage}${causeCode ? ` (${causeCode})` : ''}`
        : '')
        .replaceAll(syncToken, '[redacted]')
        .replaceAll(endpoint, '[Apps Script URL]')
        .replace(/[\r\n|]/g, ' ')
        .slice(0, 240);
      res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ success: false, errorCode, errorDetail, requestId }));
    }
  });
}

function sendA2Json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}

/** Apply the configured logo locally with argument-array execution and constrained paths. */
function handleA2Finalize(req, res) {
  let body = '';
  let size = 0;
  let tooLarge = false;
  req.on('data', chunk => {
    if (tooLarge) return;
    size += chunk.length;
    if (size > 32 * 1024) {
      tooLarge = true; req.pause();
      sendA2Json(res, 413, { success: false, errorCode: 'A2_REQUEST_TOO_LARGE' });
      return;
    }
    body += chunk.toString('utf8');
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    let temporaryPath = '';
    try {
      const request = JSON.parse(body || '{}');
      const runId = String(request.runId || '').trim();
      const sku = String(request.sku || '').normalize('NFKC').trim();
      const safeSku = sku.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 80);
      const dateKey = String(request.dateKey || '');
      if (!/^prun_[\w-]{8,100}$/.test(runId) || !safeSku || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)
          || new Date(`${dateKey}T00:00:00Z`).toISOString().slice(0, 10) !== dateKey) {
        return sendA2Json(res, 400, { success: false, errorCode: 'A2_FINALIZE_INPUT_INVALID' });
      }
      const ffmpeg = String(process.env.A2_FFMPEG_PATH || 'ffmpeg').trim();
      const ffprobe = String(process.env.A2_FFPROBE_PATH || 'ffprobe').trim();
      const logoPath = String(process.env.A2_LOGO_PATH || '').trim();
      const outputRoot = String(process.env.A2_OUTPUT_DIR || '').trim();
      const downloadRoot = String(process.env.A2_DOWNLOAD_DIR || path.join(os.homedir(), 'Downloads')).trim();
      if (!ffmpeg) return sendA2Json(res, 503, { success: false, errorCode: 'A2_FFMPEG_NOT_CONFIGURED' });
      if (!logoPath || !path.isAbsolute(logoPath)) return sendA2Json(res, 503, { success: false, errorCode: 'A2_LOGO_NOT_CONFIGURED' });
      if (!outputRoot || !path.isAbsolute(outputRoot)) return sendA2Json(res, 503, { success: false, errorCode: 'A2_OUTPUT_DIR_NOT_CONFIGURED' });
      if (!path.isAbsolute(downloadRoot)) return sendA2Json(res, 503, { success: false, errorCode: 'A2_DOWNLOAD_DIR_INVALID' });

      const sourcePath = await fs.promises.realpath(String(request.sourcePath || ''));
      const realDownloadRoot = await fs.promises.realpath(path.resolve(downloadRoot));
      const relativeSource = path.relative(realDownloadRoot, sourcePath);
      if (!relativeSource || relativeSource.startsWith('..') || path.isAbsolute(relativeSource)
          || path.extname(sourcePath).toLowerCase() !== '.mp4') {
        return sendA2Json(res, 400, { success: false, errorCode: 'A2_SOURCE_PATH_REJECTED' });
      }
      const sourceStat = await fs.promises.stat(sourcePath);
      if (!sourceStat.isFile() || sourceStat.size < 1024) return sendA2Json(res, 400, { success: false, errorCode: 'A2_SOURCE_VIDEO_INVALID' });
      const logoRealPath = await fs.promises.realpath(logoPath);
      if (!(await fs.promises.stat(logoRealPath)).isFile()) return sendA2Json(res, 400, { success: false, errorCode: 'A2_LOGO_INVALID' });
      const outputDirectory = path.resolve(outputRoot, dateKey, safeSku);
      const rootRelative = path.relative(path.resolve(outputRoot), outputDirectory);
      if (rootRelative.startsWith('..') || path.isAbsolute(rootRelative)) return sendA2Json(res, 400, { success: false, errorCode: 'A2_OUTPUT_PATH_REJECTED' });
      await fs.promises.mkdir(outputDirectory, { recursive: true });
      const finalPath = path.join(outputDirectory, `${safeSku}_1080p_logo.mp4`);
      temporaryPath = path.join(outputDirectory, `.aiws-${runId}-${Date.now()}.tmp.mp4`);
      const filter = '[1:v][0:v]scale2ref=w=main_w*0.18:h=main_h*0.18:force_original_aspect_ratio=decrease[logo][video];[video][logo]overlay=W-w-24:H-h-24[v]';
      await execFileAsync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath, '-i', logoRealPath,
        '-filter_complex', filter, '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'medium',
        '-crf', '18', '-c:a', 'copy', '-movflags', '+faststart', temporaryPath,
      ], { windowsHide: true, timeout: 900_000, maxBuffer: 1024 * 1024 });
      const outputStat = await fs.promises.stat(temporaryPath);
      if (outputStat.size < 1024) throw new Error('A2_OUTPUT_VIDEO_INVALID');
      const probe = await execFileAsync(ffprobe, [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', temporaryPath,
      ], { windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024 });
      const dimensions = String(probe.stdout || '').trim().split(/[x\r\n]+/).map(Number).filter(Number.isFinite);
      if (dimensions.length < 2 || Math.max(...dimensions) < 1080) throw new Error('A2_OUTPUT_RESOLUTION_INVALID');
      await fs.promises.rename(temporaryPath, finalPath);
      temporaryPath = '';
      return sendA2Json(res, 200, { success: true, result: {
        runId, resolution: dimensions.join('x'), bytes: outputStat.size,
        video1080Path: sourcePath, outputDirectory, finalPath,
      } });
    } catch (error) {
      if (temporaryPath) await fs.promises.rm(temporaryPath, { force: true }).catch(() => {});
      const message = String(error?.message || 'A2_FINALIZE_FAILED');
      const errorCode = /^[A-Z0-9_]+$/.test(message) ? message
        : error?.code === 'ENOENT' ? 'A2_TOOL_OR_FILE_NOT_FOUND'
        : error?.code === 'ETIMEDOUT' ? 'A2_FFMPEG_TIMEOUT'
        : 'A2_FINALIZE_FAILED';
      return sendA2Json(res, 500, { success: false, errorCode, errorDetail: message.slice(0, 240) });
    }
  });
}

// Read/write persistent shared jobs file
export function readSharedJobs() {
  try {
    if (fs.existsSync(JOBS_FILE)) {
      const data = fs.readFileSync(JOBS_FILE, 'utf-8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('[MCP Bridge] Error reading jobs file:', e.message);
  }
  return [];
}

export function writeSharedJobs(jobs) {
  try {
    fs.writeFileSync(JOBS_FILE, JSON.stringify(jobs, null, 2), 'utf-8');
  } catch (e) {
    console.error('[MCP Bridge] Error writing jobs file:', e.message);
  }
}

const SERVER_INFO = {
  name: 'ai-workflow-studio-bridge',
  version: '1.0.0',
};

const TOOLS = [
  {
    name: 'get_status',
    description: 'Get current AI Workflow Studio status, active providers, and queue capacity',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'submit_generation',
    description: 'Submit an AI Image or Video generation job to the unified extension queue',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Prompt text for generation' },
        mediaType: { type: 'string', enum: ['Image', 'Video'], default: 'Image' },
        provider: { type: 'string', enum: ['demo', 'flow', 'chatgpt', 'grok', 'gemini', 'muse'], default: 'demo' },
        ratio: { type: 'string', default: '16:9' },
        quantity: { type: 'number', default: 1 },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'get_queue_jobs',
    description: 'List current queued and active jobs with their status, outputs, and progress',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'run_workflow',
    description: 'Execute a saved visual workflow DAG by ID',
    inputSchema: {
      type: 'object',
      properties: {
        workflowId: { type: 'string', description: 'ID of the workflow to run' },
      },
      required: ['workflowId'],
    },
  },
];

export function handleToolCall(name, args) {
  const jobs = readSharedJobs();

  switch (name) {
    case 'get_status':
      return {
        ready: true,
        version: '1.0.0',
        providers: ['demo', 'flow', 'chatgpt', 'grok', 'gemini', 'muse'],
        activeJobs: jobs.filter((j) => j.state === 'running' || j.state === 'queued').length,
        totalPersistedJobs: jobs.length,
      };

    case 'submit_generation': {
      const newJob = {
        id: `mcp_job_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        owner: 'mcp',
        prompt: args.prompt,
        mediaType: args.mediaType || 'Image',
        provider: args.provider || 'demo',
        ratio: args.ratio || '16:9',
        quantity: args.quantity || 1,
        state: 'queued', // Extension claims and processes this
        claimedByExtension: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };

      jobs.unshift(newJob);
      writeSharedJobs(jobs);

      return {
        success: true,
        jobId: newJob.id,
        state: newJob.state,
        message: 'Task submitted and written to shared extension queue.',
      };
    }

    case 'get_queue_jobs':
      return {
        total: jobs.length,
        jobs: jobs.slice(0, 50),
      };

    case 'run_workflow': {
      const wfJob = {
        id: `mcp_wf_${Date.now()}`,
        owner: 'mcp_workflow',
        workflowId: args.workflowId,
        state: 'queued',
        claimedByExtension: false,
        createdAt: Date.now(),
      };
      jobs.unshift(wfJob);
      writeSharedJobs(jobs);

      return {
        success: true,
        jobId: wfJob.id,
        workflowId: args.workflowId,
        state: 'queued',
        message: `Workflow ${args.workflowId} queued for execution in extension.`,
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Stdio JSON-RPC Handler
function processJsonRpc(req) {
  const { id, method, params } = req;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: SERVER_INFO,
        capabilities: { tools: {} },
      },
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === 'tools/call') {
    try {
      const result = handleToolCall(params.name, params.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err.message },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    const req = JSON.parse(line);
    const res = processJsonRpc(req);
    console.log(JSON.stringify(res));
  } catch (e) {
    console.error('[MCP Stdio Error]', e);
  }
});

// Localhost HTTP server for Extension Sync
export const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  // Chrome's Local Network Access preflight applies to the health check too,
  // even though / is a simple GET. Allow extension callers to reach loopback.
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }

  const pathname = new URL(req.url || '/', `http://${HOST}:${PORT}`).pathname;
  if (pathname.startsWith('/updates/') || pathname.startsWith('/file-agent/') || pathname.startsWith('/aninail/') || pathname.startsWith('/dragon/') || pathname.startsWith('/catalog/sheet/') || pathname.startsWith('/pipeline/')) {
    const isUpdateRoute = pathname.startsWith('/updates/');
    const isFileAgentRoute = pathname.startsWith('/file-agent/');
    const isAniRoute = pathname.startsWith('/aninail/');
    const isDragonRoute = pathname.startsWith('/dragon/');
    const isPipelineRoute = pathname.startsWith('/pipeline/');
    const origin = String(req.headers.origin || '');
    const validOrigin = !origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
    if (!validOrigin) {
      res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ success: false, errorCode: isAniRoute ? 'ANI_BRIDGE_ORIGIN_REJECTED' : isDragonRoute ? 'DRAGON_BRIDGE_ORIGIN_REJECTED' : isPipelineRoute ? 'A2_BRIDGE_ORIGIN_REJECTED' : 'CATALOG_BRIDGE_ORIGIN_REJECTED' }));
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    if (req.headers['access-control-request-private-network'] === 'true') {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const validRoute = isUpdateRoute ? ['/updates/status','/updates/check','/updates/configure','/updates/install'].includes(pathname) : isFileAgentRoute ? ['/file-agent/choose-directory','/file-agent/check-directory','/file-agent/save-video','/file-agent/edit-list','/file-agent/edit-image','/file-agent/edit-start','/file-agent/edit-state','/file-agent/edit-stop'].includes(pathname) : isAniRoute ? ['/aninail/test', '/aninail/sync'].includes(pathname)
      : isDragonRoute ? ['/dragon/test', '/dragon/sync'].includes(pathname)
        : isPipelineRoute ? ['/pipeline/finalize'].includes(pathname)
          : ['/catalog/sheet/test', '/catalog/sheet/stage', '/catalog/sheet/finalize', '/catalog/sheet/selected', '/catalog/sheet/ack', '/catalog/sheet/fail', '/catalog/sheet/pipeline'].includes(pathname);
    if (req.method !== 'POST' || !validRoute) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, errorCode: isAniRoute ? 'ANI_BRIDGE_ROUTE_NOT_FOUND' : isDragonRoute ? 'DRAGON_BRIDGE_ROUTE_NOT_FOUND' : isPipelineRoute ? 'A2_BRIDGE_ROUTE_NOT_FOUND' : 'CATALOG_BRIDGE_ROUTE_NOT_FOUND' }));
      return;
    }

    const expected = String(process.env.ANINAIL_BRIDGE_TOKEN || '');
    const presented = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const expectedBuffer = Buffer.from(expected);
    const presentedBuffer = Buffer.from(presented);
    if (!expected) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, errorCode: isAniRoute || isDragonRoute ? 'ANI_BRIDGE_NOT_CONFIGURED' : 'CATALOG_BRIDGE_TOKEN_REQUIRED' }));
      return;
    }
    if (!presented || expectedBuffer.length !== presentedBuffer.length || !timingSafeEqual(expectedBuffer, presentedBuffer)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, errorCode: isAniRoute ? 'ANI_BRIDGE_TOKEN_INVALID' : isDragonRoute ? 'DRAGON_BRIDGE_TOKEN_INVALID' : 'CATALOG_BRIDGE_TOKEN_INVALID' }));
      return;
    }

    if(isUpdateRoute){handleUpdates(req,res,pathname,{
      assertIdle:()=>{if(isEditorRunning()||isFileAgentBusy())throw Error('UPDATE_AGENTS_BUSY');},
      restart:()=>{server.close(()=>{
        const logdir=path.join(__dirname,'.aiws-updater');fs.mkdirSync(logdir,{recursive:true});const log=fs.openSync(path.join(logdir,'bridge.log'),'a');
        const child=spawn(process.execPath,[__filename],{cwd:__dirname,env:process.env,detached:true,windowsHide:true,stdio:['ignore',log,log]});fs.closeSync(log);
        try{const marker=path.join(__dirname,'..','bridge-process.json'),record=JSON.parse(fs.readFileSync(marker,'utf8'));if(record.pid===process.pid&&path.resolve(record.bridge).toLowerCase()===__filename.toLowerCase())fs.writeFileSync(marker,JSON.stringify({...record,pid:child.pid},null,2));}catch{}
        child.unref();process.exit(0);
      });server.closeIdleConnections?.();}
    });return;}
    if (isFileAgentRoute) { handleFileAgent(req, res, pathname); return; }
    if (isPipelineRoute) {
      handleA2Finalize(req, res);
      return;
    }
    if (!isAniRoute && !isDragonRoute) {
      handleCatalogSheetRequest(req, res, pathname);
      return;
    }

    if (pathname === '/aninail/sync' || pathname === '/dragon/sync') {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const writeEvent = async event => {
        if (res.destroyed) return false;
        if (!res.write(`${JSON.stringify(event)}\n`)) {
          await new Promise(resolve => res.once('drain', resolve));
        }
        return !res.destroyed;
      };
      (async () => {
        try {
          const stream = pathname === '/aninail/sync' ? streamAniNailCatalog() : streamDragonCatalog();
          for await (const event of stream) {
            if (!await writeEvent(event)) break;
          }
        } catch (error) {
          const fallback = pathname === '/aninail/sync' ? 'ANI_BRIDGE_REQUEST_FAILED' : 'DRAGON_BRIDGE_REQUEST_FAILED';
          const errorCode = /^[A-Z0-9_]+$/.test(String(error?.message || '')) ? String(error.message) : fallback;
          await writeEvent({ type: 'error', errorCode });
        } finally {
          if (!res.destroyed) res.end();
        }
      })();
      return;
    }

    const task = isAniRoute ? testAniNailConnection() : testDragonCatalogConnection();
    task.then(result => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, result }));
    }).catch(error => {
      const fallback = isAniRoute ? 'ANI_BRIDGE_REQUEST_FAILED' : 'DRAGON_BRIDGE_REQUEST_FAILED';
      const errorCode = /^[A-Z0-9_]+$/.test(String(error?.message || '')) ? String(error.message) : fallback;
      const status = errorCode === 'DRAGON_CATALOG_MODE_INVALID' || errorCode === 'DRAGON_SHOPIFY_CONFIG_REQUIRED' || errorCode === 'DRAGON_SHOPIFY_DOMAIN_INVALID' || errorCode === 'ANI_SHOPIFY_CONFIG_REQUIRED' || errorCode === 'ANI_SHOPIFY_DOMAIN_INVALID' || errorCode.startsWith('DRAGON_API_NOT_CONFIGURED') || errorCode === 'DRAGON_API_URL_INVALID' ? 400
        : errorCode === 'ANI_BRIDGE_NOT_CONFIGURED' ? 503 : 502;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, errorCode }));
    });
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // GET /tasks: Extension fetches pending tasks to process
  if (req.method === 'GET' && req.url === '/tasks') {
    const jobs = readSharedJobs();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jobs }));
    return;
  }

  // POST /tasks/:id/update: Extension pushes back real completed status & outputs
  const updateMatch = req.url?.match(/^\/tasks\/([a-zA-Z0-9_-]+)\/update$/);
  if (req.method === 'POST' && updateMatch) {
    const taskId = updateMatch[1];
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const update = JSON.parse(body);
        const jobs = readSharedJobs();
        const target = jobs.find((j) => j.id === taskId);
        if (target) {
          target.state = update.state || target.state;
          target.outputs = update.outputs || target.outputs;
          target.error = update.error;
          target.updatedAt = Date.now();
          writeSharedJobs(jobs);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: !!target, updated: !!target }));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // POST /rpc: JSON-RPC over HTTP
  if (req.method === 'POST' && req.url === '/rpc') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const json = JSON.parse(body);
        const reply = processJsonRpc(json);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(reply));
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'AI Workflow Studio MCP Bridge Running', port: PORT }));
});

if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, HOST, () => {
    console.error(`[MCP Bridge] HTTP Server listening on http://${HOST}:${PORT}`);
  });
}
