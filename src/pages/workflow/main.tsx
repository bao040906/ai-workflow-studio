import React from 'react';
import ReactDOM from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import WorkflowPage from './WorkflowPage';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ReactFlowProvider>
      <WorkflowPage />
    </ReactFlowProvider>
  </React.StrictMode>
);
