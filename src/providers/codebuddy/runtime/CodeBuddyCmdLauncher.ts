import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

import { findCLIBinaryPath, isExistingFile } from '@/core/process/cliBinaryLocator';

/** An npm launcher has to run through Node; a native executable spawns directly. */
export async function resolveCodeBuddyLaunchCommand(
  command: string,
  args: readonly string[],
): Promise<{ args: string[]; command: string }> {
  if (process.platform !== 'win32' || !command.toLowerCase().endsWith('.cmd')) {
    return { args: [...args], command };
  }
  const directory = path.dirname(command);
  const nativeExecutable = path.join(directory, 'codebuddy.exe');
  if (isExistingFile(nativeExecutable)) {
    return { args: [...args], command: nativeExecutable };
  }
  const entry = await findCmdEntry(command);
  if (!entry) {
    throw new Error('Unsupported CodeBuddy .cmd launcher. Configure the native codebuddy.exe path.');
  }
  const localNode = path.join(directory, 'node.exe');
  const node = isExistingFile(localNode) ? localNode : findCLIBinaryPath('node');
  if (!node) {
    throw new Error('Node.js is required for this CodeBuddy npm installation.');
  }
  return { args: [entry, ...args], command: node };
}

/**
 * Reads the Node entry an npm `.cmd` shim launches. The entry often has no file extension
 * (`node_modules\...\bin\codebuddy`), so candidates are chosen by position and excluded
 * executables rather than by suffix.
 */
async function findCmdEntry(command: string): Promise<string | null> {
  let contents: string;
  try {
    contents = await readFile(command, 'utf8');
  } catch {
    return null;
  }
  const directory = path.dirname(command);
  const candidates = new Set<string>();
  for (const pattern of [/"([^"\r\n]+)"/g, /'([^'\r\n]+)'/g]) {
    for (const match of contents.matchAll(pattern)) {
      const value = match[1].trim();
      if (/(?:%~dp0|%dp0%|\$basedir)/i.test(value)) candidates.add(value);
    }
  }
  for (const match of contents.matchAll(/(?:^|[\s(])((?:%~dp0|%dp0%|\$basedir)[^\s"'()]+)/gim)) {
    candidates.add(match[1]);
  }
  for (const candidate of candidates) {
    if (/\.(?:exe|com|cmd|bat|ps1)$/i.test(candidate)) continue;
    const expanded = expandCmdDirectories(candidate.trim(), directory);
    const resolved = path.isAbsolute(expanded) ? expanded : path.resolve(directory, expanded);
    if (isExistingFile(resolved)) return resolved;
  }
  return null;
}

function expandCmdDirectories(value: string, directory: string): string {
  const directoryWithSeparator = directory.endsWith(path.sep) ? directory : `${directory}${path.sep}`;
  return value
    .replace(/%~dp0/gi, directoryWithSeparator)
    .replace(/%dp0%/gi, directory)
    .replace(/\$basedir/gi, directory);
}
