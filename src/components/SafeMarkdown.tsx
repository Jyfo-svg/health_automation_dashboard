import { Fragment, type ReactNode } from "react";

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Renders inline Markdown tokens (`code`, **bold**, *italic*, [label](https://...))
 * purely as React nodes without ever using dangerouslySetInnerHTML.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe = /`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\*([^*\n]+?)\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-i-${idx++}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code key={key} className="ai-md-inline-code">
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined) {
      nodes.push(<strong key={key}>{renderInline(match[2], key)}</strong>);
    } else if (match[3] !== undefined) {
      nodes.push(<em key={key}>{renderInline(match[3], key)}</em>);
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = safeHref(match[5]);
      if (href) {
        nodes.push(
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="ai-md-link">
            {match[4]}
          </a>,
        );
      } else {
        nodes.push(match[4]);
      }
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(trimmed) || /^\|?\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

function isBlockStarter(line: string): boolean {
  const t = line.trim();
  return (
    t.startsWith("```") ||
    /^#{1,4}\s+/.test(t) ||
    /^>\s?/.test(t) ||
    /^[-*+]\s+/.test(t) ||
    /^\d+\.\s+/.test(t) ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(t)
  );
}

export default function SafeMarkdown({ content }: { content: string }) {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const start = i;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`code-${start}`} className="ai-md-pre">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="ai-md-hr" />);
      i++;
      continue;
    }

    // Heading (# to ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      const key = `h-${i}`;
      const children = renderInline(headingText, key);
      if (level === 1) blocks.push(<h3 key={key} className="ai-md-h1">{children}</h3>);
      else if (level === 2) blocks.push(<h4 key={key} className="ai-md-h2">{children}</h4>);
      else blocks.push(<h5 key={key} className="ai-md-h3">{children}</h5>);
      i++;
      continue;
    }

    // Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const start = i;
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${start}`} className="ai-md-table-wrap">
          <table className="ai-md-table">
            <thead>
              <tr>
                {headers.map((cell, cIdx) => (
                  <th key={`th-${cIdx}`}>{renderInline(cell, `tbl-${start}-h-${cIdx}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={`tr-${rIdx}`}>
                  {headers.map((_, cIdx) => (
                    <td key={`td-${cIdx}`}>{renderInline(row[cIdx] ?? "", `tbl-${start}-r-${rIdx}-${cIdx}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const start = i;
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={`bq-${start}`} className="ai-md-quote">
          {quoteLines.map((qLine, qIdx) => (
            <Fragment key={`q-${qIdx}`}>
              {qIdx > 0 && <br />}
              {renderInline(qLine, `bq-${start}-${qIdx}`)}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${start}`} className="ai-md-list">
          {items.map((item, idx) => (
            <li key={`li-${idx}`}>{renderInline(item, `ul-${start}-${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const start = i;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={`ol-${start}`} className="ai-md-list ai-md-ol">
          {items.map((item, idx) => (
            <li key={`li-${idx}`}>{renderInline(item, `ol-${start}-${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (join consecutive non-empty plain lines)
    const start = i;
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() && !isBlockStarter(lines[i])) {
      if (lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) break;
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${start}`} className="ai-md-p">
        {paraLines.map((pLine, pIdx) => (
          <Fragment key={`pl-${pIdx}`}>
            {pIdx > 0 && <br />}
            {renderInline(pLine, `p-${start}-${pIdx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return <div className="ai-markdown">{blocks}</div>;
}
