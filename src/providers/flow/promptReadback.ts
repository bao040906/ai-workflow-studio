/** ProseMirror adds layout newlines between paragraphs. Compare every non-whitespace
 * character in order, retaining word boundaries; never accept a truncated prompt. */
export function normalizeFlowPrompt(text:string):string {
 return text.replace(/\s+/gu,' ').trim();
}
export function flowPromptMatches(actual:string,expected:string):boolean {
 return expected.trim().length>0&&normalizeFlowPrompt(actual)===normalizeFlowPrompt(expected);
}
