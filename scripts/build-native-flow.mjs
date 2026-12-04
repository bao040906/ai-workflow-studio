import fs from 'node:fs/promises';
import path from 'node:path';
const root=process.cwd();const target=path.join(root,'native-dist');
await fs.cp(path.join(root,'dist'),target,{recursive:true});
const manifest=JSON.parse(await fs.readFile(path.join(target,'manifest.json'),'utf8'));
manifest.name='AI Workflow Studio — Native Flow Test';manifest.version='1.6.55';manifest.permissions=[...new Set([...manifest.permissions,'debugger'])];
manifest.description='Experimental: explicitly approved Chrome debugger input, restricted in code to fixed Generate and verified 1080p export controls on Google Flow.';
await fs.writeFile(path.join(target,'manifest.json'),JSON.stringify(manifest,null,2));



