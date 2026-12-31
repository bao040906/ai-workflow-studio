import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {validateRelease} from '../mcp-server/updater.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export async function verifyCommittedRelease(value){
 const release=validateRelease(value);
 const read=name=>execFileSync('git',['show',`${release.commit}:updates/releases/${release.version}/payload/${name}`],{cwd:root,maxBuffer:26*1024*1024});
 for(const file of release.files){
  const data=read(file.path);
  if(data.length!==file.bytes||createHash('sha256').update(data).digest('hex')!==file.sha256)throw Error(`UPDATE_HASH_MISMATCH: ${file.path}`);
 }
 const manifest=JSON.parse(read('extension/manifest.json'));
 const info=JSON.parse(read('bridge/release-info.json'));
 const updater=read('bridge/updater.mjs').toString('utf8');
 if(manifest.version!==release.version||info.version!==release.version||!updater.includes(`RUNNING_VERSION='${release.version}'`))throw Error('UPDATE_VERSION_MISMATCH');
 return release;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const release=JSON.parse(await fs.readFile(path.resolve(process.argv[2]||path.join(root,'updates/stable.json')),'utf8'));
 await verifyCommittedRelease(release);
 console.log(`PASS: ${release.version}, ${release.files.length} committed files, SHA-256, sizes and component versions.`);
}
