import {
  DEFAULT_REASONING_VALUE,
  formatReasoningValueLabel,
} from '../../core/providers/reasoning';
import type { ACPSessionConfigOption, ACPSessionConfigSelectOption, ACPSessionModelState } from '../acp';

export interface CodeBuddyReasoningEffort {
  label: string;
  value: string;
}

export interface CodeBuddyModel {
  displayName: string;
  rawId: string;
  reasoningEfforts: CodeBuddyReasoningEffort[];
}

export const CODEBUDDY_MODEL_PREFIX = 'codebuddy/';
export const CODEBUDDY_MODEL_CONFIG_ID = 'model';
export const CODEBUDDY_REASONING_CONFIG_ID = 'thought_level';
export const CODEBUDDY_MODE_CONFIG_ID = 'mode';

export function encodeCodeBuddyModelId(rawModelId: string): string {
  const normalized = rawModelId.trim();
  if (!normalized || normalized === CODEBUDDY_MODEL_PREFIX) return '';
  return normalized.startsWith(CODEBUDDY_MODEL_PREFIX)
    ? normalized
    : `${CODEBUDDY_MODEL_PREFIX}${normalized}`;
}

export function decodeCodeBuddyModelId(model: string): string | null {
  const normalized = model.trim();
  if (!normalized.startsWith(CODEBUDDY_MODEL_PREFIX)) return null;
  return normalized.slice(CODEBUDDY_MODEL_PREFIX.length).trim() || null;
}

export function isCodeBuddyModelSelectionId(model: string): boolean {
  return decodeCodeBuddyModelId(model) !== null;
}

export function findCodeBuddyModel(
  models: readonly CodeBuddyModel[],
  modelId: string,
): CodeBuddyModel | null {
  const rawId = decodeCodeBuddyModelId(modelId) ?? modelId.trim();
  return rawId ? models.find(model => model.rawId === rawId) ?? null : null;
}

export function resolveCodeBuddyDefaultReasoning(
  model: CodeBuddyModel | null | undefined,
  preferred?: string,
): string {
  const values = model?.reasoningEfforts.map(effort => effort.value) ?? [];
  const normalized = preferred?.trim();
  if (normalized && values.includes(normalized)) return normalized;
  return values.includes(DEFAULT_REASONING_VALUE) ? DEFAULT_REASONING_VALUE : values[values.length - 1] ?? '';
}

/**
 * The session's `model` select option is CodeBuddy's authoritative list of model ids and names.
 * Each model's effort levels arrive in the legacy `models.availableModels` metadata; the
 * `thought_level` option only describes the current model. A model without that metadata keeps
 * the current model's levels as a fallback and otherwise has a fixed effort.
 */
export function readCodeBuddySessionModels(
  configOptions: readonly ACPSessionConfigOption[] | null | undefined,
  sessionModels?: ACPSessionModelState | null,
): { currentModelId: string | null; models: CodeBuddyModel[] } {
  const modelOption = findSelectOption(configOptions, CODEBUDDY_MODEL_CONFIG_ID)
    ?? findSelectOptionByCategory(configOptions, 'model');
  if (!modelOption) return { currentModelId: null, models: [] };
  const currentModelId = modelOption.currentValue || null;
  const currentLevels = readCodeBuddyThinkingLevels(configOptions);
  const metadataById = readSessionModelMetadata(sessionModels);
  const models = flattenSelectOptions(modelOption.options).map(option => {
    const metadata = metadataById.get(option.value);
    if (metadata) {
      return {
        ...metadata,
        displayName: option.name || metadata.displayName,
      };
    }
    return {
      displayName: option.name || option.value,
      rawId: option.value,
      reasoningEfforts: option.value === currentModelId ? currentLevels : [],
    };
  });
  return { currentModelId, models: normalizeCodeBuddyModels(models) };
}

/** Thinking levels the session offers for its current model; the `enabled` sentinel means the model default. */
export function readCodeBuddyThinkingLevels(
  configOptions: readonly ACPSessionConfigOption[] | null | undefined,
): CodeBuddyReasoningEffort[] {
  const option = findSelectOption(configOptions, CODEBUDDY_REASONING_CONFIG_ID)
    ?? findSelectOptionByCategory(configOptions, 'thought_level')
    ?? findSelectOptionByCategory(configOptions, 'reasoning_effort');
  return flattenSelectOptions(option?.options)
    .filter(entry => entry.value.toLowerCase() !== 'enabled')
    .map(option => ({ label: option.name || formatReasoningValueLabel(option.value), value: option.value }));
}

export function readCodeBuddyConfigValue(
  configOptions: readonly ACPSessionConfigOption[] | null | undefined,
  configId: string,
): string | null {
  return findSelectOption(configOptions, configId)?.currentValue ?? null;
}

export function normalizeCodeBuddyModels(value: unknown): CodeBuddyModel[] {
  if (!Array.isArray(value)) return [];
  const byId = new Map<string, CodeBuddyModel>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const rawId = readTrimmedString(entry.rawId) || readTrimmedString(entry.id) || readTrimmedString(entry.modelId);
    if (!rawId || byId.has(rawId)) continue;
    byId.set(rawId, {
      displayName: readTrimmedString(entry.displayName) || readTrimmedString(entry.name) || rawId,
      rawId,
      reasoningEfforts: normalizeEfforts(entry.reasoningEfforts ?? entry.reasoning ?? entry.effortOptions),
    });
  }
  return [...byId.values()];
}

function readSessionModelMetadata(
  sessionModels: ACPSessionModelState | null | undefined,
): Map<string, CodeBuddyModel> {
  const byId = new Map<string, CodeBuddyModel>();
  for (const model of sessionModels?.availableModels ?? []) {
    const rawId = model.modelId ?? model.id;
    if (typeof rawId !== 'string' || !rawId.trim()) continue;
    const meta = isRecord(model._meta) ? model._meta : {};
    byId.set(rawId, {
      displayName: readTrimmedString(model.name) || rawId,
      rawId,
      reasoningEfforts: normalizeEfforts(meta.effortOptions),
    });
  }
  return byId;
}

function normalizeEfforts(value: unknown): CodeBuddyReasoningEffort[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const efforts: CodeBuddyReasoningEffort[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const effort = readTrimmedString(entry.value) || readTrimmedString(entry.id);
    if (!effort || seen.has(effort) || effort.toLowerCase() === 'enabled') continue;
    seen.add(effort);
    efforts.push({
      label: readTrimmedString(entry.label) || readTrimmedString(entry.name) || formatReasoningValueLabel(effort),
      value: effort,
    });
  }
  return efforts;
}

function findSelectOption(
  configOptions: readonly ACPSessionConfigOption[] | null | undefined,
  configId: string,
): Extract<ACPSessionConfigOption, { type: 'select' }> | null {
  const option = configOptions?.find(entry => entry.id === configId);
  return option?.type === 'select' ? option : null;
}

function findSelectOptionByCategory(
  configOptions: readonly ACPSessionConfigOption[] | null | undefined,
  category: string,
): Extract<ACPSessionConfigOption, { type: 'select' }> | null {
  const normalized = category.toLowerCase();
  const option = configOptions?.find(entry => (
    entry.type === 'select' && entry.category?.trim().toLowerCase() === normalized
  ));
  return option?.type === 'select' ? option : null;
}

function flattenSelectOptions(
  options: Extract<ACPSessionConfigOption, { type: 'select' }>['options'] | undefined,
): ACPSessionConfigSelectOption[] {
  return (options ?? []).flatMap(option => ('options' in option ? option.options : [option]));
}

function readTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
