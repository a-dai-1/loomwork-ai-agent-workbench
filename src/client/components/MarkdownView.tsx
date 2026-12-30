import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export function MarkdownView({ content }: { content: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer" />
          ),
          img: ({ node: _node, alt }) => (
            <span className="md-image-placeholder">[{alt ?? ''}]</span>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
