import {beforeEach,it,expect} from 'vitest';
import {db} from '../src/storage/db';
import {newCanvasProject,saveCanvasProject,listCanvasProjects,cloneCanvasProject} from '../src/workflows/canvasProjects';
import {copySelection,pasteSelection} from '../src/workflows/canvasClipboard';
import {manicureBranch} from '../src/workflows/manicureBranch';
beforeEach(async()=>{await db.workflows.clear();});
it('persists independent projects and changes to one never overwrite another',async()=>{
 const a={...manicureBranch(),id:'project-a'},b=newCanvasProject('B');await saveCanvasProject(a);await saveCanvasProject(b);a.name='A renamed';await saveCanvasProject(a);
 const rows=await listCanvasProjects();expect(rows).toHaveLength(2);expect((await db.workflows.get(b.id))?.nodes).toHaveLength(0);expect((await db.workflows.get(a.id))?.nodes).toHaveLength(8);
 const copy=await cloneCanvasProject(a);expect(copy.id).not.toBe(a.id);expect((await listCanvasProjects())).toHaveLength(3);
});
it('copies only selected nodes and internal edges, remaps ids and mentions when pasting across projects',()=>{
 const source=manicureBranch();source.nodes.find(n=>n.id==='designPrompt')!.data.slug='design_prompt';source.nodes.find(n=>n.id==='design')!.data.config.prompt='Use @design_prompt and @external';
 const fragment=copySelection(source,['designPrompt','design']);expect(fragment.nodes).toHaveLength(2);expect(fragment.edges).toHaveLength(1);
 const target=pasteSelection(newCanvasProject('Target'),fragment,{x:40,y:60},'paste1');
 expect(target.edges[0].source).toBe('designPrompt_paste1');expect(target.edges[0].target).toBe('design_paste1');
 expect(target.nodes.find(n=>n.id==='design_paste1')!.data.config.prompt).toBe('Use @design_prompt_paste1 and @external');
 expect(Math.min(...target.nodes.map(n=>n.position.x))).toBe(40);expect(source.nodes.find(n=>n.id==='design')!.data.config.prompt).toBe('Use @design_prompt and @external');
 expect(target.nodes.every(n=>n.data.result===undefined&&n.data.status==='idle')).toBe(true);
});
it('serializes pending saves for the same project and commits the newest snapshot',async()=>{
 const p=newCanvasProject('first');const a=saveCanvasProject(p);const b=saveCanvasProject({...p,name:'second'});const c=saveCanvasProject({...p,name:'latest'});await Promise.all([a,b,c]);expect((await db.workflows.get(p.id))?.name).toBe('latest');
});
