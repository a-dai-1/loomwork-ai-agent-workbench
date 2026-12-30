import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { importOpenApiDocument } from '../../src/server/connectors/openapi';

const MYBLOG_FIXTURE = path.resolve('tests/fixtures/myblog-openapi.json');

describe('OpenAPI/Swagger connector import', () => {
  it('imports the myBlog test fixture and links read-back verification to updates', async () => {
    const text = await readFile(MYBLOG_FIXTURE, 'utf8');
    const document = importOpenApiDocument(text);

    expect(document.title).toBe('myBlog Blog API (test fixture)');
    expect(document.version).toBe('1.0.0');
    expect(document.format).toBe('openapi-json');
    expect(document.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(document.baseUrlSuggestion).toBe('http://127.0.0.1:3002');
    expect(document.warnings).toEqual([]);
    expect(document.operations).toHaveLength(5);

    const tags = document.operations.find(
      (operation) => operation.operationKey === 'GET /api/select/tags',
    );
    expect(tags).toMatchObject({
      name: 'gettags',
      method: 'GET',
      path: '/api/select/tags',
      readOnly: true,
    });
    expect(tags?.verifyKey).toBeNull();

    const list = document.operations.find(
      (operation) => operation.operationKey === 'GET /api/blog/articles',
    );
    expect(list).toMatchObject({ name: 'listarticles', readOnly: true });
    expect(list?.inputSchema.required).toEqual([]);
    expect(Object.keys((list?.inputSchema.properties ?? {}) as Record<string, unknown>)).toEqual([
      'page',
      'pageSize',
      'tag',
      'keyword',
      'isFeatured',
    ]);

    const detail = document.operations.find(
      (operation) => operation.operationKey === 'GET /api/blog/article/{postsId}',
    );
    expect(detail).toMatchObject({ readOnly: true, verifyKey: null });
    expect(detail?.parameters).toEqual([
      { name: 'postsId', location: 'path', property: 'postsId', required: true },
    ]);

    const create = document.operations.find(
      (operation) => operation.operationKey === 'POST /api/blog/create',
    );
    expect(create).toMatchObject({ readOnly: false, verifyKey: null, rollbackExpected: false });
    expect(create?.inputSchema.required).toEqual([
      'title',
      'summary',
      'content',
      'isFeatured',
      'tag',
      'isPublish',
    ]);

    const update = document.operations.find(
      (operation) => operation.operationKey === 'POST /api/blog/update',
    );
    expect(update).toMatchObject({
      readOnly: false,
      verifyKey: 'GET /api/blog/article/{postsId}',
      verifyFields: ['postsId'],
      rollbackExpected: true,
    });
    expect(update?.inputSchema.required).toEqual(['postsId']);
    expect(update?.inputSchema.additionalProperties).toBe(false);
    const updateProperties = (update?.inputSchema.properties ?? {}) as Record<string, unknown>;
    expect(Object.keys(updateProperties)).toEqual([
      'postsId',
      'title',
      'summary',
      'content',
      'isFeatured',
      'tag',
      'isPublish',
    ]);
    expect(update?.parameters.find((parameter) => parameter.name === 'title')).toEqual({
      name: 'title',
      location: 'body',
      property: 'title',
      required: false,
    });
  });

  it('imports Swagger 2.0 YAML with host/basePath and normalizes nullable and exclusive bounds', () => {
    const document = importOpenApiDocument(`
swagger: '2.0'
info:
  title: Pet Store
  version: '2.0'
host: api.example.test
basePath: /v2
schemes: [https]
paths:
  /pets:
    get:
      operationId: listPets
      summary: List pets
      parameters:
        - name: limit
          in: query
          required: false
          type: integer
          minimum: 1
          exclusiveMinimum: true
        - name: api-version
          in: header
          required: false
          type: string
      responses:
        '200':
          description: ok
    post:
      operationId: createPet
      summary: Create pet
      consumes: [application/json]
      parameters:
        - name: body
          in: body
          required: true
          schema:
            type: object
            required: [name]
            properties:
              name:
                type: string
              isGood:
                type: boolean
                nullable: true
      responses:
        '200':
          description: ok
  /pets/{id}:
    get:
      operationId: getPet
      summary: Get pet
      parameters:
        - name: id
          in: path
          required: true
          type: integer
      responses:
        '200':
          description: ok
`);

    expect(document).toMatchObject({
      title: 'Pet Store',
      version: '2.0',
      format: 'swagger-yaml',
      baseUrlSuggestion: 'https://api.example.test/v2',
      warnings: [],
    });
    const list = document.operations.find((operation) => operation.operationKey === 'GET /pets');
    expect(list).toMatchObject({ name: 'listpets', readOnly: true });
    const listProperties = (list?.inputSchema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(listProperties.limit).toMatchObject({ type: 'integer', exclusiveMinimum: 1 });
    expect(listProperties.limit.minimum).toBeUndefined();
    expect(listProperties['api-version']).toMatchObject({ type: 'string' });

    const create = document.operations.find((operation) => operation.operationKey === 'POST /pets');
    expect(create).toMatchObject({ readOnly: false, verifyKey: null });
    expect(create?.requestContentType).toBe('application/json');
    const createProperties = (create?.inputSchema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(createProperties.isGood.type).toEqual(['boolean', 'null']);
    expect(create?.inputSchema.required).toEqual(['name']);

    const detail = document.operations.find(
      (operation) => operation.operationKey === 'GET /pets/{id}',
    );
    expect(detail).toMatchObject({ name: 'getpet', readOnly: true });
  });

  it('resolves local request body and schema references', () => {
    const document = importOpenApiDocument(
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'References', version: '1.0.0' },
        paths: {
          '/things/{id}': {
            patch: {
              operationId: 'updateThing',
              summary: 'Update a thing',
              parameters: [
                {
                  name: 'id',
                  in: 'path',
                  required: true,
                  schema: { type: 'string' },
                },
              ],
              requestBody: { $ref: '#/components/requestBodies/ThingUpdate' },
              responses: { '200': { description: 'ok' } },
            },
          },
        },
        components: {
          requestBodies: {
            ThingUpdate: {
              required: true,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/ThingUpdate' },
                },
              },
            },
          },
          schemas: {
            ThingUpdate: {
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string', minLength: 1 },
                tags: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      }),
    );

    expect(document.operations).toHaveLength(1);
    const operation = document.operations[0];
    expect(operation).toMatchObject({
      name: 'updatething',
      readOnly: false,
      rollbackExpected: false,
    });
    expect(operation.parameters).toEqual([
      { name: 'id', location: 'path', property: 'id', required: true },
      { name: 'name', location: 'body', property: 'name', required: true },
      { name: 'tags', location: 'body', property: 'tags', required: false },
    ]);
    expect(operation.inputSchema.required).toEqual(['id', 'name']);
    expect(operation.requestContentType).toBe('application/json');
  });

  it('skips unsupported operations with warnings and rejects documents without usable operations', () => {
    const text = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Partial', version: '1.0.0' },
      paths: {
        '/ok': {
          get: { operationId: 'getOk', summary: 'OK', responses: { '200': { description: 'ok' } } },
        },
        '/upload': {
          post: {
            operationId: 'uploadFile',
            summary: 'Upload',
            requestBody: {
              content: { 'multipart/form-data': { schema: { type: 'object', properties: {} } } },
            },
            responses: { '200': { description: 'ok' } },
          },
        },
        '/deprecated': {
          get: {
            operationId: 'oldThing',
            deprecated: true,
            responses: { '200': { description: 'ok' } },
          },
        },
      },
    });
    const document = importOpenApiDocument(text);
    expect(document.operations.map((operation) => operation.operationKey)).toEqual(['GET /ok']);
    expect(document.warnings.some((warning) => warning.includes('Skipped POST /upload'))).toBe(
      true,
    );
    expect(document.warnings.some((warning) => warning.includes('deprecated'))).toBe(true);

    let caught: unknown;
    try {
      importOpenApiDocument(
        JSON.stringify({
          openapi: '3.0.3',
          info: { title: 'Unsupported', version: '1.0.0' },
          paths: {
            '/upload': {
              post: {
                requestBody: {
                  content: { 'multipart/form-data': { schema: { type: 'object' } } },
                },
                responses: { '200': { description: 'ok' } },
              },
            },
          },
        }),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'CONNECTOR_SPEC_INVALID' });
    expect((caught as Error).message).toMatch(/No supported API operations/);

    expect(() => importOpenApiDocument('not: [valid')).toThrow(
      /not valid JSON or YAML|No supported/,
    );
  });

  it('rejects unsafe paths and unsupported document versions', () => {
    expect(() =>
      importOpenApiDocument(JSON.stringify({ swagger: '1.2', info: { title: 'Old' }, paths: {} })),
    ).toThrow(/Only OpenAPI 3.x and Swagger 2.0/);

    const document = importOpenApiDocument(
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Unsafe', version: '1.0.0' },
        paths: {
          '/../secret': {
            get: { operationId: 'unsafe', responses: { '200': { description: 'ok' } } },
          },
          '/safe': {
            get: { operationId: 'safe', responses: { '200': { description: 'ok' } } },
          },
        },
      }),
    );
    expect(document.operations.map((operation) => operation.operationKey)).toEqual(['GET /safe']);
    expect(document.warnings.some((warning) => warning.includes('.. segments'))).toBe(true);
  });
});
