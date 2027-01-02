import { itemAt } from "@opsbot-desk/server/references";
import type { Env } from "markdown-it";
import { type ReactNode, memo, startTransition, useEffect, useMemo, useRef, useState } from "react";
import { type Node, plain, readDocument, readWords } from "@/lib/markdown.ts";
import { threadAt } from "@/lib/thread-links.ts";
import { cn } from "@/lib/utils.ts";
import { CodeBlock, InlineCode } from "./Code.tsx";
import { Named } from "./RecordChip.tsx";
import { ReferenceLink } from "./Reference.tsx";
import { ThreadChip, WithChats } from "./ThreadChip.tsx";

/*
 * Markdown as real elements. Each element is named here and given its words as text. An element
 * that is not named here is never made, whatever the parser says.
 */

interface Drawing {
  env: Env;
  /** In a message, a line break is one, and headings start lower: the chat has titles of its own. */
  chat: boolean;
}

function Anchor({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** What is wider than its place scrolls by itself, and the keyboard has to be able to do that. */
function Sideways({ label, children }: { label: string; children: ReactNode }) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <div className="sideways" role="group" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

const Keyed = ({ children }: { children: ReactNode }) => children;
// What was read never moves, so a part's place is its identity.
const keyed = (nodes: Node[], draw: (node: Node) => ReactNode) =>
  nodes.map((node, i) => {
    const key = `${i}-${node.kind}`;
    return <Keyed key={key}>{draw(node)}</Keyed>;
  });

function drawWords(nodes: Node[], chat: boolean, linked = false): ReactNode {
  return keyed(nodes, (node) => {
    const inner = (inLink = linked) => drawWords(node.children, chat, inLink);
    switch (node.kind) {
      case "strong":
        return <strong>{inner()}</strong>;
      case "em":
        return <em>{inner()}</em>;
      case "s":
        return <del>{inner()}</del>;
      case "code_inline":
        return linked ? <code>{node.text}</code> : <InlineCode text={node.text} />;
      case "hardbreak":
        return <br />;
      case "softbreak":
        return chat ? <br /> : "\n";
      case "link": {
        if (!node.href || linked) {
          return inner();
        }
        // The address of a chat here is that chat. One with words of its own keeps them.
        const place = chat && node.bare ? threadAt(node.href) : null;
        if (place) {
          return <ThreadChip place={place} />;
        }
        // In a file an address stays as it is: only what is said in the chat is followed.
        return chat && itemAt(node.href) ? (
          <ReferenceLink href={node.href}>{node.bare ? null : inner(true)}</ReferenceLink>
        ) : (
          <Anchor href={node.href}>{inner(true)}</Anchor>
        );
      }
      case "image": {
        // Never loaded: asking another host for it would tell that host the words were read.
        const name = plain(node.children) || node.href || "";
        return node.href && !linked ? <Anchor href={node.href}>{name}</Anchor> : name;
      }
      default:
        return chat && !linked && node.text.includes(":") ? (
          <WithChats text={node.text} rest={(text) => <Named text={text} />} />
        ) : (
          node.text || inner()
        );
    }
  });
}

/** A component of its own, so a long file is read and drawn in small steps. */
const Words = memo(function Words({ text, env, chat }: Drawing & { text: string }) {
  const nodes = useMemo(() => readWords(text, env), [text, env]);
  return drawWords(nodes, chat);
});

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
const ALIGN = { center: "text-center", right: "text-right" };

function Block({ node, ...drawing }: Drawing & { node: Node }) {
  const inner = <Blocks nodes={node.children} {...drawing} />;
  switch (node.kind) {
    case "inline":
      return <Words text={node.text} {...drawing} />;
    case "paragraph":
      return node.tight ? inner : <p>{inner}</p>;
    case "heading": {
      const level = Number(node.tag.slice(1));
      const Heading = HEADINGS[Math.min(level + (drawing.chat ? 2 : 0), 6) - 1] ?? "h6";
      return <Heading data-level={level}>{inner}</Heading>;
    }
    case "bullet_list":
      return <ul>{inner}</ul>;
    case "ordered_list":
      return <ol start={node.start}>{inner}</ol>;
    case "list_item":
      return node.done === undefined ? (
        <li>{inner}</li>
      ) : (
        <li className="task">
          <input
            type="checkbox"
            checked={node.done}
            disabled
            readOnly
            aria-label={node.done ? "Done" : "Not done"}
          />
          <div>{inner}</div>
        </li>
      );
    case "blockquote":
      return <blockquote>{inner}</blockquote>;
    case "fence":
    case "code_block":
      return <CodeBlock text={node.text.replace(/\n$/u, "")} />;
    case "hr":
      return <hr />;
    case "table":
      return (
        <Sideways label="Table">
          <table>{inner}</table>
        </Sideways>
      );
    case "thead":
      return <thead>{inner}</thead>;
    case "tbody":
      return <tbody>{inner}</tbody>;
    case "tr":
      return <tr>{inner}</tr>;
    case "th":
      return (
        <th scope="col" className={node.align && ALIGN[node.align]}>
          {inner}
        </th>
      );
    case "td":
      return <td className={node.align && ALIGN[node.align]}>{inner}</td>;
    default:
      return node.text || inner;
  }
}

function Blocks({ nodes, ...drawing }: Drawing & { nodes: Node[] }) {
  return keyed(nodes, (node) => <Block node={node} {...drawing} />);
}
/** Drawn once, however often the parts after it grow. */
const Part = memo(Blocks);

/** The words of a message. */
export function MessageText({ text }: { text: string }) {
  const { blocks, env } = useMemo(() => readDocument(text), [text]);
  return (
    <div className="markdown">
      <Blocks nodes={blocks} env={env} chat />
    </div>
  );
}

/** About how much of a description is shown before the person asks for more. */
const SHORT_WORDS = 700;
const lengthOf = ({ text, children }: Node): number =>
  children.reduce((sum, child) => sum + lengthOf(child), text.length);

/**
 * What somebody wrote at GitHub of a pull request or an issue. Anybody can have, so it is drawn as a
 * file is: words and links that leave the Desk, and nothing that looks like a part of it.
 */
export function DescriptionText({ text, more }: { text: string; more: string }) {
  const { blocks, env } = useMemo(() => readDocument(text), [text]);
  const [isWhole, setIsWhole] = useState(false);
  const all = useRef<HTMLDivElement>(null);
  const first = useMemo(() => {
    let length = 0;
    const end = blocks.findIndex((block) => (length += lengthOf(block)) > SHORT_WORDS);
    return end < 0 ? blocks.length : end + 1;
  }, [blocks]);
  return (
    <>
      <div ref={all} tabIndex={-1} className="markdown outline-none">
        <Part nodes={isWhole ? blocks : blocks.slice(0, first)} env={env} chat={false} />
      </div>
      {!isWhole && first < blocks.length && (
        <button
          type="button"
          className="quiet -ml-3"
          onClick={() => {
            setIsWhole(true);
            // The button goes, and the focus with it.
            all.current?.focus({ preventScroll: true });
          }}
        >
          {more}
        </button>
      )}
    </>
  );
}

/** About two screens of a phone. */
const BLOCKS_AT_ONCE = 40;

/** A whole file. Its beginning is there at once, and the rest follows without holding up the page. */
export function DocumentText({ text, className }: { text: string; className?: string }) {
  const { env, parts } = useMemo(() => {
    const { blocks, env: found } = readDocument(text);
    return {
      env: found,
      parts: Array.from({ length: Math.ceil(blocks.length / BLOCKS_AT_ONCE) }, (_, i) =>
        blocks.slice(i * BLOCKS_AT_ONCE, (i + 1) * BLOCKS_AT_ONCE),
      ),
    };
  }, [text]);
  const [shown, setShown] = useState(1);
  useEffect(() => {
    if (shown >= parts.length) {
      return undefined;
    }
    const next = setTimeout(() => startTransition(() => setShown(shown * 2)));
    return () => clearTimeout(next);
  }, [shown, parts.length]);
  return (
    <div className={cn("markdown markdown-page", className)} aria-busy={shown < parts.length}>
      {parts.slice(0, shown).map((nodes, i) => (
        // Parts are only ever added at the end.
        // oxlint-disable-next-line react/no-array-index-key
        <Part key={i} nodes={nodes} env={env} chat={false} />
      ))}
    </div>
  );
}
