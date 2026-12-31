import { Fragment, useId, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { ConnectorApiOperation, ConnectorParameterLocation } from '@shared/connectors';

type JsonRecord = Record<string, unknown>;

const MAX_FIELDS_PER_OPERATION = 300;
const MAX_FIELD_DEPTH = 7;
const MAX_TYPE_DEPTH = 5;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function mergeAllOf(raw: JsonRecord, depth = 0): JsonRecord {
  if (depth > MAX_TYPE_DEPTH) return raw;
  const members = Array.isArray(raw.allOf) ? raw.allOf.filter(isRecord) : [];
  if (members.length === 0) return raw;
  const merged: JsonRecord = { ...raw };
  delete merged.allOf;
  const properties: JsonRecord = isRecord(raw.properties) ? { ...raw.properties } : {};
  const required = new Set(stringArray(raw.required));
  for (const member of members) {
    const part = mergeAllOf(member, depth + 1);
    if (isRecord(part.properties)) Object.assign(properties, part.properties);
    for (const name of stringArray(part.required)) required.add(name);
    if (merged.type === undefined && part.type !== undefined) merged.type = part.type;
  }
  if (Object.keys(properties).length > 0) merged.properties = properties;
  if (required.size > 0) merged.required = [...required];
  return merged;
}

/** Non-null oneOf/anyOf variants of a schema. */
function variantsOf(schema: JsonRecord): JsonRecord[] {
  return [
    ...(Array.isArray(schema.oneOf) ? schema.oneOf : []),
    ...(Array.isArray(schema.anyOf) ? schema.anyOf : []),
  ]
    .filter(isRecord)
    .filter((variant) => variant.type !== 'null');
}

interface ObjectShape {
  properties: Record<string, JsonRecord>;
  required: Set<string>;
}

/** Collect the object shape, merging allOf members and union object variants. */
function objectShape(raw: JsonRecord, depth = 0): ObjectShape {
  if (depth > MAX_TYPE_DEPTH) return { properties: {}, required: new Set() };
  const merged = mergeAllOf(raw, depth);
  const properties: Record<string, JsonRecord> = {};
  if (isRecord(merged.properties)) {
    for (const [name, value] of Object.entries(merged.properties)) {
      if (isRecord(value)) properties[name] = value;
    }
  }
  const required = new Set(stringArray(merged.required));
  for (const variant of variantsOf(merged)) {
    const part = objectShape(variant, depth + 1);
    Object.assign(properties, part.properties);
    for (const name of part.required) required.add(name);
  }
  return { properties, required };
}

function itemsOf(raw: JsonRecord, depth = 0): JsonRecord | null {
  if (depth > MAX_TYPE_DEPTH) return null;
  const merged = mergeAllOf(raw, depth);
  if (isRecord(merged.items)) return merged.items;
  for (const variant of variantsOf(merged)) {
    const items = itemsOf(variant, depth + 1);
    if (items) return items;
  }
  return null;
}

function typeNames(raw: JsonRecord, depth = 0): string[] {
  if (depth > MAX_TYPE_DEPTH) return [];
  const merged = mergeAllOf(raw, depth);
  const names = new Set<string>(
    typeof merged.type === 'string'
      ? [merged.type]
      : Array.isArray(merged.type)
        ? merged.type.filter((item): item is string => typeof item === 'string')
        : [],
  );
  for (const variant of variantsOf(merged)) {
    for (const name of typeNames(variant, depth + 1)) names.add(name);
  }
  if (names.size === 0) {
    if (isRecord(merged.properties)) names.add('object');
    else if (merged.items !== undefined) names.add('array');
  }
  return [...names];
}

function primitiveText(value: unknown): string {
  if (typeof value === 'string') return value.length > 40 ? `${value.slice(0, 40)}…` : value;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    const json = JSON.stringify(value);
    return json.length > 40 ? `${json.slice(0, 40)}…` : json;
  } catch {
    return String(value);
  }
}

interface TypeDescription {
  label: string;
  details: string[];
}

function describeType(raw: JsonRecord, t: TFunction, depth = 0): TypeDescription {
  const merged = mergeAllOf(raw, depth);
  const names = typeNames(raw, depth);
  const nullable = names.includes('null') || merged.nullable === true;
  const nonNull = names.filter((name) => name !== 'null');
  let label: string;
  if (nonNull.length === 0) {
    label = t('connectors.table.typeAny');
  } else {
    label = nonNull
      .map((name) => {
        if (name !== 'array') return name;
        if (depth >= MAX_TYPE_DEPTH) return 'array';
        const items = itemsOf(raw, depth);
        return items ? `array<${describeType(items, t, depth + 1).label}>` : 'array';
      })
      .join(' | ');
  }
  if (nullable) label = `${label} | null`;

  const details: string[] = [];
  if (typeof merged.format === 'string' && merged.format.trim()) details.push(merged.format);
  let enumValues = Array.isArray(merged.enum) ? merged.enum : undefined;
  if (!enumValues) {
    for (const variant of variantsOf(merged)) {
      if (Array.isArray(variant.enum)) {
        enumValues = variant.enum;
        break;
      }
    }
  }
  if (enumValues && enumValues.length > 0) {
    const shown = enumValues.slice(0, 6).map(primitiveText).join(' | ');
    details.push(
      `${t('connectors.table.enumLabel')}: ${shown}${enumValues.length > 6 ? ' …' : ''}`,
    );
  }
  return { label, details };
}

interface FieldRow {
  name: string;
  depth: number;
  location: ConnectorParameterLocation;
  required: boolean;
  type: TypeDescription;
  description: string;
}

interface FlattenResult {
  rows: FieldRow[];
  truncated: boolean;
  depthTruncated: boolean;
}

function flattenOperation(operation: ConnectorApiOperation, t: TFunction): FlattenResult {
  const rows: FieldRow[] = [];
  const parameters = new Map(operation.parameters.map((parameter) => [parameter.name, parameter]));
  const shape = objectShape(operation.inputSchema);
  const names = Object.keys(shape.properties);
  for (const parameter of operation.parameters) {
    if (!names.includes(parameter.name)) names.push(parameter.name);
  }
  let truncated = false;
  let depthTruncated = false;

  const walk = (
    name: string,
    raw: JsonRecord,
    location: ConnectorParameterLocation,
    required: boolean,
    depth: number,
  ): void => {
    if (rows.length >= MAX_FIELDS_PER_OPERATION) {
      truncated = true;
      return;
    }
    const merged = mergeAllOf(raw);
    rows.push({
      name,
      depth,
      location,
      required,
      type: describeType(raw, t),
      description:
        typeof merged.description === 'string'
          ? merged.description.replace(/\s+/g, ' ').trim()
          : '',
    });

    const items = itemsOf(raw);
    const childShape = items ? objectShape(items) : objectShape(raw);
    const entries = Object.entries(childShape.properties);
    if (entries.length === 0) return;
    if (depth >= MAX_FIELD_DEPTH) {
      depthTruncated = true;
      return;
    }
    for (const [childName, child] of entries) {
      walk(childName, child, location, childShape.required.has(childName), depth + 1);
      if (rows.length >= MAX_FIELDS_PER_OPERATION) {
        truncated = true;
        return;
      }
    }
  };

  for (const name of names) {
    const parameter = parameters.get(name);
    const raw = shape.properties[name];
    const schema = isRecord(raw) ? raw : {};
    const location: ConnectorParameterLocation = parameter?.location ?? 'body';
    const required = shape.required.has(name) || parameter?.required === true;
    walk(name, schema, location, required, 0);
    if (rows.length >= MAX_FIELDS_PER_OPERATION) {
      truncated = true;
      break;
    }
  }
  return { rows, truncated, depthTruncated };
}

function countOperationInputs(operation: ConnectorApiOperation): number {
  const names = new Set(Object.keys(objectShape(operation.inputSchema).properties));
  for (const parameter of operation.parameters) names.add(parameter.name);
  return names.size;
}

export interface ApiDocumentTableProps {
  operations: ConnectorApiOperation[];
}

/**
 * Read-only view of imported operations. Each operation row expands into a
 * flattened field table so nested request bodies are easy to inspect.
 */
export function ApiDocumentTable({ operations }: ApiDocumentTableProps) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const [expanded, setExpanded] = useState<number | null>(0);

  if (operations.length === 0) {
    return (
      <p className="connector-muted api-doc-table__empty">{t('connectors.table.noOperations')}</p>
    );
  }

  return (
    <div className="api-doc-table-region">
      <div className="api-doc-table-wrap">
        <table className="api-doc-table">
          <thead>
            <tr>
              <th scope="col">{t('connectors.table.method')}</th>
              <th scope="col">{t('connectors.table.path')}</th>
              <th scope="col">{t('connectors.table.purpose')}</th>
              <th scope="col">{t('connectors.table.access')}</th>
              <th scope="col">{t('connectors.table.inputs')}</th>
              <th scope="col">
                <span className="sr-only">{t('connectors.table.fields')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {operations.map((operation, index) => {
              const isExpanded = expanded === index;
              const detailsId = `${idPrefix}-fields-${index}`;
              const fields = isExpanded ? flattenOperation(operation, t) : null;
              const key = `${operation.method} ${operation.path} ${index}`;
              return (
                <Fragment key={key}>
                  <tr
                    className={`api-doc-table__op${isExpanded ? ' api-doc-table__op--open' : ''}`}
                  >
                    <td>
                      <span
                        className={`connector-method connector-method--${operation.method.toLowerCase()}`}
                      >
                        {operation.method}
                      </span>
                    </td>
                    <td>
                      <code className="api-doc-table__path">{operation.path}</code>
                    </td>
                    <td>
                      <strong className="api-doc-table__title">{operation.title}</strong>
                      {operation.description && (
                        <p className="api-doc-table__desc">{operation.description}</p>
                      )}
                    </td>
                    <td>
                      <span className={`tag ${operation.readOnly ? 'tag--green' : 'tag--sand'}`}>
                        {t(operation.readOnly ? 'connectors.table.read' : 'connectors.table.write')}
                      </span>
                    </td>
                    <td className="api-doc-table__count">
                      {t('connectors.table.inputCount', {
                        count: countOperationInputs(operation),
                      })}
                    </td>
                    <td className="api-doc-table__toggle-cell">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm api-doc-table__toggle"
                        aria-expanded={isExpanded}
                        aria-controls={detailsId}
                        aria-label={t(
                          isExpanded ? 'connectors.table.collapse' : 'connectors.table.expand',
                          { method: operation.method, path: operation.path },
                        )}
                        onClick={() => setExpanded(isExpanded ? null : index)}
                      >
                        {isExpanded ? (
                          <ChevronDown size={14} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={14} aria-hidden="true" />
                        )}
                        <span>
                          {t(
                            isExpanded
                              ? 'connectors.table.hideFields'
                              : 'connectors.table.showFields',
                          )}
                        </span>
                      </button>
                    </td>
                  </tr>
                  {isExpanded && fields && (
                    <tr className="api-doc-table__details">
                      <td colSpan={6}>
                        <div id={detailsId} className="api-doc-fields-panel">
                          {fields.rows.length === 0 ? (
                            <p className="connector-muted">{t('connectors.table.noInputs')}</p>
                          ) : (
                            <div className="api-doc-fields-wrap">
                              <table className="api-doc-fields">
                                <thead>
                                  <tr>
                                    <th scope="col">{t('connectors.table.field')}</th>
                                    <th scope="col">{t('connectors.table.location')}</th>
                                    <th scope="col">{t('connectors.table.type')}</th>
                                    <th scope="col">{t('connectors.table.required')}</th>
                                    <th scope="col">{t('connectors.table.description')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {fields.rows.map((field, rowIndex) => (
                                    <tr key={`${rowIndex}-${field.depth}-${field.name}`}>
                                      <td>
                                        <span
                                          className={`api-doc-fields__name${
                                            field.depth === 0 ? ' api-doc-fields__name--root' : ''
                                          }`}
                                          style={{ paddingLeft: `${field.depth * 18}px` }}
                                        >
                                          {field.depth > 0 && (
                                            <span
                                              className="api-doc-fields__branch"
                                              aria-hidden="true"
                                            >
                                              └
                                            </span>
                                          )}
                                          <code>{field.name}</code>
                                        </span>
                                      </td>
                                      <td>
                                        <span
                                          className={`api-doc-location api-doc-location--${field.location}`}
                                        >
                                          {t(`connectors.table.locations.${field.location}`)}
                                        </span>
                                      </td>
                                      <td>
                                        <span className="api-doc-fields__type">
                                          {field.type.label}
                                        </span>
                                        {field.type.details.length > 0 && (
                                          <span className="api-doc-fields__meta">
                                            {field.type.details.join(' · ')}
                                          </span>
                                        )}
                                      </td>
                                      <td>
                                        <span
                                          className={`tag ${
                                            field.required ? 'tag--sand' : 'tag--muted'
                                          }`}
                                        >
                                          {t(
                                            field.required
                                              ? 'connectors.table.yes'
                                              : 'connectors.table.no',
                                          )}
                                        </span>
                                      </td>
                                      <td className="api-doc-fields__desc">
                                        {field.description || t('connectors.table.noDescription')}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {fields.truncated && (
                            <p className="api-doc-fields__notice">
                              {t('connectors.table.fieldsTruncated', {
                                count: MAX_FIELDS_PER_OPERATION,
                              })}
                            </p>
                          )}
                          {fields.depthTruncated && (
                            <p className="api-doc-fields__notice">
                              {t('connectors.table.depthTruncated')}
                            </p>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="api-doc-table__note">{t('connectors.table.onlyInputs')}</p>
    </div>
  );
}
