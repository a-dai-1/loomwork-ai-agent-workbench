import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({
  name: 'loomwork-test-echo',
  version: '1.0.0',
});

server.registerTool(
  'echo',
  {
    title: 'Echo text',
    description: 'Echo text and report two environment variables for security tests.',
    inputSchema: {
      text: z.string().describe('Text to echo'),
      loud: z.boolean().optional().describe('Whether to uppercase the text'),
    },
  },
  async ({ text, loud }) => ({
    content: [
      {
        type: 'text',
        text: `${loud ? text.toUpperCase() : text} | env=${process.env.TEST_SECRET ?? 'unset'} | inherited=${process.env.WORKLOOM_TEST_PARENT_SECRET ?? 'absent'}`,
      },
    ],
  }),
);

server.registerTool(
  'count_words',
  {
    title: 'Count words',
    description: 'Count the words in a piece of text.',
    inputSchema: {
      text: z.string().describe('Text whose words should be counted'),
    },
  },
  async ({ text }) => ({
    content: [
      {
        type: 'text',
        text: String(text.trim().split(/\s+/).filter(Boolean).length),
      },
    ],
  }),
);

await server.connect(new StdioServerTransport());
