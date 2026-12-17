import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ACPPermissionPresentation, ACPRequestPermissionRequest, ACPToolCallUpdate } from '@/providers/acp';

const PATH_KEYS = [
  'file_path', 'filePath', 'path', 'paths', 'target_path', 'targetPath',
  'source_path', 'sourcePath', 'destination_path', 'destinationPath',
] as const;
const COMMAND_KEYS = ['command', 'cmd'] as const;
const TARGET_KEYS = ['url', 'uri', 'query', 'pattern'] as const;
const SERVER_KEYS = ['server', 'serverName', 'server_name'] as const;
const NESTED_KEYS = ['arguments', 'parameters', 'params', 'input', 'request', 'function', 'edits', 'operations'] as const;
const OPAQUE_TOOL_NAME = /^(?:mcp(?: tool| call| request)?|other|tool(?: call| request)?|unknown|tools\/call|call_tool)$/i;
const EDIT_TOOL_NAME = /(?:^|[_\s./-])(write|edit|delete|move)(?:$|[_\s./-])/i;

/**
 * Requires enough CodeBuddy-reported detail to present a trustworthy approval. The native
 * process owns enforcement; this guard only rejects approvals whose operation is opaque.
 */
export function describeCodeBuddyPermission(
  request: ACPRequestPermissionRequest,
  cwd: string,
): ACPPermissionPresentation | null {
  const toolCall = request.toolCall as ACPToolCallUpdate & { _meta?: unknown };
  const toolCallId = typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId.trim() : '';
  const title = typeof toolCall.title === 'string' ? toolCall.title.trim() : '';
  const metaName = readMetaToolName(toolCall._meta);
  if (!toolCallId || (!title && !metaName) || toolCall.kind === 'switch_mode') return null;

  const rawInput = parseRawInput(toolCall.rawInput);
  const inputs = flattenInputs(rawInput);
  const toolName = pickToolName(metaName, title);
  if (!toolName) return null;

  const paths = collectStrings(inputs, PATH_KEYS);
  paths.push(...(toolCall.locations ?? []).map(location => location.path));
  for (const content of toolCall.content ?? []) {
    if (content.type === 'diff') paths.push(content.path);
  }
  const commands = collectStrings(inputs, COMMAND_KEYS);
  const targets = collectStrings(inputs, TARGET_KEYS);
  const servers = collectStrings(inputs, SERVER_KEYS);

  const resolvedPaths = new Set<string>();
  for (const value of paths) {
    const resolved = resolveReportedPath(value, cwd);
    if (!resolved) return null;
    resolvedPaths.add(resolved);
  }
  if (resolvedPaths.size === 0 && commands.length === 0 && targets.length === 0) return null;
  if (
    resolvedPaths.size === 0
    && (toolCall.kind === 'edit' || toolCall.kind === 'delete' || toolCall.kind === 'move'
      || EDIT_TOOL_NAME.test(toolName))
  ) return null;
  if (toolCall.kind === 'execute' && commands.length === 0) return null;

  let parameters: string;
  try {
    parameters = JSON.stringify(rawInput, null, 2);
    const content = toolCall.content?.length ? JSON.stringify(toolCall.content, null, 2) : '';
    const lines = [
      title || toolName,
      `Reported operation: ${toolName}`,
      `Tool call: ${toolCallId}`,
      ...servers.map(server => `Server: ${server}`),
      ...resolvedPaths,
      ...commands.map(command => `Command: ${command}`),
      ...targets.map(target => `Target: ${target}`),
      `Reported parameters:\n${parameters}`,
      ...(content ? [`Reported tool content:\n${content}`] : []),
    ];
    return {
      ...(resolvedPaths.size === 1 ? { blockedPath: [...resolvedPaths][0] } : {}),
      description: lines.join('\n'),
      toolName,
    };
  } catch {
    return null;
  }
}

function readMetaToolName(meta: unknown): string {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return '';
  const value = (meta as Record<string, unknown>)['codebuddy.ai/toolName'];
  return typeof value === 'string' ? value.trim() : '';
}

function pickToolName(metaName: string, title: string): string {
  const candidates = [metaName, title].filter(Boolean);
  return candidates.find(name => !OPAQUE_TOOL_NAME.test(name)) ?? candidates[0] ?? '';
}

function parseRawInput(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isRecord(value) ? value : {};
}

/** Nested tool arguments, bounded so a malformed payload cannot recurse forever. */
function flattenInputs(value: Record<string, unknown>, depth = 0): Record<string, unknown>[] {
  if (depth >= 4) return [value];
  const nested = NESTED_KEYS.flatMap(key => {
    const child = value[key];
    const entries = Array.isArray(child) ? child : [child];
    return entries.flatMap(entry => {
      const parsed = parseRawInput(entry);
      return Object.keys(parsed).length > 0 ? flattenInputs(parsed, depth + 1) : [];
    });
  });
  return [value, ...nested];
}

function collectStrings(
  inputs: readonly Record<string, unknown>[],
  keys: readonly string[],
): string[] {
  const values: string[] = [];
  for (const input of inputs) {
    for (const key of keys) {
      const value = input[key];
      for (const entry of Array.isArray(value) ? value : [value]) {
        if (typeof entry === 'string' && entry.trim()) values.push(entry.trim());
      }
    }
  }
  return [...new Set(values)];
}

function resolveReportedPath(value: string, cwd: string): string | null {
  let candidate = value.trim();
  if (!candidate) return null;
  const windows = /^[a-z]:[\\/]/i.test(candidate) || /^\\\\/i.test(candidate) || process.platform === 'win32';
  if (/^file:/i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate, { windows });
    } catch {
      return null;
    }
  }
  if (windows) {
    candidate = candidate.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/i, '');
    if (/^[a-z]:[^\\/]/i.test(candidate)) return null;
  }
  try {
    return path.resolve(cwd, candidate);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
