import React from 'react';
import { SettingsTab } from '../../sidepanel/tabs/SettingsTab';
import { Settings } from 'lucide-react';

export function SettingsPage() {
  return (
    <div style={{ maxWidth: 640, margin: '40px auto', padding: '0 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20 }}>
        <Settings size={24} color="#6366f1" />
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>AI Workflow Studio Configuration</h1>
      </div>
      <SettingsTab />
    </div>
  );
}

export default SettingsPage;
