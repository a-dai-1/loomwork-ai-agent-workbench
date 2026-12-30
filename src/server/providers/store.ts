import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LIMITS } from '../../shared/constants';
import type { ModelProviderView, ModelTestResult, ProvidersState } from '../../shared/types';
import { AppError } from '../errors';
import { readJsonFile, writeJsonAtomic } from '../storage/json-store';
import { Mutex } from '../storage/lock';
import { safeJoin } from '../storage/paths';
import {
  errorMessage,
  isHttpUrl,
  nowIso,
  redactSecrets,
  stripTrailingSlash,
  truncateText,
} from '../utils';

export interface ProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  defaultModel: string;
  createdAt: string;
  updatedAt: string;
}

interface ProvidersFile {
  version: 1;
  providers: ProviderRecord[];
  activeProviderId: string | null;
  activeModel: string | null;
}

const baseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.baseUrlChars)
  .refine(isHttpUrl, 'Base URL must be a valid http(s) URL without embedded credentials');

const modelsSchema = z
  .array(z.string().trim().min(1).max(LIMITS.modelNameChars))
  .min(1)
  .max(LIMITS.providerModels * 2);

const providerFieldsSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.providerNameChars),
  baseUrl: baseUrlSchema,
  apiKey: z.string().max(LIMITS.apiKeyChars).optional(),
  models: modelsSchema,
  defaultModel: z.string().trim().min(1).max(LIMITS.modelNameChars).optional(),
});

export const providerCreateSchema = providerFieldsSchema;
export const providerUpdateSchema = providerFieldsSchema.extend({
  clearApiKey: z.boolean().optional(),
});
export const providerDraftSchema = providerFieldsSchema.extend({
  id: z.string().uuid().optional(),
  clearApiKey: z.boolean().optional(),
});
export const providerSelectionSchema = z.object({
  providerId: z.string().uuid(),
  model: z.string().trim().min(1).max(LIMITS.modelNameChars),
});

export type ProviderCreateInput = z.infer<typeof providerCreateSchema>;
export type ProviderUpdateInput = z.infer<typeof providerUpdateSchema>;
export type ProviderDraftInput = z.infer<typeof providerDraftSchema>;

export function resolveChatEndpoint(baseUrl: string): string {
  const trimmed = stripTrailingSlash(baseUrl.trim());
  return /\/chat\/completions$/i.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

function normalizeModels(models: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of models) {
    const model = raw.trim();
    if (!model || seen.has(model)) continue;
    seen.add(model);
    result.push(model);
  }
  if (result.length === 0) {
    throw new AppError('VALIDATION_ERROR', 400, 'At least one model is required.');
  }
  if (result.length > LIMITS.providerModels) {
    throw new AppError(
      'VALIDATION_ERROR',
      400,
      `A provider can list at most ${LIMITS.providerModels} models.`,
    );
  }
  return result;
}

function resolveDefaultModel(models: string[], requested: string | undefined): string {
  const candidate = requested?.trim() || models[0];
  if (!models.includes(candidate)) {
    throw new AppError('VALIDATION_ERROR', 400, 'Default model must be in the model list.');
  }
  return candidate;
}

function toView(provider: ProviderRecord): ModelProviderView {
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    models: [...provider.models],
    defaultModel: provider.defaultModel,
    hasApiKey: provider.apiKey.length > 0,
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt,
  };
}

function normalizeState(file: ProvidersFile): ProvidersFile {
  const providers = Array.isArray(file.providers) ? file.providers : [];
  let activeProviderId = file.activeProviderId ?? null;
  let activeProvider = providers.find((provider) => provider.id === activeProviderId) ?? null;
  if (!activeProvider) {
    activeProvider = providers[0] ?? null;
    activeProviderId = activeProvider?.id ?? null;
  }
  let activeModel = file.activeModel ?? null;
  if (!activeProvider) {
    activeModel = null;
  } else if (!activeModel || !activeProvider.models.includes(activeModel)) {
    activeModel = activeProvider.defaultModel || activeProvider.models[0] || null;
  }
  return { version: 1, providers, activeProviderId, activeModel };
}

function stateView(file: ProvidersFile): ProvidersState {
  return {
    providers: file.providers.map(toView),
    activeProviderId: file.activeProviderId,
    activeModel: file.activeModel,
  };
}

export class ProviderStore {
  private readonly filePath: string;
  private readonly mutex = new Mutex();

  constructor(userRoot: string) {
    this.filePath = safeJoin(userRoot, 'providers.json');
  }

  private async read(): Promise<ProvidersFile> {
    const file = await readJsonFile<ProvidersFile>(this.filePath, () => ({
      version: 1,
      providers: [],
      activeProviderId: null,
      activeModel: null,
    }));
    return normalizeState(file);
  }

  async getState(): Promise<ProvidersState> {
    return stateView(await this.read());
  }

  async getActive(): Promise<{ provider: ProviderRecord; model: string } | null> {
    const file = await this.read();
    const provider = file.providers.find((item) => item.id === file.activeProviderId);
    if (!provider) return null;
    const model =
      file.activeModel && provider.models.includes(file.activeModel)
        ? file.activeModel
        : provider.defaultModel;
    if (!model) return null;
    return { provider: { ...provider }, model };
  }

  async getRecord(id: string): Promise<ProviderRecord | null> {
    const file = await this.read();
    return file.providers.find((provider) => provider.id === id) ?? null;
  }

  private assertUniqueName(providers: ProviderRecord[], name: string, excludeId?: string): void {
    const normalized = name.trim().toLocaleLowerCase();
    if (
      providers.some(
        (provider) =>
          provider.id !== excludeId && provider.name.trim().toLocaleLowerCase() === normalized,
      )
    ) {
      throw new AppError('PROVIDER_NAME_TAKEN', 409, 'A provider with this name already exists.');
    }
  }

  async create(input: ProviderCreateInput): Promise<ProvidersState> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const name = input.name.trim();
      this.assertUniqueName(file.providers, name);
      const models = normalizeModels(input.models);
      const defaultModel = resolveDefaultModel(models, input.defaultModel);
      const now = nowIso();
      const record: ProviderRecord = {
        id: randomUUID(),
        name,
        baseUrl: stripTrailingSlash(input.baseUrl.trim()),
        apiKey: (input.apiKey ?? '').trim(),
        models,
        defaultModel,
        createdAt: now,
        updatedAt: now,
      };
      file.providers.push(record);
      if (!file.activeProviderId) {
        file.activeProviderId = record.id;
        file.activeModel = record.defaultModel;
      }
      const normalized = normalizeState(file);
      await writeJsonAtomic(this.filePath, normalized);
      return stateView(normalized);
    });
  }

  async update(id: string, input: ProviderUpdateInput): Promise<ProvidersState> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const index = file.providers.findIndex((provider) => provider.id === id);
      if (index < 0) throw new AppError('PROVIDER_NOT_FOUND', 404, 'Model provider not found.');
      const existing = file.providers[index];
      const name = input.name.trim();
      this.assertUniqueName(file.providers, name, id);
      const models = normalizeModels(input.models);
      const defaultModel = resolveDefaultModel(models, input.defaultModel);
      const apiKey =
        input.clearApiKey === true
          ? ''
          : typeof input.apiKey === 'string' && input.apiKey.length > 0
            ? input.apiKey.trim()
            : existing.apiKey;
      const updated: ProviderRecord = {
        ...existing,
        name,
        baseUrl: stripTrailingSlash(input.baseUrl.trim()),
        apiKey,
        models,
        defaultModel,
        updatedAt: nowIso(),
      };
      file.providers[index] = updated;
      const normalized = normalizeState(file);
      await writeJsonAtomic(this.filePath, normalized);
      return stateView(normalized);
    });
  }

  async remove(id: string): Promise<ProvidersState> {
    return this.mutex.run(async () => {
      const file = await this.read();
      if (!file.providers.some((provider) => provider.id === id)) {
        throw new AppError('PROVIDER_NOT_FOUND', 404, 'Model provider not found.');
      }
      file.providers = file.providers.filter((provider) => provider.id !== id);
      if (file.activeProviderId === id) {
        file.activeProviderId = null;
        file.activeModel = null;
      }
      const normalized = normalizeState(file);
      await writeJsonAtomic(this.filePath, normalized);
      return stateView(normalized);
    });
  }

  async select(providerId: string, model: string): Promise<ProvidersState> {
    return this.mutex.run(async () => {
      const file = await this.read();
      const provider = file.providers.find((item) => item.id === providerId);
      if (!provider) throw new AppError('PROVIDER_NOT_FOUND', 404, 'Model provider not found.');
      if (!provider.models.includes(model)) {
        throw new AppError('MODEL_NOT_FOUND', 404, 'Model not found for this provider.');
      }
      file.activeProviderId = provider.id;
      file.activeModel = model;
      await writeJsonAtomic(this.filePath, file);
      return stateView(file);
    });
  }

  async testDraft(input: ProviderDraftInput): Promise<ModelTestResult> {
    const existing = input.id ? await this.getRecord(input.id) : null;
    if (input.id && !existing) {
      throw new AppError('PROVIDER_NOT_FOUND', 404, 'Model provider not found.');
    }
    const models = normalizeModels(input.models);
    const defaultModel = resolveDefaultModel(models, input.defaultModel);
    const apiKey =
      input.clearApiKey === true
        ? ''
        : typeof input.apiKey === 'string' && input.apiKey.length > 0
          ? input.apiKey.trim()
          : (existing?.apiKey ?? '');
    return testProviderConnection({
      baseUrl: stripTrailingSlash(input.baseUrl.trim()),
      apiKey,
      model: defaultModel,
    });
  }
}

export async function testProviderConnection(input: {
  baseUrl: string;
  apiKey: string;
  model: string;
}): Promise<ModelTestResult> {
  const startedAt = Date.now();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (input.apiKey) headers.Authorization = `Bearer ${input.apiKey}`;

  try {
    const response = await fetch(resolveChatEndpoint(input.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
        stream: false,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      const redacted = truncateText(
        redactSecrets(raw.replace(/\s+/g, ' ').trim(), [input.apiKey]),
        300,
      );
      return {
        ok: false,
        detail: `HTTP ${response.status}${redacted ? `: ${redacted}` : ''}`,
      };
    }
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      ok: false,
      detail: truncateText(redactSecrets(errorMessage(error), [input.apiKey]), 300),
    };
  }
}
