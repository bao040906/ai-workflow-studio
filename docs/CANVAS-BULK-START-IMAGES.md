# Canvas start-image automation API

Canvas Web exposes `window.aiwsCanvas` after the active project has loaded. The API works on the currently open Canvas project and only targets root `Image/Video` reference nodes (reference-media nodes with no incoming connection).

```js
window.aiwsCanvas.getStartImageNodes();
```

The result is sorted top-to-bottom, then left-to-right, and includes each node's ID, label, slug, position, and current image name.

```js
await window.aiwsCanvas.replaceStartImages(fileList);
await window.aiwsCanvas.run();
```

Pass either one PNG/JPEG/WebP file to reuse it for every start node, or exactly one file per start node. Multiple files map in the returned node order. The method validates the image bytes and dimensions, stores the image blobs in this browser's IndexedDB, updates only the start-node image references, clears stale results in affected branches, and saves the project. It preserves prompts, node connections, and provider settings. `run()` then runs the active project.

For manual use, the Canvas toolbar has **Replace start images (N)**. Choose one image to reuse or N images to assign one per start node. After replacement, use the normal Run button. The API and toolbar operate on Canvas data; they do not call undocumented Flow or Muse provider APIs.

Per-image limit: 10 MiB. Batch limit: 250 MiB. Supported formats: PNG, JPEG, and WebP.
