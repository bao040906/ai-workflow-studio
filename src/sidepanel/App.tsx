import React, { useState } from 'react';
import { GenTab } from './tabs/GenTab';
import { TasksTab } from './tabs/TasksTab';
import { PromptsTab } from './tabs/PromptsTab';
import { PhotosTab } from './tabs/PhotosTab';
import { ToolsTab } from './tabs/ToolsTab';
import { HistoryTab } from './tabs/HistoryTab';
import { StoreTab } from './tabs/StoreTab';
import { SettingsTab } from './tabs/SettingsTab';
import { BRANDING } from '../shared/branding';
import {
  Wand2,
  Workflow,
  Film,
  ListTodo,
  FileText,
  Image as ImageIcon,
  Wrench,
  Clock,
  ShoppingBag,
  Settings,
  ExternalLink,
} from 'lucide-react';

export function App() {
  const [currentTab, setCurrentTab] = useState<string>('gen');

  const openFullPage = (page: string) => {
    if(page==='workflow.html'){
      const url='http://127.0.0.1:5174/canvas.html';
      if(typeof chrome!=='undefined'&&chrome.tabs)void chrome.tabs.create({url});
      else window.open(url,'_blank');
      return;
    }
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      chrome.tabs.create({ url: chrome.runtime.getURL(page) });
    } else {
      window.open(page, '_blank');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100%', background: '#0f172a' }}>
      {/* Extension Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px',
          background: '#1e293b',
          borderBottom: '1px solid #334155',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              width: 22,
              height: 22,
              background: '#6366f1',
              borderRadius: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#fff',
              fontWeight: 700,
              fontSize: 12,
            }}
          >
            A
          </div>
          <span style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>{BRANDING.name}</span>
        </div>

        {/* Quick Launch Full Page buttons */}
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className="btn btn-secondary"
            style={{ padding: '3px 8px', fontSize: 10 }}
            onClick={() => openFullPage('workflow.html')}
            title="Open Workflow Canvas Full Screen"
          >
            <Workflow size={11} /> Canvas
          </button>
          <button className="btn btn-secondary" style={{padding:'3px 8px',fontSize:10}} onClick={()=>openFullPage('workflow.html?runtime=1')} title="Run Google Flow with the installed extension runtime">Canvas Flow</button>
          <button
            className="btn btn-secondary"
            style={{ padding: '3px 8px', fontSize: 10 }}
            onClick={() => openFullPage('studio.html')}
            title="Open Motion Studio Full Screen"
          >
            <Film size={11} /> Studio
          </button>
        </div>
      </div>

      {/* Navigation Tabs Bar */}
      <div
        style={{
          display: 'flex',
          overflowX: 'auto',
          background: '#0b1120',
          borderBottom: '1px solid #1e293b',
          padding: '4px 6px',
          gap: 2,
          scrollbarWidth: 'none',
        }}
      >
        {[
          { id: 'gen', label: 'Gen', icon: Wand2 },
          { id: 'tasks', label: 'Tasks', icon: ListTodo },
          { id: 'prompts', label: 'Prompts', icon: FileText },
          { id: 'photos', label: 'Photos', icon: ImageIcon },
          { id: 'tools', label: 'Tools', icon: Wrench },
          { id: 'history', label: 'History', icon: Clock },
          { id: 'store', label: 'Store', icon: ShoppingBag },
          { id: 'settings', label: 'Settings', icon: Settings },
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setCurrentTab(tab.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '4px 8px',
                borderRadius: 6,
                background: isActive ? '#312e81' : 'transparent',
                color: isActive ? '#c7d2fe' : '#94a3b8',
                border: 'none',
                cursor: 'pointer',
                fontSize: 11,
                fontWeight: isActive ? 600 : 400,
                whiteSpace: 'nowrap',
              }}
            >
              <Icon size={12} />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Tab Content Area */}
      <div style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
        {currentTab === 'gen' && <GenTab />}
        {currentTab === 'tasks' && <TasksTab />}
        {currentTab === 'prompts' && <PromptsTab />}
        {currentTab === 'photos' && <PhotosTab />}
        {currentTab === 'tools' && <ToolsTab />}
        {currentTab === 'history' && <HistoryTab />}
        {currentTab === 'store' && <StoreTab />}
        {currentTab === 'settings' && <SettingsTab />}
      </div>
    </div>
  );
}
