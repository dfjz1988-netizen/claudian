import type { ToolProviderPayload } from '@/core/types';
import {
  type ACPResolvedToolRawName,
  ACPToolStreamAdapter,
} from '@/providers/acp';

const TOOL_NAME_META_KEY = 'codebuddy.ai/toolName';

/** CodeBuddy reports the native tool name in `_meta`; later updates carry a human-readable title. */
export function withCodeBuddyToolTitle<T extends { _meta?: unknown; title?: unknown }>(update: T): T {
  const name = readCodeBuddyToolName(update);
  return name ? { ...update, title: name } : update;
}

export function readCodeBuddyToolName(update: { _meta?: unknown }): string | null {
  const meta = update._meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const name = (meta as Record<string, unknown>)[TOOL_NAME_META_KEY];
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

export function createCodeBuddyToolStreamAdapter(): ACPToolStreamAdapter {
  return new ACPToolStreamAdapter({
    buildToolProviderPayload: (rawName, rawInput, rawOutput) => buildCodeBuddyToolProviderPayload(rawName ?? 'tool', rawInput, rawOutput),
    normalizeToolInput: (_rawName, input) => input,
    normalizeToolName: rawName => rawName?.trim() || 'tool',
    normalizeToolResult: (_rawName, content, rawOutput) => {
      if (content) return { content, isError: false };
      const text = isRecord(rawOutput) && typeof rawOutput.text === 'string' ? rawOutput.text : '';
      return { content: text, isError: false };
    },
    normalizeToolResultDetails: () => undefined,
    resolveRawToolName: (current, update) => resolveCodeBuddyRawToolName(current, update),
  });
}

export function buildCodeBuddyToolProviderPayload(
  rawName: string,
  rawInput: unknown,
  rawOutput: unknown,
): ToolProviderPayload {
  return {
    ...(rawInput !== undefined ? { rawInput } : {}),
    rawName,
    ...(rawOutput !== undefined ? { rawOutput } : {}),
  };
}

function resolveCodeBuddyRawToolName(
  current: ACPResolvedToolRawName | undefined,
  update: { kind?: string | null; title?: string | null },
): ACPResolvedToolRawName {
  if (current?.provenance === 'title') return current;
  const title = update.title?.trim();
  if (title) return { provenance: 'title', rawName: title };
  if (current) return current;
  const kind = update.kind?.trim();
  return kind ? { provenance: 'kind', rawName: kind } : { provenance: 'fallback', rawName: 'tool' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
