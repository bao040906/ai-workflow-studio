import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {compareVersions,validateRelease,configureUpdater,installRelease} from '../mcp-server/updater.mjs';
const root=path.resolve(process.argv[2]);await fs.mkdir(root,{recursive:true});
const manifest=version=>({manifest_version:3,name:'AI Workflow Studio',version,permissions:['storage'],host_permissions:['http://127.0.0.1/*'],externally_connectable:{matches:[]},background:{service_worker:'background.js'}});
const content={'extension/manifest.json':Buffer.from(JSON.stringify(manifest('1.6.144'))),'extension/background.js':Buffer.from('updated background'),'bridge/updater.mjs':Buffer.from('updated updater')};
const release={schema:1,app:'ai-workflow-studio',version:'1.6.144',commit:'a'.repeat(40),files:Object.entries(content).map(([name,b])=>({path:name,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')}))};
let fetches=0;
const fetcher=async url=>{fetches++;const name=String(url).split('/payload/')[1];assert(name in content);return new Response(content[name]);};
async function fixture(name){const base=path.join(root,name),server=path.join(base,'bridge'),extension=path.join(base,'extension');await fs.mkdir(server,{recursive:true});await fs.mkdir(extension);await fs.writeFile(path.join(extension,'manifest.json'),JSON.stringify(manifest('1.6.143')));await fs.writeFile(path.join(extension,'background.js'),'old background');await fs.writeFile(path.join(server,'updater.mjs'),'old updater');await fs.writeFile(path.join(server,'.env'),'PRESERVE_PRIVATE_CONFIG=1');await fs.writeFile(path.join(server,'shared-mcp-jobs.json'),'["preserve jobs"]');await configureUpdater(extension,server);return {server,extension};}
assert.equal(compareVersions('1.6.144','1.6.143'),1);assert.equal(compareVersions('1.10.0','1.9.99'),1);assert.equal(compareVersions('1.6.144.0','1.6.144'),0);
assert.throws(()=>compareVersions('1.2.3;run','1.2.3'));
for(const bad of ['extension/../.env','bridge/.env','extension/assets/../../x.js','extension/C:/x.js','runtime/node.exe']){const value=structuredClone(release);value.files[0].path=bad;assert.throws(()=>validateRelease(value));}
const a=await fixture('valid - tiếng Việt & space');let idleChecks=0;
const result=await installRelease(release,{serverDir:a.server,fetcher,assertIdle:()=>{idleChecks++;}});
assert.equal(result.version,'1.6.144');assert.equal(idleChecks,2);assert.equal(await fs.readFile(path.join(a.extension,'background.js'),'utf8'),'updated background');assert.equal(await fs.readFile(path.join(a.server,'.env'),'utf8'),'PRESERVE_PRIVATE_CONFIG=1');assert.equal(await fs.readFile(path.join(a.server,'shared-mcp-jobs.json'),'utf8'),'["preserve jobs"]');assert.equal(await fs.readFile(path.join(result.backup,'extension','background.js'),'utf8'),'old background');
await assert.rejects(()=>installRelease(release,{serverDir:a.server,fetcher}),/UPDATE_ALREADY_CURRENT/);
const b=await fixture('hash-mismatch');const corrupt=structuredClone(release);corrupt.files[1].sha256='0'.repeat(64);
await assert.rejects(()=>installRelease(corrupt,{serverDir:b.server,fetcher}),/UPDATE_HASH_MISMATCH/);assert.equal(await fs.readFile(path.join(b.extension,'background.js'),'utf8'),'old background');
const c=await fixture('busy');const before=fetches;await assert.rejects(()=>installRelease(release,{serverDir:c.server,fetcher,assertIdle:()=>{throw Error('UPDATE_AGENTS_BUSY');}}),/UPDATE_AGENTS_BUSY/);assert.equal(fetches,before);
const d=await fixture('rollback');const old=await fs.readFile(path.join(d.extension,'manifest.json'),'utf8');await fs.unlink(path.join(d.server,'updater.mjs'));await fs.mkdir(path.join(d.server,'updater.mjs'));
await assert.rejects(()=>installRelease(release,{serverDir:d.server,fetcher}),/UPDATE_TARGET_NOT_FILE/);assert.equal(await fs.readFile(path.join(d.extension,'background.js'),'utf8'),'old background');assert.equal(await fs.readFile(path.join(d.extension,'manifest.json'),'utf8'),old);assert.equal(JSON.parse(await fs.readFile(path.join(d.server,'.aiws-updater','last-update.json'),'utf8')).status,'rolled_back');
console.log('PASS: versions, path rejection, verified installation, private config preservation, backup, downgrade rejection, corrupted download, busy guard, rollback.');
