# 1.6.163 — Canvas node and connection deletion

Select a connection and click its × button, or press Delete/Backspace. Select
nodes or connections and use the delete button in the left toolbar. Node settings
also include Delete node. Deleting a node removes all its incoming/outgoing
connections. Undo restores the complete edit in one step; Redo reapplies it.
Editing text fields keeps normal Delete/Backspace behavior. Deletion is blocked
while a workflow runs. Both the extension and Canvas Web share this implementation.

The editor now applies graph edits to its current reference immediately, handles
node/connection deletion as one graph edit, and avoids independent React Flow
remove callbacks overwriting each other's state. Selected connections have a
larger click target and a visible delete button.

Validation:

- Extension and web production builds, including TypeScript checking.
- 11 tests across canvasDeletion, canvasProjects and workflowEngine.
- Browser checks against both production bundles: connection ×, Delete key,
  Backspace, toolbar delete, inspector delete, one-step Undo/Redo, text editing,
  save/reload persistence, and no page errors.
- Updater checks for backups, checksum rejection, rollback and config preservation.
- An additional existing canvasModel test fails because it imports the unexported
  toWorkflowReference function. Its test and engine source are unchanged in this
  release; the other six tests in that file pass.

Release payload byte sizes/SHA-256 and the committed files are verified before
publishing the stable channel, followed by a download/install check from GitHub.
