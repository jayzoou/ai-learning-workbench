import { useId } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const blockComponents: Components = {
  pre({ node: _node, ...props }) {
    return <pre {...props} tabIndex={0} />;
  },
  table({ node: _node, ...props }) {
    return <div className="markdown-table-scroll" role="region" aria-label="表格" tabIndex={0}><table {...props} /></div>;
  },
};

export function MarkdownContent({ children }: { children: string }) {
  const id = useId();
  const footnoteLabelId = `markdown-${id}-footnote-label`;
  const components: Components = {
    ...blockComponents,
    a({ node: _node, href, ...props }) {
      const external = /^https?:\/\//i.test(href ?? '');
      const describedBy = props['aria-describedby'];
      return <a {...props} href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}
        aria-describedby={describedBy === 'footnote-label' ? footnoteLabelId : describedBy} />;
    },
    h2({ node: _node, id: headingId, ...props }) {
      return <h2 {...props} id={headingId === 'footnote-label' ? footnoteLabelId : headingId} />;
    },
  };
  return <div className="markdown-body">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml
      remarkRehypeOptions={{ clobberPrefix: `markdown-${id}-`, footnoteLabel: '注释', footnoteBackLabel: '返回正文', footnoteLabelProperties: { className: ['visually-hidden'] } }}>
      {children}
    </ReactMarkdown>
  </div>;
}
