import React, {useEffect,useState,useRef} from 'react';
import {requestAgent,requestAgentFolder} from './client';
import {readFileProducts,type FileProduct} from './input';
import type {FileAgentBatch} from './worker';
import {VideoEditorPanel} from './VideoEditorPanel';
import './agent.css';

export function AgentPanel({bridgeToken}:{bridgeToken?:string}={}) {
  const [tab,setTab]=useState<'a1'|'a2'>('a1'),[products,setProducts]=useState<FileProduct[]>([]),[url,setUrl]=useState('');
  const [selectedUrls,setSelectedUrls]=useState<Set<string>>(new Set());
  const [directory,setDirectory]=useState(''),[provider,setProvider]=useState<'flow'|'muse'>('flow');
  const [batch,setBatch]=useState<FileAgentBatch>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[warnings,setWarnings]=useState<string[]>([]);
  const [reconcilePath,setReconcilePath]=useState(''),[confirmReconcile,setConfirmReconcile]=useState(false);
  const [existingVideos,setExistingVideos]=useState<{token:string;title:string}[]>([]),[existingToken,setExistingToken]=useState('');
  const [confirmedNoActiveProviderJob,setConfirmedNoActiveProviderJob]=useState(false);
  const queueId=useRef<string>();
  useEffect(()=>{
    let live=true;
    void requestAgent('A1_AGENT_STATE').then(r=>{if(!live)return;setBatch(r.batch);if(r.draft){const savedProducts=r.draft.products||[];setProducts(savedProducts);setSelectedUrls(new Set(savedProducts.map((p:FileProduct)=>p.productUrl)));setDirectory(r.draft.directory||'');setProvider(r.draft.provider==='muse'?'muse':'flow');}}).catch(e=>{if(live)setMessage(e.message);});
    const timer=setInterval(()=>{void requestAgent('A1_AGENT_STATE').then(r=>{if(live){setBatch(r.batch);if(r.draft?.directory)setDirectory(r.draft.directory);if(r.draft&&(!queueId.current||queueId.current===r.draft.queueId)){const rows:FileProduct[]=r.draft.products||[];setProducts(rows);setSelectedUrls(current=>new Set([...current].filter(url=>rows.some(p=>p.productUrl===url))));}}}).catch(()=>{});},2000);
    return ()=>{live=false;clearInterval(timer);};
  },[]);
  const act=async(fn:()=>Promise<void>)=>{setBusy(true);setMessage('');try{await fn();}catch(e:any){setMessage(e.message);}finally{setBusy(false);}};
  const draft=async(next:FileProduct[],folder=directory,choice=provider)=>{queueId.current='pending';try{const r=await requestAgent('A1_AGENT_DRAFT',{products:next,directory:folder,provider:choice});queueId.current=r.draft?.queueId;return r;}catch(e){queueId.current=undefined;throw e;}};
  const load=async(text:string)=>{
    setConfirmedNoActiveProviderJob(false);
    const result=await readFileProducts(text,setMessage,async link=>(await requestAgent('A1_AGENT_FETCH',{url:link})).text);
    setProducts(result.products);setSelectedUrls(new Set(result.products.map(p=>p.productUrl)));setWarnings(result.warnings);await draft(result.products);
    setMessage(`Đã tạo ${result.products.length} dòng title${result.products.length<30?' (file có ít hơn 30 sản phẩm hợp lệ)':''}.`);
  };
  const selectedProducts=products.filter(p=>selectedUrls.has(p.productUrl));
  const uncertainPhases:FileAgentBatch['items'][number]['phase'][]=['submitting','running','download_starting','downloading'];
  const uncertainItem=batch?.items.find(item=>uncertainPhases.includes(item.phase));
  const needsFlowCheck=!!batch&&['stopped','error'].includes(batch.status)&&(!!uncertainItem||!!batch.blockedJobId);
  const runProducts=async(rows:FileProduct[])=>{
    if(!rows.length)throw Error('Chọn ít nhất một sản phẩm.');
    if(needsFlowCheck&&!confirmedNoActiveProviderJob)throw Error('Hãy kiểm tra tab Flow/Muse trước khi chạy lại lô chưa rõ kết quả.');
    await draft(products,directory,provider);
    const result=await requestAgent('A1_AGENT_START',{products:rows,directory,provider,confirmNoActiveProviderJob:needsFlowCheck&&confirmedNoActiveProviderJob});setBatch(result.batch);setConfirmedNoActiveProviderJob(false);
  };
  const locked=!!batch && ['running','paused'].includes(batch.status);
  const savedCount=batch?.items.filter(i=>i.phase==='saved').length||0;
  const statusLabel=batch?.status==='completed'?'Hoàn tất':batch?.status==='error'?'Cần kiểm tra':batch?.status==='paused'?'Tạm dừng':batch?.status==='stopped'?'Đã dừng':'Đang chạy';
  const stopAgent=async()=>{const result=await requestAgent('A1_AGENT_STOP');setBatch(result.batch);setConfirmedNoActiveProviderJob(false);};
  return <section className="aiws-agent" aria-label="Agent 1 và Agent 2">
    <header className="agent-heading"><div><span className="agent-eyebrow">AI WORKFLOW STUDIO</span><h2>Agent</h2></div><span className="agent-limit">Tối đa 30 sản phẩm</span></header>
    <nav className="agent-tabs" aria-label="Chọn agent"><button className={tab==='a1'?'chosen':''} aria-pressed={tab==='a1'} onClick={()=>setTab('a1')}>Agent 1 <span>Tạo video</span></button><button className={tab==='a2'?'chosen':''} aria-pressed={tab==='a2'} onClick={()=>setTab('a2')}>Agent 2 <span>Chèn ảnh vào video</span></button></nav>
    {tab==='a1'?<>
      <div className="agent-intro"><strong>Tạo video từ danh sách sản phẩm</strong><p>Nạp file hoặc danh sách link. Agent đọc tên và ảnh, rồi chạy từng sản phẩm trên workflow hiện tại.</p></div>
      <div className="agent-section"><h3>1. Nguồn sản phẩm</h3>
      <label>Chọn file dữ liệu <small>CSV, JSON, TXT, Markdown hoặc HTML · tối đa 10 MB</small>
        <input aria-label="File dữ liệu sản phẩm" disabled={busy||locked} type="file" accept=".csv,.tsv,.json,.txt,.md,.html,.htm,.log" onChange={e=>{const file=e.target.files?.[0];if(file)void act(async()=>{if(file.size>10*1024*1024)throw Error('File vượt 10 MB.');await load(await file.text());});e.target.value='';}}/>
      </label>
      <label>Link tải file dữ liệu<input disabled={busy||locked} value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://…/san-pham.txt"/></label>
      <button className="agent-button secondary" disabled={busy||locked||!url.trim()} onClick={()=>void act(async()=>{const result=await requestAgent('A1_AGENT_FETCH',{url:url.trim()});await load(result.text);})}>↓ Đọc danh sách từ link</button>
      </div>
      <div className="agent-section"><h3>2. Cách tạo và nơi lưu</h3>
      <label>Nhà cung cấp video<select disabled={busy||locked} value={provider} onChange={e=>{const v=e.target.value as 'flow'|'muse';setProvider(v);void act(async()=>{await draft(products,directory,v);});}}><option value="flow">Google Flow</option><option value="muse">Muse · Spark 1.3</option></select></label>
      <label>Thư mục lưu video<input aria-label="Thư mục lưu video" readOnly value={directory} placeholder="Chưa chọn thư mục"/></label>
      <button className="agent-button secondary folder-button" disabled={busy||locked} onClick={()=>void act(async()=>{const extensionPage=typeof location!=='undefined'&&location.protocol==='chrome-extension:';const result=extensionPage&&bridgeToken!==undefined?await requestAgentFolder(bridgeToken):await requestAgent('A1_AGENT_FOLDER');if(result.directory){setDirectory(result.directory);await draft(products,result.directory);}})}>📁 Chọn thư mục lưu video</button>
      </div>
      <div className="agent-section"><h3>Chỉ tải video đã có</h3><p>Đọc các video đang hiển thị trong một tab Flow. Tải bản gốc về thư mục ở trên, giữ nguyên batch.</p>
      <button className="agent-button secondary" disabled={busy} onClick={()=>void act(async()=>{const r=await requestAgent('A1_AGENT_EXISTING_LIST');setExistingVideos(r.videos);setExistingToken('');setMessage('Chọn đúng video đã có để tải.');})}>Đọc video đã có trên Flow</button>
      <select aria-label="Video Flow đã có" disabled={busy} value={existingToken} onChange={e=>setExistingToken(e.target.value)}><option value="">Chọn video</option>{existingVideos.map((v,i)=><option key={v.token} value={v.token}>{i+1}. {v.title}</option>)}</select>
      <button className="agent-button primary" disabled={busy||!existingToken||!directory} onClick={()=>void act(async()=>{const r=await requestAgent('A1_AGENT_EXISTING_SAVE',{token:existingToken,directory});setExistingToken('');setMessage('Đã lưu video có sẵn: '+r.finalPath+' · '+r.bytes+' byte');})}>Chỉ tải video đã có</button></div>
      <div className="product-list-heading"><div><h3>3. Sản phẩm</h3><strong>{products.length} / 30 dòng</strong></div><small>Chọn một dòng để chạy riêng hoặc chọn nhiều dòng.</small></div>
      <div className="product-table-wrap">
        <table className="product-table" aria-label="Danh sách sản phẩm tạo video">
          <thead><tr><th scope="col"><input type="checkbox" aria-label="Chọn tất cả sản phẩm" checked={!!products.length&&selectedUrls.size===products.length} disabled={busy||locked||!products.length} onChange={e=>setSelectedUrls(e.target.checked?new Set(products.map(p=>p.productUrl)):new Set())}/></th><th scope="col">Ảnh và tên sản phẩm</th><th scope="col">Tạo video</th></tr></thead>
          <tbody>{products.map(product=><tr key={product.productUrl}>
            <td><input type="checkbox" aria-label={'Chọn ' + product.title} checked={selectedUrls.has(product.productUrl)} disabled={busy||locked} onChange={e=>setSelectedUrls(current=>{const next=new Set(current);if(e.target.checked)next.add(product.productUrl);else next.delete(product.productUrl);return next;})}/></td>
            <td><div className="product-cell"><img src={product.imageUrl} alt="" loading="lazy"/><div><strong>{product.title}</strong><a href={product.productUrl} target="_blank" rel="noreferrer">Mở trang sản phẩm</a></div></div></td>
            <td><button disabled={busy||locked||!directory} onClick={()=>void act(()=>runProducts([product]))}>Tạo video</button></td>
          </tr>)}</tbody>
        </table>
        {!products.length&&<p className="product-table-empty">Tên và ảnh sản phẩm sẽ xuất hiện tại đây sau khi đọc file.</p>}
      </div>
      {!!warnings.length&&<details><summary>Bỏ qua {warnings.length} dòng chưa hợp lệ</summary>{warnings.slice(0,30).map((w,i)=><p key={i}>{w}</p>)}</details>}
      {needsFlowCheck&&<div className="batch-warning" role="alert"><strong>Kiểm tra job cũ trước khi chạy lại</strong><p>Dòng {Math.max(0,batch!.items.indexOf(uncertainItem!))+1} có thể đã gửi yêu cầu tới {batch!.provider==='flow'?'Flow':'Muse'}. Dừng Agent không hủy job bên đó.</p><label className="confirm-flow-check"><input type="checkbox" checked={confirmedNoActiveProviderJob} onChange={e=>setConfirmedNoActiveProviderJob(e.target.checked)}/><span>Tôi đã kiểm tra tab {batch!.provider==='flow'?'Flow':'Muse'}: không còn job đang chạy hoặc video cần lưu. Có thể bỏ trạng thái lô cũ để chạy lại.</span></label></div>}
      <button className="agent-button primary run-selected-button" disabled={busy||locked||!selectedProducts.length||!directory||(needsFlowCheck&&!confirmedNoActiveProviderJob)} onClick={()=>void act(()=>runProducts(selectedProducts))}>{needsFlowCheck&&confirmedNoActiveProviderJob?'Bỏ lô cũ và chạy lại':'▶ Chạy '+selectedProducts.length+' dòng đã chọn bằng '+(provider==='flow'?'Flow':'Muse')}</button>
      {batch&&<section className={'batch batch--'+batch.status} aria-live="polite" aria-label="Trạng thái batch Agent 1"><div className="batch-heading"><div><span className={'batch-dot batch-dot--'+batch.status}/><strong>{statusLabel}</strong></div><span>{savedCount}/{batch.items.length} video đã lưu</span></div><progress max={Math.max(1,batch.items.length)} value={savedCount} aria-label="Tiến độ lưu video"/><p className="batch-message">{batch.message}</p>
        <div className="batch-actions">{batch.status==='running'&&<button className="agent-button danger" disabled={busy} onClick={()=>void act(stopAgent)}>■ Dừng Agent 1</button>}
        {batch.status==='paused'&&<><button className="agent-button secondary" disabled={busy} onClick={()=>void act(async()=>{setBatch((await requestAgent('A1_AGENT_RESUME')).batch);})}>▶ Tiếp tục kiểm tra lô cũ</button><button className="agent-button danger" disabled={busy} onClick={()=>void act(stopAgent)}>■ Dừng Agent 1</button></>}
        {batch.status==='error'&&<><button className="agent-button secondary" disabled={busy} onClick={()=>void act(async()=>{setBatch((await requestAgent('A1_AGENT_RESUME')).batch);})}>Kiểm tra / tiếp tục lô cũ</button><button className="agent-button danger" disabled={busy} onClick={()=>void act(stopAgent)}>■ Dừng Agent 1</button></>}
        {['error','stopped','paused','completed'].includes(batch.status)&&<button className="agent-button secondary" disabled={busy||((!!uncertainItem||!!batch.blockedJobId)&&!confirmedNoActiveProviderJob)} onClick={()=>void act(async()=>{await requestAgent('A1_AGENT_RESET',{batchId:batch.id,confirmNoActiveProviderJob:confirmedNoActiveProviderJob});setBatch(undefined);setConfirmedNoActiveProviderJob(false);setMessage('Đã lưu lịch sử lô cũ. Bạn có thể nạp lại TXT hoặc chạy danh sách đang chọn.');})}>Kết thúc hàng đợi cũ / nạp lại TXT</button>}</div>
        {['running','paused','stopped'].includes(batch.status)&&<small className="stop-limit">Dừng Agent 1 sẽ ngăn các bước tiếp theo. Job đã gửi tới Flow/Muse không thể hủy từ đây; hãy kiểm tra trang nhà cung cấp trước khi chạy lại.</small>}
        {batch.items.length===1&&batch.status!=='completed'&&<div className="agent-section"><h3>Đối soát video đã lưu cho dòng hiện tại</h3><label>Đường dẫn file đã lưu<input aria-label="File video để đối soát" value={reconcilePath} disabled={busy} onChange={e=>{setReconcilePath(e.target.value);setConfirmReconcile(false);}}/></label><label><input type="checkbox" checked={confirmReconcile} disabled={busy} onChange={e=>setConfirmReconcile(e.target.checked)}/>Tôi xác nhận đây là video của {batch.items[0].product.title}, đã tải từ Flow cho batch này.</label><button className="agent-button secondary" disabled={busy||!confirmReconcile||!reconcilePath} onClick={()=>void act(async()=>{const r=await requestAgent('A1_AGENT_RECONCILE_FILE',{batchId:batch.id,jobId:batch.items[0].product.jobId,sourcePath:reconcilePath,confirmMatch:confirmReconcile});setBatch(r.batch);setMessage('Đã xác minh file và đối soát batch.');})}>Xác minh file và hoàn tất batch</button></div>}
        <details><summary>Kết quả từng sản phẩm</summary>{batch.items.map((item,i)=><p key={item.product.jobId}>{i+1}. {item.product.title} · {item.finalPath || (item.phase==='running'?'Đang chờ kết quả':item.phase==='preparing'?'Đang chuẩn bị':item.phase==='submitting'?'Đang gửi yêu cầu':item.phase==='saved'?'Đã lưu':item.phase)}</p>)}</details>
      </section>}
      <small className="agent-footnote">Giữ tab Canvas và project này mở. Video được xác minh trước khi lưu vào thư mục đã chọn. Agent không tự gửi lại yêu cầu có kết quả chưa rõ.</small>
    </>:<VideoEditorPanel/>}
    <p role="status">{busy?'Đang xử lý… ':''}{message}</p>
  </section>;
}
