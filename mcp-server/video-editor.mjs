import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
const exec=promisify(execFile),jobs=new Map();
const extensions=new Set(['.mp4','.mov','.mkv','.webm']);
let active;
const tool=(name)=>String(process.env[name]|| (name==='A2_FFMPEG_PATH'?'ffmpeg':'ffprobe')).trim();
async function directory(value){
 if(typeof value!=='string'||!path.isAbsolute(value))throw Error('A2_CHOOSE_DIRECTORY');
 const root=await fs.realpath(value);if(!(await fs.stat(root)).isDirectory())throw Error('A2_DIRECTORY_INVALID');return root;
}
async function regularFile(root,name){
 if(typeof name!=='string'||path.basename(name)!==name)throw Error('A2_FILENAME_INVALID');
 const p=path.join(root,name),stat=await fs.lstat(p);
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('A2_REGULAR_FILE_REQUIRED');return p;
}
async function probe(p){
 const {stdout}=await exec(tool('A2_FFPROBE_PATH'),['-v','error','-show_streams','-show_format','-of','json',p],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 return JSON.parse(stdout);
}
const view=(job)=>({id:job.id,directory:job.directory,outputDirectory:job.outputDirectory,status:job.status,message:job.message,items:job.items,updatedAt:job.updatedAt});
async function persist(job){job.updatedAt=Date.now();await fs.writeFile(path.join(job.outputDirectory,`.agent2-${job.id}.json`),JSON.stringify(view(job),null,2),{encoding:'utf8'});}
export async function listEditorVideos(value){
 const root=await directory(value),entries=await fs.readdir(root,{withFileTypes:true});
 const names=entries.filter(e=>e.isFile()&&!e.isSymbolicLink()&&extensions.has(path.extname(e.name).toLowerCase())).map(e=>e.name).sort((a,b)=>a.localeCompare(b));
 if(names.length>100)throw Error('A2_TOO_MANY_VIDEOS_MAX_100');
 return {directory:root,videos:await Promise.all(names.map(async name=>({name,bytes:(await fs.stat(await regularFile(root,name))).size}))) };
}
export async function chooseEditorImage(selectedPath){
 let chosen=selectedPath;
 if(chosen!==undefined&&(typeof chosen!=='string'||!path.isAbsolute(chosen)))throw Error('A2_CHOOSE_IMAGE');
 if(!chosen){
 if(process.platform!=='win32')throw Error('A2_IMAGE_PICKER_WINDOWS_REQUIRED');
 const script=`$ErrorActionPreference='Stop'; try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::EnableVisualStyles(); $d=New-Object System.Windows.Forms.OpenFileDialog; try { $d.Title='Agent 2 - Chon anh chen vao video'; $d.Filter='Images|*.png;*.jpg;*.jpeg;*.webp'; $d.Multiselect=$false; if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);[Console]::Write($d.FileName)} } finally { $d.Dispose() } } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
 let stdout='';
 const powershell=path.join(process.env.SystemRoot||process.env.WINDIR||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 try {
  // OpenFileDialog is owned by the PowerShell process. Keep its host visible so
  // Windows does not strand the modal picker behind Chrome with the request open.
  ({stdout}=await exec(powershell,['-NoLogo','-NoProfile','-STA','-Command',script],{windowsHide:false,timeout:150000,maxBuffer:64*1024,encoding:'utf8'}));
 } catch(error) {
  if(error?.code==='ETIMEDOUT')throw Error('Hộp thoại chọn ảnh Windows không phản hồi. Nếu hộp thoại đang khuất, dùng Alt+Tab để mở; sau đó thử lại.');
  const detail=String(error?.stderr||error?.stdout||error?.message||'unknown error').trim().replace(/[\x0a\x0d]+/g,' ').slice(0,180);
  throw Error('Không mở được hộp thoại chọn ảnh Windows: '+detail);
 }
 if(!stdout.trim())return {cancelled:true};
 chosen=stdout.trim();
 }
 const imagePath=await fs.realpath(chosen),stat=await fs.stat(imagePath),ext=path.extname(imagePath).toLowerCase();
 if(!['.png','.jpg','.jpeg','.webp'].includes(ext)||!stat.isFile()||stat.size>10*1024*1024)throw Error('A2_IMAGE_INVALID_MAX_10_MB');
 const mime=ext==='.png'?'image/png':ext==='.webp'?'image/webp':'image/jpeg';
 return {imagePath,preview:`data:${mime};base64,${(await fs.readFile(imagePath)).toString('base64')}`};
}
export async function startEditorJob(request){
 if(active)throw Error('A2_EDITOR_ALREADY_RUNNING');
 active='preflight';let job;
 try{
 const listing=await listEditorVideos(request.directory),root=listing.directory;
 const selected=request.names;
 if(!Array.isArray(selected)||!selected.length||selected.length>100||new Set(selected).size!==selected.length||selected.some(n=>!listing.videos.some(v=>v.name===n)))throw Error('A2_SELECT_VALID_VIDEOS');
 const positions=['top-left','top-right','bottom-left','bottom-right','custom'];
 const width=Number(request.width),margin=Number(request.margin),x=Number(request.x),y=Number(request.y);
 if(!positions.includes(request.position)||!Number.isFinite(width)||width<5||width>60||!Number.isInteger(margin)||margin<0||margin>200||![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=100))throw Error('A2_POSITION_INVALID');
 if(typeof request.imagePath!=='string'||!path.isAbsolute(request.imagePath))throw Error('A2_CHOOSE_IMAGE');
 const imagePath=await fs.realpath(request.imagePath),stat=await fs.stat(imagePath);
 if(!stat.isFile()||stat.size>10*1024*1024||!['.png','.jpg','.jpeg','.webp'].includes(path.extname(imagePath).toLowerCase()))throw Error('A2_IMAGE_INVALID_MAX_10_MB');
 await exec(tool('A2_FFMPEG_PATH'),['-version'],{windowsHide:true,timeout:15000,maxBuffer:1024*1024});
 const imageInfo=await probe(imagePath),image=imageInfo.streams?.find(s=>s.codec_type==='video');
 if(!image?.width||!image?.height||image.width*image.height>50000000)throw Error('A2_IMAGE_DIMENSIONS_INVALID');
 const now=new Date(),date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
 const outputDirectory=path.join(root,date);
 try{const existing=await fs.lstat(outputDirectory);if(!existing.isDirectory()||existing.isSymbolicLink())throw Error('A2_OUTPUT_DIRECTORY_INVALID');}catch(e){if(e.code!=='ENOENT')throw e;await fs.mkdir(outputDirectory);}
 if(path.dirname(await fs.realpath(outputDirectory))!==root)throw Error('A2_OUTPUT_OUTSIDE_SOURCE');
 const id=randomUUID();job={id,directory:root,outputDirectory,status:'running',message:'Đang chuẩn bị…',items:selected.map(name=>({name,status:'pending'})),updatedAt:Date.now(),stop:false};
 // Snapshot the selected image so all outputs in this run use the same pixels.
 const snapshot=path.join(outputDirectory,`.agent2-image-${id}${path.extname(imagePath).toLowerCase()}`);await fs.copyFile(imagePath,snapshot,fs.constants.COPYFILE_EXCL);
 jobs.set(id,job);active=id;await persist(job);
 void processJob(job,snapshot,{width,margin,x,y,position:request.position}).catch(async()=>{job.status='error';job.message='A2_EDITOR_INTERNAL_ERROR';await persist(job).catch(()=>{});}).finally(async()=>{active=undefined;await fs.unlink(snapshot).catch(()=>{});});
 return {job:view(job)};
 }catch(e){active=undefined;if(e.code==='ENOENT')throw Error('A2_FFMPEG_OR_FILE_NOT_FOUND');throw e;}
}
async function processJob(job,imagePath,options){
 for(const item of job.items){
 if(job.stop){job.status='stopped';job.message='Đã dừng sau video hiện tại.';await persist(job);return;}
 let temporary;
 try{
  const input=await regularFile(job.directory,item.name),before=await fs.stat(input),meta=await probe(input),video=meta.streams?.find(s=>s.codec_type==='video');
  const duration=Number(meta.format?.duration||video?.duration);
  if(!video?.width||!video?.height||!Number.isFinite(duration)||duration<=0||duration>14400)throw Error('A2_VIDEO_METADATA_INVALID');
  let w=video.width,h=video.height;const rotation=Number(video.side_data_list?.find(d=>d.rotation!==undefined)?.rotation||video.tags?.rotate||0);if(Math.abs(rotation)%180===90)[w,h]=[h,w];
  const margin=Math.min(options.margin,Math.floor(Math.min(w,h)/4));
  const overlayW=Math.max(2,Math.floor(Math.min(w*options.width/100,w-2*margin)));
  const imeta=await probe(imagePath),iv=imeta.streams.find(s=>s.codec_type==='video');
  const maxH=Math.max(2,h-2*margin),actualW=Math.max(2,Math.floor(Math.min(overlayW,maxH*iv.width/iv.height)));
  const right=options.position.endsWith('right'),bottom=options.position.startsWith('bottom');
  const ox=options.position==='custom'?`(W-w)*${options.x/100}`:right?`W-w-${margin}`:`${margin}`;
  const oy=options.position==='custom'?`(H-h)*${options.y/100}`:bottom?`H-h-${margin}`:`${margin}`;
  const filter=`[1:v]scale=${actualW}:-1,format=rgba[mark];[0:v][mark]overlay=x='${ox}':y='${oy}':eof_action=repeat:shortest=1,pad=ceil(iw/2)*2:ceil(ih/2)*2[v]`;
  const stem=path.parse(item.name).name.slice(0,120),filename=`${stem}_overlay_${job.id.slice(0,8)}.mp4`,finalPath=path.join(job.outputDirectory,filename);
  temporary=path.join(job.outputDirectory,`.agent2-part-${randomUUID()}.mp4`);
  item.status='processing';job.message='Đang chèn ảnh: '+item.name;await persist(job);
  await exec(tool('A2_FFMPEG_PATH'),['-nostdin','-hide_banner','-loglevel','error','-n','-i',input,'-loop','1','-i',imagePath,'-filter_complex',filter,'-map','[v]','-map','0:a?','-c:v','libx264','-preset','medium','-crf','18','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-t',String(duration),'-movflags','+faststart',temporary],{windowsHide:true,timeout:3600000,maxBuffer:1024*1024});
  const output=await probe(temporary),outVideo=output.streams?.find(s=>s.codec_type==='video'),outDuration=Number(output.format?.duration);
  if(!outVideo||!Number.isFinite(outDuration)||Math.abs(outDuration-duration)>Math.max(0.5,duration*0.02)||(meta.streams.some(s=>s.codec_type==='audio')&&!output.streams.some(s=>s.codec_type==='audio'))||(await fs.stat(temporary)).size<12)throw Error('A2_OUTPUT_VERIFICATION_FAILED');
  const after=await fs.stat(input);if(after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw Error('A2_SOURCE_CHANGED');
  // Hard link is atomic and cannot overwrite an existing destination.
  await fs.link(temporary,finalPath);await fs.unlink(temporary);temporary=undefined;
  item.status='completed';item.finalPath=finalPath;item.bytes=(await fs.stat(finalPath)).size;await persist(job);
 }catch(e){item.status='error';item.error=/^A2_[A-Z0-9_]+$/.test(e.message)?e.message:(e.code==='ENOENT'?'A2_FFMPEG_OR_FILE_NOT_FOUND':e.killed?'A2_PROCESS_TIMEOUT':'A2_VIDEO_PROCESS_FAILED');await persist(job);}
 finally{if(temporary)await fs.unlink(temporary).catch(()=>{});}
 }
 job.status=job.items.some(i=>i.status==='error')?'error':'completed';job.message=`Đã xuất ${job.items.filter(i=>i.status==='completed').length}/${job.items.length} video`;await persist(job);
}
export async function editorJobState({id,directory:root}){
 if(typeof id!=='string'||! /^[a-f0-9-]{36}$/.test(id))throw Error('A2_JOB_ID_INVALID');
 const job=jobs.get(id);if(job)return {job:view(job)};
 const base=await directory(root),dateEntries=await fs.readdir(base,{withFileTypes:true});
 for(const entry of dateEntries.filter(e=>e.isDirectory()&&!e.isSymbolicLink()&&/^\d{4}-\d{2}-\d{2}$/.test(e.name))){
  try{const saved=JSON.parse(await fs.readFile(path.join(base,entry.name,`.agent2-${id}.json`),'utf8'));if(saved.id!==id)continue;if(saved.status==='running'){saved.status='interrupted';saved.message='Bridge đã khởi động lại. Video đã xuất vẫn được giữ; chọn các dòng chưa xong để chạy lượt mới.';}return {job:saved};}catch(e){if(e.code!=='ENOENT')throw e;}
 }
 throw Error('A2_JOB_NOT_FOUND');
}
export async function stopEditorJob({id}){const job=jobs.get(id);if(!job)throw Error('A2_JOB_NOT_RUNNING');if(job.status==='running'){job.stop=true;job.message='Sẽ dừng sau video hiện tại.';await persist(job);}return {job:view(job)};}
export function isEditorRunning(){return !!active;}
