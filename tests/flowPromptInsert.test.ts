// @vitest-environment happy-dom
import {it,expect,vi,afterEach} from 'vitest';
import {GoogleFlowDOMDriver} from '../src/content/index';
afterEach(()=>{vi.restoreAllMocks();document.body.innerHTML='';});
it('rejects a detached editor after Flow replaces the composer',async()=>{
 const old=document.createElement('div');old.setAttribute('contenteditable','true');document.body.append(old);old.remove();
 expect(await GoogleFlowDOMDriver.clearAndInsertPrompt(old,'test')).toBe(false);
});
it('limits replacement selection to the current editor and reports command failure',async()=>{
 document.body.innerHTML='<p>Preserve elsewhere</p><div contenteditable="true" role="textbox">old</div>';
 const editor=document.querySelector('div')!;
 const command=vi.fn().mockImplementation(()=>{expect(window.getSelection()?.toString()).toBe('old');return false;});
 Object.defineProperty(document,'execCommand',{configurable:true,value:command});
 expect(await GoogleFlowDOMDriver.clearAndInsertPrompt(editor,'new')).toBe(false);expect(command).toHaveBeenCalledWith('insertText',false,'new');expect(document.querySelector('p')!.textContent).toBe('Preserve elsewhere');
});
