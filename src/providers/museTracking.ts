export const museStopButton = (root:ParentNode=document) => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(b=>
  !b.disabled && /stop task|stop generating|dừng nhiệm vụ|dừng tạo/i.test([b.getAttribute('aria-label'),b.title,b.textContent].join(' ')));

export function museVideoUrls(root:ParentNode=document):string[]{
  return Array.from(root.querySelectorAll<HTMLVideoElement>('video')).filter(v=>{
    if(v.closest('[data-hatch-avatar-layer],header,nav,[class*="avatar" i],[class*="mascot" i]'))return false;
    return !/avatar|mascot|loading|spinner/i.test([v.getAttribute('aria-label'),v.src].join(' '));
  }).map(v=>v.currentSrc||v.src||v.querySelector('source')?.src||'').filter(Boolean);
}

export function museMessageAccepted(before:string,after:string,prompt:string,editorValue:string,originalThread:string|undefined,currentThread:string|undefined):boolean {
  if(currentThread&&currentThread!=='new'&&currentThread!==originalThread)return true;
  const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
  // Repeated prompt text from an older test is never acknowledgement.
  const needle=norm(prompt),old=norm(before),next=norm(after);
  const count=(s:string)=>needle?s.split(needle).length-1:0;
  return !!needle&&!norm(editorValue)&&next!==old&&count(next)>count(old);
}

/** Only bind /new to a real thread when this request's prompt is visible there. */
export function bindMuseThread(expected:string|undefined,current:string|undefined,prompt:string,body:string):string|undefined {
  if(expected&&expected!=='new') {if(current!==expected)throw Error('MUSE_THREAD_CHANGED');return expected;}
  if(!current||current==='new')return undefined;
  const normalize=(s:string)=>s.replace(/\s+/g,' ').trim();
  const prefix=normalize(prompt).slice(0,120);
  if(!prefix||!normalize(body).includes(prefix))throw Error('MUSE_THREAD_UNVERIFIED');
  return current;
}

export function museActivity(prompt:string,root:Document=document) {
  const stop=museStopButton(root);
  const row=stop?.closest('[data-task-id],[role="listitem"],.group\\/stacked-row')||stop?.parentElement?.parentElement?.parentElement;
  const taskText=(row as HTMLElement)?.innerText||row?.textContent||'';
  const log=root.querySelector('[role="log"], [aria-label="Tin nhắn chat"]');
  const all=((log as HTMLElement)?.innerText||log?.textContent||root.body?.innerText||root.body?.textContent||'').replace(/\s+/g,' ');
  const prefix=prompt.replace(/\s+/g,' ').trim().slice(0,120),at=prefix?all.lastIndexOf(prefix):-1;
  // Exclude prompt instructions and historical task lists from progress/error text.
  const reply=at>=0?all.slice(at+prefix.length+Math.max(0,prompt.replace(/\s+/g,' ').trim().length-prefix.length)):'';
  const status=stop?taskText:reply;
  const terminal=!stop&&/task (?:was )?(?:cancelled|canceled)|generation (?:was )?(?:cancelled|canceled)|đã hủy (?:nhiệm vụ|tạo video)/i.test(status)?'cancelled'
    :!stop&&/generation failed|task failed|tạo video thất bại/i.test(status)?'failed':undefined;
  const stage=/rendering|stitching|composit|đang ghép|đang kết xuất/i.test(status)?'stitching'
    :/placing|đặt.*(?:đá|ngọc|hạt)/i.test(status)?'placing_details'
    :/checking|verifying|analy[sz]ing|kiểm tra|phân tích/i.test(status)?'checking_frames'
    :/creating|generating|đang tạo/i.test(status)?'generating'
    :/delivered|here.s.*video|đã tạo|đã giao/i.test(status)?'delivered'
    :stop?'working':'submitted';
  return {running:!!stop,stage,terminal};
}
