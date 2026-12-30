export const FLOW_STEP_GAP_MS=30000;
export const FLOW_RATE_BACKOFF_MS=15*60*1000;
const KEY='aiws_flow_pacing_v1';
interface State{nextAt:number;blockedUntil:number;completed:string[]}
let memory:State={nextAt:0,blockedUntil:0,completed:[]};
let lane=Promise.resolve();
const storage=()=>typeof chrome!=='undefined'?chrome.storage?.local:undefined;
async function read():Promise<State>{return (await storage()?.get(KEY))?.[KEY]||memory;}
async function write(state:State){memory=state;await storage()?.set({[KEY]:state});}
async function serial<T>(fn:()=>Promise<T>):Promise<T>{const previous=lane;let release!:()=>void;lane=new Promise(r=>release=r);await previous;try{return await fn();}finally{release();}}
export function flowRestriction(text:string):string|undefined{
 if(/FLOW_VERIFICATION_REQUIRED|captcha|unusual (?:activity|traffic)|verify (?:you are|that you)|xác minh.*(?:người|robot)/i.test(text))return 'FLOW_VERIFICATION_REQUIRED';
 if(/HTTP_429|\b429\b|too many requests|rate.?limit|resource.?exhausted|try again later|temporarily (?:blocked|unavailable)|quá nhiều yêu cầu|giới hạn.*(?:tạo|yêu cầu)|thử lại sau/i.test(text))return 'FLOW_RATE_LIMITED';
}
export async function waitFlowTurn(shouldStop?:()=>Promise<boolean>){
  for(;;){
   if(await shouldStop?.())throw Error('FLOW_QUEUE_STOPPED: Lô đã dừng trong thời gian nghỉ; chưa gửi yêu cầu mới.');
   const wait=await serial(async()=>{
   const state=await read(),now=Date.now();
   if(state.blockedUntil>now)throw Error('FLOW_RATE_LIMITED: Flow đang trong thời gian nghỉ do giới hạn. Thử lại sau '+Math.ceil((state.blockedUntil-now)/60000)+' phút; không tự gửi lại.');
   const remaining=Math.max(0,state.nextAt-now);
   if(remaining<=0)await write({...state,nextAt:now+FLOW_STEP_GAP_MS});
   return remaining;
   });
   if(wait<=0)return;
   await new Promise(r=>setTimeout(r,Math.min(wait,1000)));
  }
}
export async function flowFinished(identifier:string){
 await serial(async()=>{const state=await read();if(state.completed.includes(identifier))return;await write({...state,nextAt:Math.max(state.nextAt,Date.now()+FLOW_STEP_GAP_MS),completed:[...state.completed,identifier].slice(-100)});});
}
export async function flowLimited(text:string){
 if(!flowRestriction(text))return;
 await serial(async()=>{const state=await read();await write({...state,blockedUntil:Math.max(state.blockedUntil,Date.now()+FLOW_RATE_BACKOFF_MS)});});
}
