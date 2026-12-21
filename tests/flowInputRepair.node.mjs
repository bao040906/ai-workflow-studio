// Bundle flowV2Driver.ts as ESM, then set FLOW_REPAIR_DRIVER to its file URL.
import {test} from 'node:test';
import assert from 'node:assert/strict';
const {FlowV2Driver:D}=await import(process.env.FLOW_REPAIR_DRIVER);
function fixture(){
 D.pause=async()=>{};
 const first={id:'first',name:'first.png'},last={id:'last',name:'last.png'};
 const state={first:{identity:first,ready:true},last:null};
 const slots=['first','last'].map(key=>({querySelector:()=>state[key]}));
 D.composer=()=>({querySelectorAll:()=>slots});
 D.attachmentReady=slot=>!!state[slot]?.ready;
 D.referenceMatches=(image,chip)=>image===chip.identity;
 D.assetSearch=()=>undefined;
 D.assertFramesReady=()=>{assert.equal(state.first.identity,first);assert.equal(state.last.identity,last);assert.ok(state.last.ready);};
 D.assertReferencesReady=()=>{};
 D.wait=async(read)=>{const v=read();if(!v)throw Error('FLOW_TIMEOUT: fixture');return v;};
 return {first,last,state,request:{frames:{firstFrame:first,lastFrame:last}}};
}
test('repairs only missing second frame and keeps first frame untouched',async()=>{
 const f=fixture(),calls=[];let attempts=0;
 D.attach=async(image,slot)=>{calls.push(slot);if(++attempts<3)throw Error('FLOW_TIMEOUT: picker');f.state.last={identity:image,ready:true};return {slot};};
 await D.attachInputs(f.request,async()=>{throw Error('unexpected upload');});
 assert.deepEqual(calls,['last','last','last']);
});
test('accepts a late successful selection without selecting or uploading twice',async()=>{
 const f=fixture();let attempts=0;
 D.attach=async(image)=>{attempts++;f.state.last={identity:image,ready:false};throw Error('FLOW_TIMEOUT: thumbnail');};
 D.wait=async(read)=>{f.state.last.ready=true;assert.ok(read());};
 await D.attachInputs(f.request,async()=>{});assert.equal(attempts,1);
});
test('reuses uploaded asset when Flow indexing fails on first check',async()=>{
 const f=fixture();let attempts=0,uploads=0;
 D.attach=async(image,slot,upload)=>{await upload(image);if(++attempts===1)throw Error('FLOW_UPLOAD_NOT_INDEXED');f.state.last={identity:image,ready:true};return {slot};};
 await D.attachInputs(f.request,async()=>{uploads++;return {name:'persisted.png'};});
 assert.equal(uploads,1);assert.equal(attempts,2);
});
test('does not retry a different image or submit a generation',async()=>{
 const f=fixture();let attempts=0;
 D.attach=async()=>{attempts++;throw Error('FLOW_FRAME_MISMATCH');};
 await assert.rejects(D.attachInputs(f.request,async()=>{}),/FLOW_FRAME_MISMATCH/);assert.equal(attempts,1);
});
test('replaces only the wrong last-frame thumbnail before retrying',async()=>{
 const f=fixture();let attempts=0,removed=0;
 D.removeStaleFrame=async(slot)=>{assert.equal(slot,'last');removed++;f.state.last=null;};
 D.attach=async(image,slot)=>{attempts++;if(attempts===1){f.state.last={identity:f.first,ready:true};throw Error('FLOW_FRAME_MISMATCH');}f.state.last={identity:image,ready:true};return {slot};};
 await D.attachInputs(f.request,async()=>{});
 assert.equal(attempts,2);assert.equal(removed,1);assert.equal(f.state.first.identity,f.first);
});
