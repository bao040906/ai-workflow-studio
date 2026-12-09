import React, { useState } from 'react';
import { chooseVideoFolder } from './videoSaving';

export function VideoSaveControl({ config, update }: { config: Record<string, any>; update: (patch: Record<string, any>) => void }) {
  const [error, setError] = useState('');
  return <div className="nodrag">
    <label><input type="checkbox" checked={config.autoDownload === true} onChange={event => update({ autoDownload: event.target.checked })} />Lưu video</label>
    {config.autoDownload === true && <>
      <label>Thư mục lưu video<input readOnly value={config.videoFolder || ''} placeholder="Chưa chọn thư mục" /></label>
      <button type="button" onClick={async () => {
        try { setError(''); update(await chooseVideoFolder()); }
        catch (e: any) { if (e.name !== 'AbortError') setError(e.message); }
      }}>Chọn thư mục</button>
      <small>Chrome chỉ hiển thị tên folder đã cấp quyền, không cung cấp đường dẫn tuyệt đối. Chọn lại folder nếu quyền ghi hết hạn.</small>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
