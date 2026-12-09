/** Accept current adapter handles and legacy snapshots, never arbitrary selectors. */
export function isFlowExportToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 && /^(?:snap_|flow_)[\w-]+$/.test(value);
}
