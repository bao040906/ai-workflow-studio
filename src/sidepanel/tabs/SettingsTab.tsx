import {AgentPanel} from '../../integrations/fileAgent/AgentPanel';
import {VersionSettings} from './VersionSettings';
import React,{useState,useEffect} from 'react';
import {getSettings,saveSettings,type ExtensionSettings,DEFAULT_SETTINGS} from '../../storage/chromeStorage';
import {setLanguage} from '../../shared/i18n';
import {db} from '../../storage/db';
import {Save,Download,Upload} from 'lucide-react';
export function SettingsTab(){
  const [settings,setSettingsState]=useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [isSaved,setIsSaved]=useState(false);
  const loadSettings=async()=>setSettingsState(await getSettings());
  useEffect(()=>{void loadSettings();},[]);
  const handleSave=async()=>{await saveSettings(settings);setLanguage(settings.language);setIsSaved(true);setTimeout(()=>setIsSaved(false),2000);};
  const handleExportBackup = async () => {
    const backupSettings = { ...settings };
    delete backupSettings.aninailBridge;
    const backup = {
      version: 1,
      timestamp: Date.now(),
      settings: backupSettings,
      prompts: await db.prompts.toArray(),
      workflows: await db.workflows.toArray(),
      templates: await db.templates.toArray(),
      history: await db.history.toArray(),
    };

    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai_workflow_studio_backup_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(String(event.target?.result || ''));
        if (data.prompts) await db.prompts.bulkPut(data.prompts);
        if (data.workflows) await db.workflows.bulkPut(data.workflows);
        if (data.templates) await db.templates.bulkPut(data.templates);
        if (data.settings) await saveSettings(data.settings);
        alert('Backup successfully restored!');
        loadSettings();
      } catch (err: any) {
        alert(`Failed to restore backup: ${err.message}`);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 style={{ fontSize: 13, fontWeight: 600 }}>Preferences & System Settings</h2>

      {/* General Settings */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>General & Display</h3>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Language (Ngôn ngữ)</label>
            <select
              value={settings.language}
              onChange={(e) => setSettingsState({ ...settings, language: e.target.value as any })}
            >
              <option value="vi">Tiếng Việt</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Theme</label>
            <select
              value={settings.theme}
              onChange={(e) => setSettingsState({ ...settings, theme: e.target.value as any })}
            >
              <option value="dark">Dark Theme</option>
              <option value="light">Light Theme</option>
            </select>
          </div>
        </div>
      </div>

      {/* Queue & Performance Settings */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>Queue & Rate Limiting</h3>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Concurrency Limit</label>
            <input
              type="number"
              min="1"
              max="5"
              value={settings.concurrency}
              onChange={(e) => setSettingsState({ ...settings, concurrency: Number(e.target.value) })}
            />
          </div>

          <div>
            <label style={{ fontSize: 11, color: '#94a3b8' }}>Pacing Delay (ms)</label>
            <input
              type="number"
              min="500"
              step="500"
              value={settings.delayBetweenMs}
              onChange={(e) => setSettingsState({ ...settings, delayBetweenMs: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>

      {/* API Keys Configuration */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>API Keys (Optional Direct Access)</h3>
        <p style={{ fontSize: 10, color: '#64748b', margin: 0 }}>
          Leave empty to use active logged-in browser tabs.
        </p>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8' }}>OpenAI API Key (ChatGPT / DALL-E)</label>
          <input
            type="password"
            placeholder="sk-..."
            value={settings.apiKeys?.openai || ''}
            onChange={(e) =>
              setSettingsState({
                ...settings,
                apiKeys: { ...settings.apiKeys, openai: e.target.value },
              })
            }
          />
        </div>

        <div>
          <label style={{ fontSize: 11, color: '#94a3b8' }}>Google Gemini API Key (AI Studio)</label>
          <input
            type="password"
            placeholder="AIzaSy..."
            value={settings.apiKeys?.gemini || ''}
            onChange={(e) =>
              setSettingsState({
                ...settings,
                apiKeys: { ...settings.apiKeys, gemini: e.target.value },
              })
            }
          />
        </div>
      </div>

      <section style={{background:'#17251e',padding:14,borderRadius:12,border:'1px solid #28543a',display:'grid',gap:10}} aria-label="Kết nối Agent">
        <h3 style={{margin:0,fontSize:16}}>Kết nối Agent 1 và Agent 2</h3>
        <p style={{margin:0,fontSize:13,lineHeight:1.6}}>Dùng khóa bridge trên máy này để lưu video và chèn ảnh. Nhập khóa rồi bấm Lưu cấu hình.</p>
        <label>Khóa kết nối local MCP bridge<input type="password" autoComplete="new-password" spellCheck={false} placeholder="Khóa trong KHOA-BRIDGE.txt hoặc ANINAIL_BRIDGE_TOKEN" value={settings.aninailBridge?.token||''} onChange={e=>setSettingsState({...settings,aninailBridge:{token:e.target.value}})}/></label>
        <button className="btn btn-primary" onClick={()=>void handleSave()}>Lưu cấu hình bridge</button>
      </section>
      <VersionSettings token={settings.aninailBridge?.token||''}/>

      <AgentPanel bridgeToken={settings.aninailBridge?.token || ''}/>

      {/* Backup & Restore */}
      <div style={{ background: '#1e293b', padding: 10, borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h3 style={{ fontSize: 12, fontWeight: 600, color: '#94a3b8' }}>Data Backup & Migration</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" style={{ flex: 1 }} onClick={handleExportBackup}>
            <Download size={13} /> Export Backup
          </button>
          <label className="btn btn-secondary" style={{ flex: 1, cursor: 'pointer' }}>
            <Upload size={13} /> Restore
            <input type="file" accept=".json" onChange={handleImportBackup} style={{ display: 'none' }} />
          </label>
        </div>
      </div>

      {/* Save Button */}
      <button className="btn btn-primary" onClick={handleSave}>
        <Save size={14} /> {isSaved ? 'Settings Saved!' : 'Save Settings'}
      </button>
    </div>
  );
}
