// @vitest-environment happy-dom
import {it,expect} from 'vitest';
import {activateFlowGenerate} from '../src/providers/flow/activateGenerate';
it('commits the editor and activates the Material control with exactly one click',()=>{
 window.location.href='https://flow.google.com/project/p';document.body.innerHTML='<flow-base-prompt-box><div contenteditable="true" tabindex="0"></div><button type="submit" class="generate-icon-button">Generate</button></flow-base-prompt-box>';
 const editor=document.querySelector('div')!,button=document.querySelector('button')!;editor.focus();const events:string[]=[];editor.addEventListener('blur',()=>events.push('blur'));for(const type of ['pointerdown','mousedown','pointerup','mouseup','click'])button.addEventListener(type,()=>events.push(type));
 expect(activateFlowGenerate().attempted).toBe(true);expect(events).toEqual(['blur','pointerdown','mousedown','pointerup','mouseup','click']);document.body.innerHTML='';
});
