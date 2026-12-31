import {isUpdateLocked} from './updater.mjs';
import {listEditorVideos,chooseEditorImage,startEditorJob,editorJobState,stopEditorJob} from './video-editor.mjs';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
const exec = promisify(execFile);

export async function validateOutputDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw Error('Chọn thư mục lưu video trước khi chạy.');
  const resolved = await fs.realpath(directory);
  if (!(await fs.stat(resolved)).isDirectory()) throw Error('Đường dẫn lưu không phải thư mục.');
  await fs.access(resolved, constants.W_OK);
  return resolved;
}

export async function saveAgentVideo({ directory, sourcePath, filename }) {
  const root = await validateOutputDirectory(directory);
  if (!/^file-agent_[A-Za-z0-9_-]{1,120}\.mp4$/.test(filename || '') || !path.isAbsolute(sourcePath || '')
    || !path.basename(sourcePath).startsWith('file-agent_')) throw Error('FILE_AGENT_VIDEO_PATH_INVALID');
  const source = await fs.realpath(sourcePath), stat = await fs.stat(source);
  if (!stat.isFile() || stat.size < 12 || stat.size > 2 * 1024 ** 3) throw Error('FILE_AGENT_VIDEO_EMPTY_OR_TOO_LARGE');
  const handle = await fs.open(source, 'r');
  const header = Buffer.alloc(12);
  try { await handle.read(header, 0, 12, 0); } finally { await handle.close(); }
  if (header.toString('ascii', 4, 8) !== 'ftyp') throw Error('FILE_AGENT_VIDEO_NOT_MP4');
  const destination = path.join(root, filename);
  try { await fs.copyFile(source, destination, constants.COPYFILE_EXCL); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  // Never overwrite an existing video. Repeated save requests must match exactly.
  const digest = async file => { const hash = createHash('sha256'); for await (const chunk of (await import('node:fs')).createReadStream(file)) hash.update(chunk); return hash.digest('hex'); };
  if ((await fs.stat(destination)).size !== stat.size || await digest(source) !== await digest(destination)) throw Error('FILE_AGENT_VIDEO_SAVE_CONFLICT');
  return { finalPath: destination, bytes: stat.size };
}

let mutations=0;
export function isFileAgentBusy(){return mutations>0;}
export async function fileAgentAction(action, request) {
 const mutating=['save-video','edit-start','edit-image','choose-directory'].includes(action);
 if(mutating&&isUpdateLocked())throw Error('UPDATE_BUSY');
 if(mutating)mutations++;
 try{
  if(action==='edit-list')return listEditorVideos(request.directory);
  if(action==='edit-image')return chooseEditorImage(request.imagePath);
  if(action==='edit-start')return startEditorJob(request);
  if(action==='edit-state')return editorJobState(request);
  if(action==='edit-stop')return stopEditorJob(request);
  if (action === 'choose-directory') {
    if (process.platform !== 'win32') throw Error('Folder picker hiện hỗ trợ Windows; nhập đường dẫn thư mục thủ công.');
    const powershell = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = `$ErrorActionPreference = 'Stop'; try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::EnableVisualStyles(); $owner = New-Object System.Windows.Forms.Form; $owner.TopMost = $true; $owner.ShowInTaskbar = $false; $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen; $owner.Opacity = 0; $owner.Show(); $owner.Activate(); $d = New-Object System.Windows.Forms.FolderBrowserDialog; try { $d.Description = 'AI Workflow Studio - Chon thu muc luu video'; $d.ShowNewFolderButton = $true; if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::Write($d.SelectedPath) } } finally { $d.Dispose(); $owner.Close(); $owner.Dispose() } } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
    let stdout = '';
    try {
      // The picker is a real desktop window. Do not hide its PowerShell host or
      // the modal dialog can be stranded behind the browser/desktop, leaving the
      // HTTP request open until both sides time out.
      ({ stdout } = await exec(powershell, ['-NoLogo', '-NoProfile', '-STA', '-Command', script], { windowsHide: false, timeout: 150000, maxBuffer: 64 * 1024, encoding: 'utf8' }));
    } catch (error) {
      if (error?.code === 'ETIMEDOUT') throw Error('Hộp thoại chọn thư mục Windows không phản hồi. Nếu hộp thoại đang khuất, dùng Alt+Tab để mở; sau đó thử lại.');
      const detail = String(error?.stderr || error?.stdout || error?.message || 'unknown error').trim().replace(/[\r\n]+/g, ' ').slice(0, 180);
      throw Error(`Không mở được hộp thoại chọn thư mục Windows: ${detail}`);
    }
    if (!stdout.trim()) return { cancelled: true };
    return { directory: await validateOutputDirectory(stdout.trim()) };
  }
  if (action === 'check-directory') return { directory: await validateOutputDirectory(request.directory) };
  if (action === 'save-video') return saveAgentVideo(request);
  throw Error('FILE_AGENT_ACTION_INVALID');
 }finally{if(mutating)mutations--;}
}

export function handleFileAgent(req, res, pathname) {
  let body = '', size = 0;
  req.on('data', chunk => { size += chunk.length; if (size <= 32768) body += chunk; });
  req.on('end', async () => {
    try {
      if (size > 32768) throw Error('FILE_AGENT_REQUEST_TOO_LARGE');
      const result = await fileAgentAction(pathname.split('/').pop(), JSON.parse(body || '{}'));
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({success:true,result}));
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({success:false,errorCode:String(error.message).slice(0,300)}));
    }
  });
}
