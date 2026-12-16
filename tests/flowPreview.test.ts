import {it,expect} from 'vitest';
import {mediaPreviewInfo} from '../src/workflows/flowPreview';
it('uses MIME for extensionless Flow video URLs',()=>{expect(mediaPreviewInfo({url:'https://flow.google.com/asb/asset',mimeType:'video/mp4'}).isVideo).toBe(true);});
it('retains request identity and supports legacy image results',()=>{const handle={tabId:1,projectId:'p'};expect(mediaPreviewInfo({url:'image',executionHandle:handle}).handle).toBe(handle);expect(mediaPreviewInfo('old-image').url).toBe('old-image');});
it('recognizes configured video outputs without a filename',()=>{expect(mediaPreviewInfo('https://flow.google.com/asb/video',{mediaType:'Video'}).isVideo).toBe(true);});
