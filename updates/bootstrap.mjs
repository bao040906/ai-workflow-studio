import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
const root=path.resolve(process.env.AIWS_KIT_ROOT||process.cwd());
const repository='bao040906/ai-workflow-studio';
try{
 const server=path.join(root,'bridge'),extension=path.join(root,'extension');
 await fs.access(path.join(server,'bridge.mjs'));await fs.access(path.join(extension,'manifest.json'));
 if(!process.stdin.isTTY)throw Error('Hay chay file CAP_NHAT_LAN_DAU.cmd bang cach bam dup trong thu muc bo chuyen may.');
 const rl=createInterface({input:process.stdin,output:process.stdout});let answer;
 try{answer=await rl.question('Hoan tat/dung Agent 1 va 2 truoc. Go CAP NHAT de cai bo cap nhat: ');}finally{rl.close();}
 if(answer.trim()!=='CAP NHAT')throw Error('Da huy. Khong thay doi file nao.');
 const raw='https://raw.githubusercontent.com/'+repository;
 const get=async url=>{const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error('GitHub HTTP '+r.status);return Buffer.from(await r.arrayBuffer());};
 const release=JSON.parse((await get(raw+'/main/updates/stable.json?time='+Date.now())).toString('utf8'));
 if(release.app!=='ai-workflow-studio'||! /^[a-f0-9]{40}$/.test(release.commit||'')||! /^\d+\.\d+\.\d+$/.test(release.version||''))throw Error('Ban phat hanh khong hop le.');
 const moduleFile=release.files.find(f=>f.path==='bridge/updater.mjs');if(!moduleFile||moduleFile.bytes>1000000)throw Error('Thieu bo cap nhat.');
 const data=await get(raw+'/'+release.commit+'/updates/releases/'+release.version+'/payload/bridge/updater.mjs');
 if(data.length!==moduleFile.bytes||createHash('sha256').update(data).digest('hex')!==moduleFile.sha256)throw Error('File cap nhat khong khop ma kiem tra.');
 const temporary=path.join(root,'.aiws-bootstrap');await fs.mkdir(temporary,{recursive:true});
 const modulePath=path.join(temporary,'updater-'+release.commit+'.mjs');await fs.writeFile(modulePath,data);
 const updater=await import(pathToFileURL(modulePath));updater.validateRelease(release);await updater.configureUpdater(extension,server);
 const status=await updater.updaterStatus(server);
 if(updater.compareVersions(release.version,status.installedVersion)>0)await updater.installRelease(release,{serverDir:server});
 console.log('Da cai ban '+release.version+'. Du lieu va khoa bridge duoc giu nguyen.');
 let owned=false;
 try{
  const record=JSON.parse(await fs.readFile(path.join(root,'bridge-process.json'),'utf8'));
  if(Number.isInteger(record.pid)&&record.pid>0&&path.resolve(record.bridge).toLowerCase()===path.join(server,'bridge.mjs').toLowerCase()){
   const script='[Console]::OutputEncoding=[Text.Encoding]::UTF8; $p=Get-CimInstance Win32_Process -Filter "ProcessId = '+record.pid+'"; if($p){[Console]::Write($p.CommandLine)}';
   const line=execFileSync('powershell.exe',['-NoProfile','-Command',script],{windowsHide:true,encoding:'utf8',timeout:10000});
   if(line.toLowerCase().includes(path.join(server,'bridge.mjs').toLowerCase())){process.kill(record.pid);owned=true;}
  }
 }catch(e){console.log('Khong tu dung bridge khac. Neu bridge cu van chay, dung no truoc khi bat lai.');}
 if(owned){await new Promise(r=>setTimeout(r,1000));const r=spawnSync(process.execPath,[path.join(root,'scripts','launcher.mjs'),'start'],{stdio:'inherit',windowsHide:true});if(r.status!==0)throw Error('Chay lai 02_BAT_DAU.cmd de bat bridge.');}
 console.log('Mo chrome://extensions, bam Tai lai AI Workflow Studio, sau do tai lai Canvas.');
 console.log('Tu lan sau: Settings > Cap nhat phien ban > Kiem tra phien ban moi > Cap nhat.');
}catch(e){console.error('LOI: '+e.message);process.exitCode=1;}
