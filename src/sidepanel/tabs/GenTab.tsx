import { db, StoredMedia } from '../../storage/db';
import React, { useState, useEffect } from 'react';
import { queueClient } from '../../queue/queueClient';
import { providerRegistry } from '../../providers/registry';
import { Play, Pause, Square, RotateCcw, Upload, Image as ImageIcon, Sparkles } from 'lucide-react';
import { t } from '../../shared/i18n';

export function GenTab() {
  const [provider, setProvider] = useState('demo');
  const [mediaType, setMediaType] = useState<'Image' | 'Video'>('Image');
  const [promptText, setPromptText] = useState('');
  const [model, setModel] = useState('demo-flux-1');
  const [ratio, setRatio] = useState('16:9');
  const [duration, setDuration] = useState('default');
  const [quantity, setQuantity] = useState(1);
  const [refMode, setRefMode] = useState<'all' | 'sequential' | 'none'>('all');
  const [refMediaList, setRefMediaList] = useState<string[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);

  const [media,setMedia]=useState<StoredMedia[]>([]);
  const [firstFrame,setFirstFrame]=useState('');
  const [lastFrame,setLastFrame]=useState('');
  const [prepareOnly,setPrepareOnly]=useState(false);
  const [inputMode,setInputMode]=useState<'ingredients'|'frames'>('ingredients');
  useEffect(()=>{db.media.toArray().then(setMedia);},[]);
  useEffect(()=>{
    const adapter=providerRegistry.get(provider);
    setModel(adapter.models.find(m=>m.type==='both'||m.type.toLowerCase()===mediaType.toLowerCase())?.id || '');
    setDuration(adapter.getCapabilities().supportedDurations[0] || 'default');
  },[provider,mediaType]);
  const importImages=async(files:FileList|null,slot:'refs'|'first'|'last')=>{
    try {
      const ids:string[]=[];
      for(const file of Array.from(files || [])){
        if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('Use PNG/JPEG/WebP, at most 10 MiB');
        const id=crypto.randomUUID();await db.media.put({id,name:file.name,mimeType:file.type,size:file.size,data:file,createdAt:Date.now(),provenance:{source:'upload'}});ids.push(id);
      }
      setMedia(await db.media.toArray());
      if(slot==='first')setFirstFrame(ids[0] || '');else if(slot==='last')setLastFrame(ids[0] || '');else setRefMediaList(previous=>[...previous,...ids]);
    }catch(e:any){alert(e.message);}
  };
  // Parse multi-prompts separated by blank lines
  const parsedPrompts = promptText
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const estimatedTasks = parsedPrompts.length > 0 ? parsedPrompts.length * quantity : 0;

  const currentAdapter = providerRegistry.get(provider);
  const caps = currentAdapter.getCapabilities();

  // Load draft on mount
  useEffect(() => {
    const draft = localStorage.getItem('ai_gen_draft');
    if (draft) setPromptText(draft);
  }, []);

  // Save draft on edit
  const onPromptChange = (val: string) => {
    setPromptText(val);
    localStorage.setItem('ai_gen_draft', val);
  };

  const handleStart = async () => {
    if (parsedPrompts.length === 0) {
      alert('Please enter at least one prompt.');
      return;
    }

    if(inputMode==='frames'&&mediaType==='Video'&&!firstFrame&&!lastFrame){alert('Chọn ít nhất một frame');return;}
    setIsGenerating(true);
    try {
      const job = await queueClient.submitJob({
        owner: 'gen',
        label: `Gen: ${parsedPrompts[0].slice(0, 30)}...`,
        prompts: parsedPrompts,
        provider,
        mediaType,
        model,
        ratio,
        duration,
        quantity,
        refMode,
        refMediaIds:inputMode==='frames'&&mediaType==='Video'?[]:refMediaList,
        frames:inputMode==='frames'&&mediaType==='Video'?{firstFrameMediaId:firstFrame || undefined,lastFrameMediaId:lastFrame || undefined}:undefined,
        prepareOnly,
      });
      setActiveJobId(job.id);
    } catch (err: any) {
      alert(`Error starting generation: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = String(event.target?.result || '');
      if (file.name.endsWith('.json')) {
        try {
          const json = JSON.parse(content);
          if (Array.isArray(json)) {
            setPromptText(json.map((j) => (typeof j === 'string' ? j : j.prompt || JSON.stringify(j))).join('\n\n'));
          }
        } catch {
          alert('Invalid JSON format');
        }
      } else {
        // TXT or CSV
        setPromptText(content);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Provider & Media Type Selection */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 3 }}>Provider</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {providerRegistry.getAll().map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 3 }}>Media Type</label>
          <select value={mediaType} onChange={(e) => setMediaType(e.target.value as any)}>
            <option value="Image">Image</option>
            {caps.supportsTextToVideo && <option value="Video">Video</option>}
          </select>
        </div>
      </div>

      {/* Model & Aspect Ratio */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <div>
          <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 3 }}>Model</label>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {currentAdapter.models
              .filter((m) => m.type === 'both' || m.type.toLowerCase() === mediaType.toLowerCase())
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
          </select>
        </div>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 3 }}>Aspect Ratio</label>
          <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
            {caps.supportedRatios.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Video Duration (if video) */}
      {mediaType === 'Video' && caps.supportedDurations.length > 0 && (
        <div>
          <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 3 }}>Duration</label>
          <select value={duration} onChange={(e) => setDuration(e.target.value)}>
            {caps.supportedDurations.map((d) => (
              <option key={d} value={d}>
                {d==='default'?'Current Flow duration':d}
              </option>
            ))}
          </select>
        </div>
      )}

      {provider==='flow' && <p style={{fontSize:12}}>Flow dùng model đang chọn trên trang. Chuẩn bị chỉ gắn ảnh/điền prompt; không gửi tạo.</p>}
      {(caps.supportsImageToImage||caps.supportsFrames) && <fieldset><legend>Ảnh tham chiếu / Frames</legend>
        {mediaType==='Video'&&caps.supportsFrames&&<select aria-label="Video input mode" value={inputMode} onChange={e=>setInputMode(e.target.value as any)}><option value="ingredients">Ingredients</option><option value="frames">First / last frames</option></select>}
        {inputMode==='frames'&&mediaType==='Video'?(['first','last'] as const).map(slot=><div key={slot}>
          <label>{slot==='first'?'Frame đầu':'Frame cuối'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>importImages(e.target.files,slot)}/></label>
          <select aria-label={slot+' frame'} value={slot==='first'?firstFrame:lastFrame} onChange={e=>(slot==='first'?setFirstFrame:setLastFrame)(e.target.value)}><option value="">Không chọn</option>{media.filter(m=>m.mimeType.startsWith('image/')).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
        </div>):<div>
          <input aria-label="Upload reference images" type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>importImages(e.target.files,'refs')}/>
          <select aria-label="Reference mapping" value={refMode} onChange={e=>setRefMode(e.target.value as any)}><option value="all">All</option><option value="sequential">Sequential</option><option value="none">None</option></select>
          <select aria-label="Add from library" value="" onChange={e=>{if(e.target.value)setRefMediaList(v=>[...v,e.target.value]);}}><option value="">Chọn ảnh từ thư viện</option>{media.filter(m=>m.mimeType.startsWith('image/')).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>
          {refMediaList.map((id,index)=><div key={id+'_'+index}>{media.find(m=>m.id===id)?.name || id}<button onClick={()=>setRefMediaList(v=>v.filter((_,i)=>i!==index))}>Bỏ</button></div>)}
        </div>}
        {provider==='flow'&&<label><input type="checkbox" checked={prepareOnly} onChange={e=>setPrepareOnly(e.target.checked)}/>Chỉ chuẩn bị trên Flow (không gửi tạo)</label>}
      </fieldset>}
      {/* Prompt Editor */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <label style={{ fontSize: 11, color: '#94a3b8' }}>
            Prompts ({parsedPrompts.length} prompt, {estimatedTasks} outputs)
          </label>
          <label style={{ fontSize: 11, color: '#818cf8', cursor: 'pointer' }}>
            Import TXT/CSV/JSON
            <input type="file" accept=".txt,.csv,.json" onChange={handleImportFile} style={{ display: 'none' }} />
          </label>
        </div>
        <textarea
          rows={5}
          value={promptText}
          onChange={(e) => onPromptChange(e.target.value)}
          placeholder="Enter prompt here... Multiple prompts separated by a blank line."
        />
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button
          className="btn btn-primary"
          style={{ flex: 1 }}
          onClick={handleStart}
          disabled={isGenerating || parsedPrompts.length === 0}
        >
          <Play size={14} /> Start Generation ({parsedPrompts.length || 0})
        </button>

        {activeJobId && (
          <button
            className="btn btn-secondary"
            onClick={() => queueClient.pauseJob(activeJobId)}
            title="Pause Current Batch"
          >
            <Pause size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
