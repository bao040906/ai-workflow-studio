import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {validateRelease,RUNNING_VERSION} from '../mcp-server/updater.mjs';
import {verifyCommittedRelease} from './verify-github-update.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(await fs.readFile(path.join(root,'package.json'),'utf8'));
const version=pkg.version,release=path.join(root,'updates','releases',version);
if(process.argv[2]==='channel'){
 const commit=process.argv[3];if(!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Provide payload commit SHA');
 const metadata=JSON.parse(await fs.readFile(path.join(release,'files.json'),'utf8'));
 const verified=await verifyCommittedRelease({...metadata,commit});
 await fs.writeFile(path.join(root,'updates','stable.json'),JSON.stringify(verified,null,2)+'\n');
 console.log('Stable channel prepared for '+version+' at '+commit);
}else if(process.argv[2]==='prepare'){
 if(version!==RUNNING_VERSION)throw Error('Update RUNNING_VERSION first');
 const manifest=JSON.parse(await fs.readFile(path.join(root,'dist','manifest.json'),'utf8'));if(manifest.version!==version)throw Error('Build dist for this version first');
 try{await fs.access(release);throw Error('Version payload exists; use a new version');}catch(e){if(e.code!=='ENOENT')throw e;}
 const payload=path.join(release,'payload');await fs.mkdir(payload,{recursive:true});await fs.cp(path.join(root,'dist'),path.join(payload,'extension'),{recursive:true});await fs.mkdir(path.join(payload,'bridge'));
 for(const name of ['bridge.mjs','file-agent.mjs','video-editor.mjs','updater.mjs','release-info.json','package.json','aninail-shopify.mjs','dragon-catalog.mjs','dragon-shopify.mjs','shopify-catalog.mjs'])await fs.copyFile(path.join(root,'mcp-server',name),path.join(payload,'bridge',name));
 const files=[];async function scan(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())await scan(p);else{const data=await fs.readFile(p);files.push({path:path.relative(payload,p).split(path.sep).join('/'),bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});}}}await scan(payload);
 const metadata={schema:1,app:'ai-workflow-studio',version,notes:process.argv[3]||'Cập nhật AI Workflow Studio',files};validateRelease({...metadata,commit:'0'.repeat(40)});await fs.writeFile(path.join(release,'files.json'),JSON.stringify(metadata,null,2)+'\n');console.log('Payload prepared: '+version+' ('+files.length+' files)');
}else throw Error('Use prepare or channel <commit>');
