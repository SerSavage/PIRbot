import type { ReactNode } from "react";

const SAFE_URL = /^https?:\/\//i;

function isSafeHref(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function renderInline(text: string, onOpenLink: (url: string) => void, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))|(`([^`]+)`)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(~~([^~]+)~~)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${i++}`;
    if (match[1] && match[2] && match[3] && isSafeHref(match[3])) {
      const href = match[3];
      nodes.push(
        <a
          key={key}
          href={href}
          onClick={(event) => {
            event.preventDefault();
            onOpenLink(href);
          }}
        >
          {match[2]}
        </a>,
      );
    } else if (match[4] && match[5]) {
      nodes.push(<code key={key}>{match[5]}</code>);
    } else if (match[6] && match[7]) {
      nodes.push(<strong key={key}>{renderInline(match[7], onOpenLink, `${key}-b`)}</strong>);
    } else if (match[8] && match[9]) {
      nodes.push(<em key={key}>{renderInline(match[9], onOpenLink, `${key}-i`)}</em>);
    } else if (match[10] && match[11]) {
      nodes.push(<s key={key}>{match[11]}</s>);
    } else {
      nodes.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    const rest = text.slice(lastIndex);
    if (SAFE_URL.test(rest) && isSafeHref(rest.trim())) {
      const href = rest.trim();
      nodes.push(
        <a
          key={`${keyPrefix}-url`}
          href={href}
          onClick={(event) => {
            event.preventDefault();
            onOpenLink(href);
          }}
        >
          {href}
        </a>,
      );
    } else {
      nodes.push(rest);
    }
  }

  return nodes;
}

export function Markdown({
  text,
  onOpenLink,
}: {
  text: string;
  onOpenLink: (url: string) => void;
}) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: ReactNode[] = [];
  let listType: "ul" | "ol" | null = null;

  const flushList = () => {
    if (!listType || listItems.length === 0) {
      return;
    }
    const items = listItems;
    blocks.push(
      listType === "ul" ? (
        <ul key={`list-${blocks.length}`}>{items}</ul>
      ) : (
        <ol key={`list-${blocks.length}`}>{items}</ol>
      ),
    );
    listItems = [];
    listType = null;
  };

  lines.forEach((line, index) => {
    const unordered = /^\s*[-*]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);

    if (unordered) {
      if (listType !== "ul") {
        flushList();
        listType = "ul";
      }
      listItems.push(<li key={`li-${index}`}>{renderInline(unordered[1], onOpenLink, `li-${index}`)}</li>);
      return;
    }
    if (ordered) {
      if (listType !== "ol") {
        flushList();
        listType = "ol";
      }
      listItems.push(<li key={`li-${index}`}>{renderInline(ordered[1], onOpenLink, `li-${index}`)}</li>);
      return;
    }

    flushList();

    if (!line.trim()) {
      return;
    }
    if (heading) {
      const Tag = heading[1].length === 1 ? "h3" : heading[1].length === 2 ? "h4" : "h5";
      blocks.push(<Tag key={`h-${index}`}>{renderInline(heading[2], onOpenLink, `h-${index}`)}</Tag>);
      return;
    }
    blocks.push(<p key={`p-${index}`}>{renderInline(line, onOpenLink, `p-${index}`)}</p>);
  });

  flushList();

  if (blocks.length === 0) {
    return <p className="muted">No description.</p>;
  }

  return <div className="markdown">{blocks}</div>;
}
