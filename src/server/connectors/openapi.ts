import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import type {
  ConnectorApiOperation,
  ConnectorHttpMethod,
  ConnectorParameter,
  ConnectorParameterLocation,
  ConnectorSpecPreview,
} from '../../shared/connectors';
import { LIMITS, SAFE_HEADER_NAME_PATTERN } from '../../shared/constants';
import { AppError } from '../errors';
import { nowIso, truncateText } from '../utils';

type JsonRecord = Record<string, unknown>;

export interface ImportedConnectorOperation {
  operationKey: string;
  name: string;
  title: string;
  description: string;
  method: ConnectorHttpMethod;
  path: string;
  readOnly: boolean;
  inputSchema: JsonRecord;
  parameters: ConnectorParameter[];
  tags: string[];
  requestContentType: string | null;
  verifyKey: string | null;
  verifyFields: string[];
  rollbackExpected: boolean;
}

export interface ImportedConnectorDocument {
  title: string;
  version: string;
  format: string;
  hash: string;
  baseUrlSuggestion: string | null;
  warnings: string[];
  operations: ImportedConnectorOperation[];
}

class SpecProblem extends Error {}

const METHODS: ConnectorHttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'];

const PRIMITIVE_TYPES = new Set(['string', 'number', 'integer', 'boolean']);
const BLOCKED_HEADER_NAMES = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
]);
const SCHEMA_DESCRIPTION_LIMIT = 500;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function specInvalid(message: string): never {
  throw new AppError('CONNECTOR_SPEC_INVALID', 400, message);
}

function resolvePointer(root: unknown, pointer: string): unknown {
  if (!pointer.startsWith('#/')) {
    throw new SpecProblem(`External $ref is not supported: ${pointer}`);
  }
  const parts = pointer
    .slice(2)
    .split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  let current: unknown = root;
  for (const part of parts) {
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        throw new SpecProblem(`Unresolved $ref: ${pointer}`);
      }
      current = current[index];
    } else if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, part)) {
      current = current[part];
    } else {
      throw new SpecProblem(`Unresolved $ref: ${pointer}`);
    }
  }
  return current;
}

/** Resolve one local JSON reference (including siblings such as description). */
function deref(root: unknown, value: unknown, stack: string[] = []): unknown {
  if (!isRecord(value)) return value;
  const ref = typeof value.$ref === 'string' ? value.$ref : null;
  if (!ref) return value;
  if (stack.includes(ref)) throw new SpecProblem(`Circular $ref: ${ref}`);
  const target = deref(root, resolvePointer(root, ref), [...stack, ref]);
  const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== '$ref'));
  if (isRecord(target) && Object.keys(siblings).length > 0) return { ...target, ...siblings };
  return target;
}

function schemaAllowsNull(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(schemaAllowsNull);
  if (isRecord(value)) {
    if (value.type === 'null' || (Array.isArray(value.type) && value.type.includes('null'))) {
      return true;
    }
    if (Array.isArray(value.anyOf)) return value.anyOf.some(schemaAllowsNull);
    if (Array.isArray(value.oneOf)) return value.oneOf.some(schemaAllowsNull);
  }
  return false;
}

function typeList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

function cloneJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneJsonValue);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, cloneJsonValue(item)]),
    );
  }
  return value;
}

/**
 * Convert an OpenAPI schema to the subset of JSON Schema needed for tool
 * arguments. Local references are inlined so the model receives a standalone
 * schema; circular references are cut off conservatively.
 */
function cloneSchema(root: unknown, raw: unknown, stack: string[] = [], depth = 0): JsonRecord {
  if (depth > 12) return {};
  if (!isRecord(raw)) return {};
  if (typeof raw.$ref === 'string') {
    if (stack.includes(raw.$ref)) return {};
    const target = deref(root, raw, stack);
    return target === raw ? {} : cloneSchema(root, target, [...stack, raw.$ref], depth + 1);
  }

  const result: JsonRecord = {};
  const copyKeys = [
    'type',
    'format',
    'enum',
    'const',
    'default',
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'multipleOf',
    'minLength',
    'maxLength',
    'pattern',
    'minItems',
    'maxItems',
    'uniqueItems',
    'minProperties',
    'maxProperties',
    'required',
    'title',
  ];
  for (const key of copyKeys) {
    if (raw[key] !== undefined) {
      result[key] =
        key === 'title' && typeof raw[key] === 'string'
          ? truncateText(raw[key], SCHEMA_DESCRIPTION_LIMIT)
          : cloneJsonValue(raw[key]);
    }
  }
  if (typeof raw.description === 'string') {
    result.description = truncateText(raw.description, SCHEMA_DESCRIPTION_LIMIT);
  }
  if (typeof raw.pattern === 'string') result.pattern = raw.pattern;

  if (isRecord(raw.properties)) {
    const properties: JsonRecord = {};
    for (const [name, schema] of Object.entries(raw.properties)) {
      properties[name] = cloneSchema(root, schema, stack, depth + 1);
    }
    result.properties = properties;
  }
  if (raw.items !== undefined) result.items = cloneSchema(root, raw.items, stack, depth + 1);
  if (raw.prefixItems !== undefined && Array.isArray(raw.prefixItems)) {
    result.prefixItems = raw.prefixItems.map((item) => cloneSchema(root, item, stack, depth + 1));
  }
  if (raw.additionalProperties !== undefined) {
    result.additionalProperties =
      typeof raw.additionalProperties === 'boolean'
        ? raw.additionalProperties
        : cloneSchema(root, raw.additionalProperties, stack, depth + 1);
  }
  for (const combinator of ['allOf', 'anyOf', 'oneOf'] as const) {
    const members = raw[combinator];
    if (Array.isArray(members)) {
      result[combinator] = members.map((member) => cloneSchema(root, member, stack, depth + 1));
    }
  }

  if (raw.nullable === true && !schemaAllowsNull(result)) {
    const types = typeList(result.type);
    if (types.length > 0) {
      result.type = [...types, 'null'];
    } else {
      const base = { ...result };
      result.anyOf = [base, { type: 'null' }];
    }
  }
  return result;
}

function resolveObjectBody(
  root: unknown,
  raw: unknown,
  stack: string[] = [],
): { properties: Record<string, JsonRecord>; required: string[] } {
  if (!isRecord(raw)) throw new SpecProblem('Request body must have an object schema.');
  if (typeof raw.$ref === 'string') {
    if (stack.includes(raw.$ref)) throw new SpecProblem('Circular request body schema.');
    return resolveObjectBody(root, resolvePointer(root, raw.$ref), [...stack, raw.$ref]);
  }
  if (Array.isArray(raw.oneOf) || Array.isArray(raw.anyOf)) {
    throw new SpecProblem('Composed oneOf/anyOf request bodies are not supported by this version.');
  }
  if (typeof raw.type === 'string' && raw.type !== 'object') {
    throw new SpecProblem('Only JSON object request bodies are supported by this version.');
  }
  if (Array.isArray(raw.type) && !raw.type.includes('object')) {
    throw new SpecProblem('Only JSON object request bodies are supported by this version.');
  }

  let properties: Record<string, JsonRecord> = {};
  const required = new Set<string>();
  for (const member of Array.isArray(raw.allOf) ? raw.allOf : []) {
    const part = resolveObjectBody(root, member, stack);
    properties = { ...properties, ...part.properties };
    for (const name of part.required) required.add(name);
  }
  if (isRecord(raw.properties)) {
    for (const [name, schema] of Object.entries(raw.properties)) {
      properties[name] = cloneSchema(root, schema, stack);
    }
  }
  if (Array.isArray(raw.required)) {
    for (const name of raw.required) if (typeof name === 'string') required.add(name);
  }
  if (Object.keys(properties).length === 0) {
    throw new SpecProblem('Request body object has no named properties.');
  }
  return { properties, required: [...required] };
}

function schemaType(schema: JsonRecord): string | null {
  const types = typeList(schema.type);
  if (types.length === 0) return null;
  return types.find((type) => type !== 'null') ?? null;
}

function queryOrPathSchema(root: unknown, value: unknown, location: string): JsonRecord {
  const schema = cloneSchema(root, value);
  const type = schemaType(schema);
  if (!type || !PRIMITIVE_TYPES.has(type)) {
    throw new SpecProblem(`Only primitive ${location} parameters are supported by this version.`);
  }
  return schema;
}

function swagger2ParameterSchema(param: JsonRecord): JsonRecord {
  const schema: JsonRecord = {};
  for (const key of [
    'type',
    'format',
    'enum',
    'default',
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'multipleOf',
    'minLength',
    'maxLength',
    'pattern',
    'minItems',
    'maxItems',
    'uniqueItems',
  ]) {
    if (param[key] !== undefined) schema[key] = cloneJsonValue(param[key]);
  }
  if (param.items !== undefined) schema.items = cloneJsonValue(param.items);
  if (param.exclusiveMinimum === true && typeof param.minimum === 'number') {
    schema.exclusiveMinimum = param.minimum;
    delete schema.minimum;
  } else if (param.exclusiveMinimum === false) {
    delete schema.exclusiveMinimum;
  }
  if (param.exclusiveMaximum === true && typeof param.maximum === 'number') {
    schema.exclusiveMaximum = param.maximum;
    delete schema.maximum;
  } else if (param.exclusiveMaximum === false) {
    delete schema.exclusiveMaximum;
  }
  if (typeof param.description === 'string') {
    schema.description = truncateText(param.description, SCHEMA_DESCRIPTION_LIMIT);
  }
  return schema;
}

interface ParameterResult {
  parameters: ConnectorParameter[];
  properties: Record<string, JsonRecord>;
  required: string[];
}

function addParameter(
  result: ParameterResult,
  input: {
    name: string;
    location: ConnectorParameterLocation;
    required: boolean;
    schema: JsonRecord;
  },
): void {
  if (Object.prototype.hasOwnProperty.call(result.properties, input.name)) {
    throw new SpecProblem(
      `Parameter name collision: ${input.name}. Rename one parameter manually.`,
    );
  }
  result.parameters.push({
    name: input.name,
    location: input.location,
    property: input.name,
    required: input.required,
  });
  result.properties[input.name] = input.schema;
  if (input.required) result.required.push(input.name);
}

function collectParameters(
  root: unknown,
  pathItem: JsonRecord,
  operation: JsonRecord,
  version: 'openapi' | 'swagger',
  requestContentType: string | null,
  initial: ParameterResult,
): { result: ParameterResult; hasRequestBody: boolean } {
  const merged = new Map<string, JsonRecord>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const param = deref(root, raw);
      if (!isRecord(param) || typeof param.name !== 'string' || typeof param.in !== 'string') {
        throw new SpecProblem('Parameter is missing a name or location.');
      }
      merged.set(`${param.in}:${param.name}`, param);
    }
  }
  const result: ParameterResult = {
    parameters: [...initial.parameters],
    properties: { ...initial.properties },
    required: [...initial.required],
  };
  let hasRequestBody = false;
  for (const param of merged.values()) {
    const location = param.in;
    const paramName = param.name;
    if (typeof paramName !== 'string') throw new SpecProblem('Parameter is missing a name.');
    if (location === 'body') {
      if (version !== 'swagger') throw new SpecProblem('Unexpected Swagger body parameter.');
      if (hasRequestBody) throw new SpecProblem('Only one body parameter is supported.');
      const body = resolveObjectBody(root, param.schema);
      for (const [name, schema] of Object.entries(body.properties)) {
        addParameter(result, {
          name,
          location: 'body',
          required: body.required.includes(name),
          schema,
        });
      }
      hasRequestBody = true;
      continue;
    }
    if (location === 'formData') {
      throw new SpecProblem('formData parameters are not supported by this version.');
    }
    if (location === 'cookie') {
      throw new SpecProblem('Cookie parameters are not supported by this version.');
    }
    if (location !== 'path' && location !== 'query' && location !== 'header') {
      throw new SpecProblem(`Unsupported parameter location: ${location}`);
    }
    if (location === 'header' && BLOCKED_HEADER_NAMES.has(paramName.toLowerCase())) {
      throw new SpecProblem(`Header parameter is reserved: ${paramName}`);
    }
    if (location === 'header' && !SAFE_HEADER_NAME_PATTERN.test(paramName)) {
      throw new SpecProblem(`Header parameter has an invalid name: ${paramName}`);
    }
    let schema: JsonRecord;
    if (version === 'swagger') {
      if (param.type === 'file' || param.type === 'array' || param.type === 'object') {
        throw new SpecProblem(`Unsupported ${location} parameter type in Swagger 2.0.`);
      }
      schema = swagger2ParameterSchema(param);
    } else {
      let rawSchema = param.schema;
      if (rawSchema === undefined && isRecord(param.content)) {
        const content = param.content;
        const entry =
          content['application/json'] ?? Object.values(content).find((item) => isRecord(item));
        if (isRecord(entry)) rawSchema = entry.schema;
      }
      if (rawSchema === undefined) {
        throw new SpecProblem(`Parameter ${paramName} has no schema.`);
      }
      schema = queryOrPathSchema(root, rawSchema, location);
    }
    if (typeof param.description === 'string' && !schema.description) {
      schema.description = truncateText(param.description, SCHEMA_DESCRIPTION_LIMIT);
    }
    addParameter(result, {
      name: paramName,
      location,
      required: location === 'path' ? true : param.required === true,
      schema,
    });
  }
  if (requestContentType) hasRequestBody = true;
  return { result, hasRequestBody };
}

function requestBodySchema(
  root: unknown,
  operation: JsonRecord,
): {
  contentType: string | null;
  schema: JsonRecord | null;
} {
  const rawBody = operation.requestBody;
  if (rawBody === undefined) return { contentType: null, schema: null };
  const body = deref(root, rawBody);
  if (!isRecord(body) || !isRecord(body.content)) {
    throw new SpecProblem('Request body is missing JSON content.');
  }
  const content = body.content;
  const keys = Object.keys(content);
  const contentType =
    keys.find((key) => key.split(';')[0].trim().toLowerCase() === 'application/json') ??
    keys.find((key) => /^application\/[^;]+\+json$/i.test(key.split(';')[0].trim()));
  if (!contentType) {
    throw new SpecProblem(
      `Request body media type is not supported by this version: ${keys.join(', ') || 'none'}.`,
    );
  }
  const entry = content[contentType];
  if (!isRecord(entry) || entry.schema === undefined) {
    throw new SpecProblem('Request body JSON content has no schema.');
  }
  return { contentType: contentType.split(';')[0].trim(), schema: entry.schema as JsonRecord };
}

function baseUrlSuggestion(root: JsonRecord, version: 'openapi' | 'swagger'): string | null {
  if (version === 'openapi') {
    const servers = root.servers;
    if (!Array.isArray(servers)) return null;
    const first = servers[0];
    if (isRecord(first) && typeof first.url === 'string') {
      const url = first.url.trim();
      if (/^https?:\/\//i.test(url) && !url.includes('{')) return url.replace(/\/+$/, '');
    }
    return null;
  }
  const host = typeof root.host === 'string' ? root.host.trim() : '';
  if (!host) return null;
  const scheme =
    Array.isArray(root.schemes) && typeof root.schemes[0] === 'string' ? root.schemes[0] : 'https';
  const basePath = typeof root.basePath === 'string' ? root.basePath.trim() : '';
  return `${scheme}://${host}${basePath}`.replace(/\/+$/, '');
}

function sanitizeName(raw: string): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return name || 'operation';
}

function uniqueName(base: string, used: Set<string>): string {
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    const suffix = `_${index}`;
    candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}

function requiredOf(operation: ImportedConnectorOperation): string[] {
  const required = operation.inputSchema.required;
  return Array.isArray(required)
    ? required.filter((item): item is string => typeof item === 'string')
    : [];
}

function pathScore(template: string, other: string): number {
  const left = template.split('/').filter(Boolean);
  const right = other.split('/').filter(Boolean);
  let score = 0;
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    if (left[index].startsWith('{') !== right[index].startsWith('{')) break;
    if (
      left[index] !== right[index] &&
      !(left[index].startsWith('{') && right[index].startsWith('{'))
    ) {
      break;
    }
    score += 1;
  }
  return score;
}

function attachVerificationLinks(operations: ImportedConnectorOperation[]): void {
  const reads = operations.filter((operation) => operation.readOnly);
  for (const write of operations) {
    if (write.readOnly) continue;
    if (write.method === 'DELETE') continue;
    const writeRequired = new Set(requiredOf(write));
    const writeFields = new Set(Object.keys((write.inputSchema.properties ?? {}) as JsonRecord));
    const candidates = reads.filter((read) => {
      const readRequired = requiredOf(read);
      return (
        readRequired.length > 0 &&
        readRequired.every((field) => writeRequired.has(field) && writeFields.has(field))
      );
    });
    if (candidates.length === 0) continue;
    candidates.sort((left, right) => {
      const scoreDiff = pathScore(write.path, right.path) - pathScore(write.path, left.path);
      if (scoreDiff !== 0) return scoreDiff;
      return requiredOf(right).length - requiredOf(left).length;
    });
    const chosen = candidates[0];
    write.verifyKey = chosen.operationKey;
    write.verifyFields = requiredOf(chosen);
    write.rollbackExpected = ['POST', 'PUT', 'PATCH'].includes(write.method);
  }
}

export function importOpenApiDocument(text: string): ImportedConnectorDocument {
  const input = text.trim();
  if (!input) specInvalid('The API document is empty.');
  if (input.length > LIMITS.connectorSpecChars) {
    specInvalid('The API document exceeds the supported size limit.');
  }

  let root: unknown;
  let isJson = false;
  try {
    root = JSON.parse(input);
    isJson = true;
  } catch {
    try {
      root = yaml.load(input, { schema: yaml.JSON_SCHEMA });
    } catch {
      specInvalid('The API document is not valid JSON or YAML.');
    }
  }
  if (!isRecord(root)) specInvalid('The API document must be a JSON/YAML object.');

  const openapi = root.openapi;
  const swagger = root.swagger;
  const version: 'openapi' | 'swagger' =
    typeof openapi === 'string' && /^3\.\d+(\.\d+)?/i.test(openapi)
      ? 'openapi'
      : swagger === '2.0'
        ? 'swagger'
        : (specInvalid('Only OpenAPI 3.x and Swagger 2.0 documents are supported.') as never);
  const kind = version === 'openapi' ? 'openapi' : 'swagger';
  const format = `${kind}-${isJson ? 'json' : 'yaml'}`;
  if (!isRecord(root.paths)) specInvalid('The API document has no paths object.');

  const info = isRecord(root.info) ? root.info : {};
  const title =
    typeof info.title === 'string' && info.title.trim()
      ? truncateText(info.title.trim(), 200)
      : 'Imported API';
  const apiVersion =
    typeof info.version === 'string' && info.version.trim()
      ? truncateText(info.version.trim(), 80)
      : 'unknown';

  const warnings: string[] = [];
  const operations: ImportedConnectorOperation[] = [];
  const usedNames = new Set<string>();
  const usedKeys = new Set<string>();

  const warn = (message: string): void => {
    if (warnings.length < LIMITS.connectorImportWarnings) warnings.push(message);
  };

  for (const [rawPath, rawPathItem] of Object.entries(root.paths)) {
    const path = rawPath.trim();
    try {
      if (
        !path.startsWith('/') ||
        path.includes('?') ||
        path.includes('#') ||
        /(^|\/)\.\.(\/|$)/.test(path)
      ) {
        throw new SpecProblem(
          'Path must start with / and must not contain .. segments, a query string, or a fragment.',
        );
      }
      const pathItem = deref(root, rawPathItem);
      if (!isRecord(pathItem)) throw new SpecProblem('Path item must be an object.');
      for (const method of METHODS) {
        const operation = pathItem[method.toLowerCase()];
        if (!isRecord(operation)) continue;
        if (operation.deprecated === true) {
          warn(`Skipped ${method} ${path}: operation is deprecated.`);
          continue;
        }
        if (operations.length >= LIMITS.connectorCapabilities) {
          warn(
            `Stopped after ${LIMITS.connectorCapabilities} operations; remaining operations were skipped.`,
          );
          break;
        }
        const operationKey = `${method} ${path}`;
        if (usedKeys.has(operationKey)) {
          warn(`Skipped ${operationKey}: duplicate operation.`);
          continue;
        }
        try {
          const baseResult: ParameterResult = { parameters: [], properties: {}, required: [] };
          let requestBody: { contentType: string | null; schema: JsonRecord | null } = {
            contentType: null,
            schema: null,
          };
          if (version === 'openapi') {
            requestBody = requestBodySchema(root, operation);
          }
          const { result, hasRequestBody } = collectParameters(
            root,
            pathItem,
            operation,
            version,
            requestBody.contentType,
            baseResult,
          );
          const properties = { ...result.properties };
          const required = new Set(result.required);
          const parameters = [...result.parameters];
          if (version === 'openapi' && requestBody.schema) {
            const body = resolveObjectBody(root, requestBody.schema);
            for (const [name, schema] of Object.entries(body.properties)) {
              if (Object.prototype.hasOwnProperty.call(properties, name)) {
                throw new SpecProblem(`Body field collides with parameter: ${name}.`);
              }
              properties[name] = schema;
              parameters.push({
                name,
                location: 'body',
                property: name,
                required: body.required.includes(name),
              });
              if (body.required.includes(name)) required.add(name);
            }
          }
          if (hasRequestBody && Object.keys(properties).length === 0) {
            throw new SpecProblem('Request body must have an object schema with named fields.');
          }
          if (hasRequestBody && (method === 'GET' || method === 'HEAD')) {
            throw new SpecProblem(
              'GET/HEAD operations with a request body are not supported by this version.',
            );
          }

          const pathPlaceholders = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
          for (const placeholder of pathPlaceholders) {
            if (
              !parameters.some((param) => param.location === 'path' && param.name === placeholder)
            ) {
              throw new SpecProblem(`Path parameter is missing: ${placeholder}.`);
            }
          }
          for (const param of parameters) {
            if (param.location === 'path' && !pathPlaceholders.includes(param.name)) {
              throw new SpecProblem(
                `Path parameter is not present in the template: ${param.name}.`,
              );
            }
          }

          const rawTitle =
            typeof operation.summary === 'string' && operation.summary.trim()
              ? operation.summary.trim()
              : typeof operation.operationId === 'string' && operation.operationId.trim()
                ? operation.operationId.trim()
                : operationKey;
          const rawDescription =
            typeof operation.description === 'string' && operation.description.trim()
              ? operation.description.trim()
              : typeof operation.summary === 'string' && operation.summary.trim()
                ? operation.summary.trim()
                : `Imported API operation ${operationKey}.`;
          const baseName = sanitizeName(
            typeof operation.operationId === 'string' && operation.operationId.trim()
              ? operation.operationId.trim()
              : `${method.toLowerCase()}_${path}`,
          );
          const tags = Array.isArray(operation.tags)
            ? operation.tags
                .filter((tag): tag is string => typeof tag === 'string')
                .map((tag) => truncateText(tag.trim(), 60))
                .filter(Boolean)
                .slice(0, 12)
            : [];
          const readOnly =
            method === 'GET' ||
            method === 'HEAD' ||
            operation['x-loomwork-readonly'] === true ||
            operation['x-readonly'] === true;
          const inputSchema: JsonRecord = {
            type: 'object',
            properties,
            required: [...required],
            additionalProperties: false,
          };
          operations.push({
            operationKey,
            name: uniqueName(baseName, usedNames),
            title: truncateText(rawTitle, 160),
            description: truncateText(rawDescription, 1_000),
            method,
            path,
            readOnly,
            inputSchema,
            parameters,
            tags,
            requestContentType: hasRequestBody
              ? (requestBody.contentType ?? 'application/json')
              : null,
            verifyKey: null,
            verifyFields: [],
            rollbackExpected: false,
          });
          usedKeys.add(operationKey);
        } catch (error) {
          if (error instanceof SpecProblem) {
            warn(`Skipped ${operationKey}: ${error.message}`);
            continue;
          }
          throw error;
        }
      }
    } catch (error) {
      if (error instanceof SpecProblem) {
        warn(`Skipped path ${path}: ${error.message}`);
        continue;
      }
      throw error;
    }
  }

  if (operations.length === 0) {
    const detail = warnings[0] ? ` ${warnings[0]}` : '';
    specInvalid(`No supported API operations were found.${detail}`);
  }
  attachVerificationLinks(operations);

  return {
    title,
    version: apiVersion,
    format,
    hash: createHash('sha256').update(text).digest('hex'),
    baseUrlSuggestion: baseUrlSuggestion(root, version),
    warnings,
    operations,
  };
}

export function importedAt(): string {
  return nowIso();
}

/** Strip importer-only details so the client can render a read-only API preview. */
export function toConnectorSpecPreview(document: ImportedConnectorDocument): ConnectorSpecPreview {
  const operations: ConnectorApiOperation[] = document.operations.map((operation) => ({
    title: operation.title,
    description: operation.description,
    method: operation.method,
    path: operation.path,
    readOnly: operation.readOnly,
    inputSchema: operation.inputSchema,
    parameters: operation.parameters,
    tags: operation.tags,
    requestContentType: operation.requestContentType,
  }));
  return {
    title: document.title,
    version: document.version,
    format: document.format,
    baseUrlSuggestion: document.baseUrlSuggestion,
    warnings: document.warnings,
    operations,
  };
}
