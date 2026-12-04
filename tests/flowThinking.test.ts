// @vitest-environment happy-dom
import {it,expect} from 'vitest';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
it('selects the observed Vietnamese Medium radio and verifies readback',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Settings trigger"></button></flow-base-prompt-box>';
 const trigger=document.querySelector('button')!;trigger.onclick=()=>{const old=document.querySelector('section');if(old){old.remove();return;}const p=document.createElement('section');for(const name of ['Image','9:16','x1','Trung bình']){const b=document.createElement('button');b.textContent=name;b.setAttribute('role','radio');b.onclick=()=>b.setAttribute('aria-checked','true');p.append(b);}document.body.append(p);};
 await FlowV2Driver.configure({mediaType:'Image',model:'current-image',ratio:'9:16',options:{thinkingLevel:'Medium'}});
 expect(document.querySelector('section')).toBeNull();
});

it('does not block generation when Flow paywalls Thinking level',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Settings trigger"></button></flow-base-prompt-box>';
 const trigger=document.querySelector('button')!;
 trigger.onclick=()=>{
  const old=document.querySelector('section');
  if(old){old.remove();return;}
  const panel=document.createElement('section');
  panel.innerHTML='<div>Cấp độ tư duy</div><div>Có trong các gói có tính phí</div><a>Tìm hiểu thêm</a>';
  for(const name of ['Image','9:16','x1']){const b=document.createElement('button');b.textContent=name;b.setAttribute('role','radio');b.setAttribute('aria-checked','true');panel.append(b);}
  document.body.append(panel);
 };
 const result=await FlowV2Driver.configure({mediaType:'Image',model:'current-image',ratio:'9:16',options:{thinkingLevel:'Medium'}});
 expect(result.warnings).toEqual([expect.stringContaining('FLOW_THINKING_LEVEL_UNAVAILABLE')]);
 expect(document.querySelector('section')).toBeNull();
});

it('selects a ratio exposed by Flow as a dropdown option instead of a radio',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Settings trigger"></button></flow-base-prompt-box>';
 let ratioSelected=false;
 const trigger=document.querySelector('button')!;
 trigger.onclick=()=>{
  const old=document.querySelector('section');if(old){old.remove();return;}
  const panel=document.createElement('section');panel.className='settings';
  for(const name of ['Image','x1']){const b=document.createElement('button');b.textContent=name;b.setAttribute('role','radio');b.setAttribute('aria-checked','true');panel.append(b);}
  const ratio=document.createElement('button');ratio.textContent='9:16';ratio.setAttribute('aria-haspopup','listbox');ratio.setAttribute('aria-expanded','false');
  ratio.onclick=()=>{ratio.setAttribute('aria-expanded','true');const option=document.createElement('button');option.setAttribute('role','option');option.textContent='9:16';option.onclick=()=>{option.setAttribute('aria-selected','true');ratioSelected=true;};panel.append(option);};
  panel.append(ratio);document.body.append(panel);
 };
 await FlowV2Driver.configure({mediaType:'Image',model:'current-image',ratio:'9:16'});
 expect(ratioSelected).toBe(true);
 expect(document.querySelector('.settings')).toBeNull();
});

it('accepts Flow Vietnamese ratio trigger as a readback when requested ratio is already active',async()=>{
 document.body.innerHTML='<flow-base-prompt-box></flow-base-prompt-box><button class="aspect-ratio-menu-trigger" aria-label="Tỷ lệ khung hình: 9:16" aria-expanded="false">9:16 arrow_drop_down</button>';
 const trigger=document.querySelector('button')!;
 await FlowV2Driver.ratio('9:16');
 expect(trigger.getAttribute('aria-expanded')).toBe('false');
});
