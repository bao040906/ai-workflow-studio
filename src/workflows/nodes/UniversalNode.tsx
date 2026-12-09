import React, { memo } from 'react';
import { Handle, Position, NodeProps, useReactFlow } from '@xyflow/react';
import { WorkflowNodeData, PORT_COLORS } from '../types';
import { Play, Copy, Trash2, Power, Eye, RefreshCw } from 'lucide-react';

export const UniversalNode = memo(({ id, data, selected }: any) => {
  const nodeData = data as WorkflowNodeData;
  const {setNodes} = useReactFlow();
  const configure=(patch:Record<string,any>)=>setNodes(nodes=>nodes.map(n=>n.id===id?{...n,data:{...n.data,config:{...(n.data as any).config,...patch}}}:n));
  const isEnabled = nodeData.enabled !== false;
  const status = nodeData.status || 'idle';

  return (
    <div
      className={`node-card ${selected ? 'selected' : ''} ${!isEnabled ? 'disabled' : ''}`}
      style={{
        width: nodeData.type === 'note_group' ? 320 : 260,
        backgroundColor: nodeData.type === 'note_group' ? 'rgba(30, 41, 59, 0.7)' : undefined,
      }}
    >
      {/* Input Handles */}
      <Handle
        type="target"
        position={Position.Left}
        id="input"
        className="react-flow__handle"
        style={{ top: '50%', backgroundColor: PORT_COLORS.any }}
      />
      {['flow_generate','muse'].includes(nodeData.type) && (
        <>
          <Handle
            type="target"
            position={Position.Left}
            id="prompt"
            className="react-flow__handle"
            style={{ top: '30%', backgroundColor: PORT_COLORS.text }}
          />
          <Handle
            type="target"
            position={Position.Left}
            id="ref_media"
            className="react-flow__handle"
            style={{ top: '70%', backgroundColor: PORT_COLORS.image }}
          />
        </>
      )}

      {nodeData.type==='flow_generate'&&(['first_frame','last_frame'] as const).map((name,i)=><Handle key={name} type="target" position={Position.Left} id={name} style={{top: i===0?'80%':'90%',backgroundColor:PORT_COLORS.frame}}/>)}
      {/* Header */}
      <div className="node-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontWeight: 600, fontSize: 12 }}>{nodeData.label}</span>
          {nodeData.slug && (
            <span
              style={{
                fontSize: 10,
                backgroundColor: 'rgba(99, 102, 241, 0.2)',
                color: '#818cf8',
                padding: '1px 5px',
                borderRadius: 4,
              }}
            >
              @{nodeData.slug}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className="btn btn-secondary"
            style={{ padding: '2px 5px', fontSize: 10 }}
            title={isEnabled ? 'Disable' : 'Enable'}
            onClick={() => {
              nodeData.enabled = !isEnabled;
            }}
          >
            <Power size={11} color={isEnabled ? '#10b981' : '#64748b'} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="node-body">
        {/* Status Indicator */}
        {status !== 'idle' && (
          <div
            style={{
              fontSize: 11,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              color:
                status === 'completed'
                  ? '#10b981'
                  : status === 'failed'
                  ? '#ef4444'
                  : status === 'running'
                  ? '#6366f1'
                  : '#94a3b8',
            }}
          >
            {status === 'running' && <RefreshCw size={11} className="spin" />}
            Status: {status.toUpperCase()}
          </div>
        )}

        {/* Node-specific configuration view */}
        {nodeData.type === 'text' && (
          <textarea
            rows={3}
            value={nodeData.config?.text || ''}
            placeholder="Text template or prompt..."
            onChange={(e) => {
              configure({text:e.target.value});
            }}
          />
        )}

        {nodeData.type === 'wait' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>Delay:</span>
            <input
              type="number"
              style={{ width: 60 }}
              value={nodeData.config?.seconds || 3}
              min={1}
              max={60}
              onChange={(e) => {
                nodeData.config.seconds = Number(e.target.value);
              }}
            />
            <span>sec</span>
          </div>
        )}

        {nodeData.type === 'condition' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11 }}>Operator:</span>
            <select
              value={nodeData.config?.operator || 'equals'}
              onChange={(e) => {
                nodeData.config.operator = e.target.value;
              }}
            >
              <option value="equals">Equals</option>
              <option value="contains">Contains</option>
              <option value="not_empty">Not Empty</option>
            </select>
          </div>
        )}

        {['flow_generate','muse'].includes(nodeData.type) && <div className="nodrag" style={{display:'grid',gap:6}}>
          <label>Prompt<textarea value={nodeData.config.prompt||''} onChange={e=>configure({prompt:e.target.value})}/></label>
          <label>Type<select value={nodeData.config.mediaType||'Image'} onChange={e=>configure({mediaType:e.target.value,model:e.target.value==='Video'?'current-video':'current-image'})}><option>Image</option><option>Video</option></select></label>
          <label>Model<input value={nodeData.config.model||'current-image'} onChange={e=>configure({model:e.target.value})}/></label>
          <label>Ratio<select value={nodeData.config.ratio||'9:16'} onChange={e=>configure({ratio:e.target.value})}>{['9:16','16:9','1:1','4:3','3:4'].map(v=><option key={v}>{v}</option>)}</select></label>
          <label>Duration<input value={nodeData.config.duration||'default'} onChange={e=>configure({duration:e.target.value})}/></label>
          <label>Thinking<select value={nodeData.config.thinkingLevel||'current'} onChange={e=>configure({thinkingLevel:e.target.value})}>{['current','Low','Medium','High'].map(v=><option key={v}>{v}</option>)}</select></label>
          <label><input type="checkbox" checked={nodeData.config.autoDownload ?? nodeData.config.mediaType==='Video'} onChange={e=>configure({autoDownload:e.target.checked})}/>Auto download video (when URL is accessible)</label>
          <small>Connect prompt and reference ports. Flow first/last frame ports are below references. Named model and thinking settings require verified controls.</small>
        </div>}
        {nodeData.type==='reference_media' && <div className="nodrag">
          <label>Image URL<input value={nodeData.config.mediaUrl||''} onChange={e=>configure({mediaUrl:e.target.value})}/></label>
          <label>Upload image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>10*1024*1024){alert('Maximum image size: 10 MiB');return;}const reader=new FileReader();reader.onload=()=>configure({mediaUrl:reader.result});reader.readAsDataURL(file);}}/></label>
        </div>}
        {/* Result Preview */}
        {nodeData.result && (
          <div
            style={{
              padding: 6,
              background: 'rgba(0,0,0,0.3)',
              borderRadius: 6,
              fontSize: 11,
              maxHeight: 70,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {typeof nodeData.result === 'string'
              ? nodeData.result
              : JSON.stringify(nodeData.result).slice(0, 100)}
          </div>
        )}
      </div>

      {/* Output Handles */}
      <Handle
        type="source"
        position={Position.Right}
        id="output"
        className="react-flow__handle"
        style={{ top: '50%', backgroundColor: PORT_COLORS.any }}
      />
      {nodeData.type === 'condition' && (
        <>
          <Handle
            type="source"
            position={Position.Right}
            id="true"
            className="react-flow__handle"
            style={{ top: '30%', backgroundColor: '#10b981' }}
          />
          <Handle
            type="source"
            position={Position.Right}
            id="false"
            className="react-flow__handle"
            style={{ top: '70%', backgroundColor: '#ef4444' }}
          />
        </>
      )}
    </div>
  );
});
