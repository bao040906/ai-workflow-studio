import {it,expect} from 'vitest';
import {flowPromptMatches} from '../src/providers/flow/promptReadback';
it('accepts ProseMirror paragraph spacing while preserving all prompt words',()=>{expect(flowPromptMatches('Create one nail.\n\n\n\n**IMPORTANT:**\n\nKeep design.','Create one nail.\n\n**IMPORTANT:**\nKeep design.')).toBe(true);});
it('rejects truncation, changed order, missing words, joined words and empty prompts',()=>{for(const actual of ['Create one','one Create nail.','Create nail.','Create onenail.',''])expect(flowPromptMatches(actual,'Create one nail.')).toBe(false);expect(flowPromptMatches('','')).toBe(false);});
import fixture from './fixtures-flow-prompt.json';
it('matches the full original nail prompt against the observed live Flow DOM',()=>{expect(fixture.actual).not.toBe(fixture.expected);expect(flowPromptMatches(fixture.actual,fixture.expected)).toBe(true);expect(flowPromptMatches(fixture.actual.slice(0,-20),fixture.expected)).toBe(false);});
