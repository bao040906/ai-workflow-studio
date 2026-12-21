import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';

export const REPOSITORY='bao040906/ai-workflow-studio';
export const RUNNING_VERSION='1.6.151';
const home=path.dirname(fileURLToPath(import.meta.url));
let locked=false;
const bridgeFiles=new Set(['bridge.mjs','file-agent.mjs','video-editor.mjs','updater.mjs','release-info.json','package.json','aninail-shopify.mjs','dragon-catalog.mjs','dragon-shopify.mjs','shopify-catalog.mjs']);
export function compareVersions(a,b){
 const parse=v=>{if(typeof v!=='string'||!/^\d{1,5}(\.\d{1,5}){2,3}$/.test(v))throw Error('UPDATE_VERSION_INVALID');const p=v.split('.').map(Number);if(p.some(n=>n>65535))throw Error('UPDATE_VERSION_INVALID');while(p.length<4)p.push(0);return p;};
 const x=parse(a),y=parse(b);for(let i=0;i<4;i++){if(x[i]!==y[i])return x[i]>y[i]?1:-1;}return 0;
}
export function validateRelease(value){
 if(value?.schema!==1||value.app!=='ai-workflow-studio'||! /^[a-f0-9]{40}$/.test(value.commit||'')||!Array.isArray(value.files)||!value.files.length||value.files.length>300)throw Error('UPDATE_MANIFEST_INVALID');
 compareVersions(value.version,'0.0.0');
 let total=0;const seen=new Set();
 for(const f of value.files){
  if(typeof f.path!=='string'||f.path.length>220||! /^[a-zA-Z0-9_./-]+$/.test(f.path)||f.path.split('/').some(s=>!s||s==='.'||s==='..'||s.startsWith('.'))||seen.has(f.path.toLowerCase()))throw Error('UPDATE_FILE_PATH_INVALID');
  const parts=f.path.split('/');
  const allowed=parts[0]==='bridge'?parts.length===2&&bridgeFiles.has(parts[1]):parts[0]==='extension'&&((parts.length===2&&(/^[a-zA-Z0-9_-]+\.(js|html|json)$/.test(parts[1])))||(parts.length===3&&['assets','icons'].includes(parts[1])&&/^[a-zA-Z0-9_-]+\.(js|css|png|svg|webp)$/.test(parts[2])));
  if(!allowed||! /^[a-f0-9]{64}$/.test(f.sha256||'')||!Number.isSafeInteger(f.bytes)||f.bytes<1||f.bytes>25*1024*1024)throw Error('UPDATE_FILE_INVALID');
  seen.add(f.path.toLowerCase());total+=f.bytes;
 }
 if(total>75*1024*1024||!seen.has('extension/manifest.json')||!seen.has('bridge/updater.mjs'))throw Error('UPDATE_PACKAGE_INCOMPLETE');
 return value;
}
async function bytes(url,max,fetcher=fetch){
 const res=await fetcher(url,{redirect:'error',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(45000)});
 if(!res.ok)throw Error('UPDATE_HTTP_'+res.status);
 const reader=res.body.getReader(),chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw Error('UPDATE_DOWNLOAD_TOO_LARGE');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
 return Buffer.concat(chunks);
}
export async function latestRelease(fetcher=fetch){
 const url='https://raw.githubusercontent.com/'+REPOSITORY+'/main/updates/stable.json?time='+Date.now();
 try{return validateRelease(JSON.parse((await bytes(url,512*1024,fetcher)).toString('utf8')));}catch(e){if(e.message==='UPDATE_HTTP_404')throw Error('UPDATE_CHANNEL_NOT_PUBLISHED');throw e;}
}
async function directory(value){if(typeof value!=='string'||!path.isAbsolute(value))throw Error('UPDATE_EXTENSION_DIRECTORY_REQUIRED');const real=await fs.realpath(value);if(!(await fs.stat(real)).isDirectory())throw Error('UPDATE_DIRECTORY_INVALID');return real;}
export async function extensionDirectory(serverDir=home){
 if(process.env.AIWS_EXTENSION_DIR)return directory(process.env.AIWS_EXTENSION_DIR);
 try{const cfg=JSON.parse(await fs.readFile(path.join(serverDir,'updater-config.json'),'utf8'));return directory(cfg.extensionDirectory);}catch(e){if(e.code!=='ENOENT')throw e;}
 const portable=path.join(serverDir,'..','extension');
 try{await fs.access(path.join(portable,'manifest.json'));return directory(portable);}catch{throw Error('UPDATE_EXTENSION_DIRECTORY_REQUIRED');}
}
async function extensionInfo(dir){const m=JSON.parse(await fs.readFile(path.join(dir,'manifest.json'),'utf8'));if(m.name!=='AI Workflow Studio'||m.manifest_version!==3||m.background?.service_worker!=='background.js')throw Error('UPDATE_WRONG_EXTENSION_DIRECTORY');compareVersions(m.version,'0.0.0');return m;}
export async function configureUpdater(value,serverDir=home){
 if(locked)throw Error('UPDATE_BUSY');const dir=await directory(value);await extensionInfo(dir);
 if(dir===await directory(serverDir)||dir===path.parse(dir).root)throw Error('UPDATE_DIRECTORY_INVALID');
 await fs.writeFile(path.join(serverDir,'updater-config.json'),JSON.stringify({extensionDirectory:dir},null,2),'utf8');
 return updaterStatus(serverDir);
}
export async function updaterStatus(serverDir=home){
 let dir,installedVersion;try{dir=await extensionDirectory(serverDir);installedVersion=(await extensionInfo(dir)).version;}catch(e){if(e.message!=='UPDATE_EXTENSION_DIRECTORY_REQUIRED')throw e;}
 let receipt;try{receipt=JSON.parse(await fs.readFile(path.join(serverDir,'.aiws-updater','last-update.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 return {protocol:1,runningBridgeVersion:RUNNING_VERSION,installedVersion,extensionDirectory:dir||'',configured:!!dir,busy:locked,lastUpdate:receipt?{version:receipt.version,status:receipt.status,at:receipt.at}:null,repository:'https://github.com/'+REPOSITORY};
}
async function safeTarget(root,relative){
 const target=path.resolve(root,...relative.split('/'));if(!target.startsWith(root+path.sep))throw Error('UPDATE_TARGET_OUTSIDE_DIRECTORY');
 let cursor=root;for(const segment of relative.split('/')){cursor=path.join(cursor,segment);try{if((await fs.lstat(cursor)).isSymbolicLink())throw Error('UPDATE_SYMLINK_REJECTED');}catch(e){if(e.code!=='ENOENT')throw e;}}
 return target;
}
export async function installRelease(release,options={}){
 if(locked)throw Error('UPDATE_BUSY');locked=true;
 const serverDir=await directory(options.serverDir||home),assertIdle=options.assertIdle||(()=>{}),fetcher=options.fetcher||fetch;
 let journal,journalPath;const changes=[];
 try{
  validateRelease(release);await assertIdle();
  const ext=await extensionDirectory(serverDir),old=await extensionInfo(ext);
  if(compareVersions(release.version,old.version)<=0)throw Error('UPDATE_ALREADY_CURRENT');
  const state=path.join(serverDir,'.aiws-updater');await fs.mkdir(state,{recursive:true});
  journalPath=path.join(state,'last-update.json');
  try{const prior=JSON.parse(await fs.readFile(journalPath,'utf8'));if(['applying','recovery_required'].includes(prior.status))throw Error('UPDATE_RECOVERY_REQUIRED');}catch(e){if(e.code!=='ENOENT')throw e;}
  const run=path.join(state,'runs',Date.now()+'_'+randomUUID()),staging=path.join(run,'staging'),backup=path.join(run,'backup');
  await fs.mkdir(staging,{recursive:true});await fs.mkdir(backup,{recursive:true});
  const staged=[];
  for(const file of release.files){
   const prefix=file.path.startsWith('extension/')?'extension':'bridge',relative=file.path.slice(prefix.length+1),root=prefix==='extension'?ext:serverDir;
   const target=await safeTarget(root,relative),url='https://raw.githubusercontent.com/'+REPOSITORY+'/'+release.commit+'/updates/releases/'+release.version+'/payload/'+file.path;
   const data=await bytes(url,file.bytes,fetcher);
   if(data.length!==file.bytes||createHash('sha256').update(data).digest('hex')!==file.sha256)throw Error('UPDATE_HASH_MISMATCH');
   const stage=path.join(staging,...file.path.split('/'));await fs.mkdir(path.dirname(stage),{recursive:true});await fs.writeFile(stage,data,{flag:'wx'});
   staged.push({file,target,stage});
  }
  const newManifest=JSON.parse(await fs.readFile(staged.find(s=>s.file.path==='extension/manifest.json').stage,'utf8'));
  if(newManifest.name!==old.name||newManifest.version!==release.version||JSON.stringify([newManifest.permissions,newManifest.host_permissions,newManifest.externally_connectable])!==JSON.stringify([old.permissions,old.host_permissions,old.externally_connectable]))throw Error('UPDATE_MANIFEST_OR_PERMISSIONS_CHANGED');
  await assertIdle();
  journal={version:release.version,previousVersion:old.version,commit:release.commit,status:'applying',at:new Date().toISOString(),backup};
  await fs.writeFile(journalPath,JSON.stringify(journal,null,2));
  // Write the extension manifest last; existing hashed assets remain available to open tabs.
  staged.sort((a,b)=>Number(a.file.path==='extension/manifest.json')-Number(b.file.path==='extension/manifest.json'));
  for(const item of staged){
   const prefix=item.file.path.startsWith('extension/')?'extension':'bridge';await safeTarget(prefix==='extension'?ext:serverDir,item.file.path.slice(prefix.length+1));
   const oldPath=path.join(backup,...item.file.path.split('/'));let existed=false;
   try{const stat=await fs.stat(item.target);if(!stat.isFile())throw Error('UPDATE_TARGET_NOT_FILE');await fs.mkdir(path.dirname(oldPath),{recursive:true});await fs.copyFile(item.target,oldPath);existed=true;}catch(e){if(e.code!=='ENOENT')throw e;}
   changes.push({target:item.target,oldPath,existed});
   await fs.mkdir(path.dirname(item.target),{recursive:true});
   const temporary=item.target+'.aiws-new-'+randomUUID();
   try{await fs.copyFile(item.stage,temporary,fs.constants.COPYFILE_EXCL);await fs.rename(temporary,item.target);}finally{await fs.unlink(temporary).catch(()=>{});}
  }
  journal.status='installed';journal.at=new Date().toISOString();await fs.writeFile(journalPath,JSON.stringify(journal,null,2));
  return {version:release.version,backup,requiresReload:true,bridgeRestart:true};
 }catch(error){
  let rollbackFailed=false;
  for(const item of changes.reverse()){try{if(item.existed)await fs.copyFile(item.oldPath,item.target);else await fs.unlink(item.target);}catch{rollbackFailed=true;}}
  if(journal&&journalPath){journal.status=rollbackFailed?'recovery_required':'rolled_back';await fs.writeFile(journalPath,JSON.stringify(journal,null,2)).catch(()=>{});}
  throw rollbackFailed?Error('UPDATE_ROLLBACK_REQUIRES_REPAIR'):error;
 }finally{locked=false;}
}
export function isUpdateLocked(){return locked;}
export async function handleUpdates(req,res,pathname,{assertIdle,restart}){
 let body='',length=0;req.on('data',b=>{length+=b.length;if(length<=8192)body+=b;});
 req.on('end',async()=>{try{
  if(length>8192)throw Error('UPDATE_REQUEST_TOO_LARGE');const request=JSON.parse(body||'{}');let result;
  if(pathname==='/updates/status')result=await updaterStatus();
  else if(pathname==='/updates/configure')result=await configureUpdater(request.extensionDirectory);
  else if(pathname==='/updates/check'){const status=await updaterStatus(),release=await latestRelease();result={...status,latest:{version:release.version,commit:release.commit,notes:String(release.notes||'').slice(0,3000)},available:!!status.installedVersion&&compareVersions(release.version,status.installedVersion)>0};}
  else if(pathname==='/updates/install'){
   if(request.confirmIdle!==true)throw Error('UPDATE_IDLE_CONFIRMATION_REQUIRED');await assertIdle();
   const release=await latestRelease();if(request.version!==release.version||request.commit!==release.commit)throw Error('UPDATE_CHANNEL_CHANGED_CHECK_AGAIN');
   result=await installRelease(release,{assertIdle});
  }else throw Error('UPDATE_ROUTE_INVALID');
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({success:true,result}));
  if(pathname==='/updates/install')setTimeout(restart,1000);
 }catch(e){res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({success:false,errorCode:String(e.message).slice(0,200)}));}});
}

