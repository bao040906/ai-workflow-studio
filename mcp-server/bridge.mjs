#!/usr/bin/env node
/**
 * AI Workflow Studio - Local MCP (Model Context Protocol) Bridge Server
 * Persistent JSON synchronization & HTTP JSON-RPC 2.0 API for Antigravity & Claude Desktop.
 */

import http from 'http';
import readline from 'readline';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const JOBS_FILE = process.env.MCP_JOBS_FILE || path.join(__dirname, 'shared-mcp-jobs.json');

const PORT = Number(process.env.MCP_PORT || 8765);
const HOST = '127.0.0.1';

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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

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
