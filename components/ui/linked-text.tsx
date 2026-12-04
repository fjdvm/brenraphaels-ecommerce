import { Fragment, type ReactNode } from "react";

const urlPattern = /https?:\/\/[^\s<>"]+/g;
/** Punctuation that usually ends the sentence around a link rather than the link itself. */
const trailing = /[.,;:!?)\]'"]+$/;

/**
 * Message text with every http(s) address turned into a link that opens in a new tab. Only text and
 * anchors are rendered, never HTML, and only http(s) addresses are matched, so no `javascript:` link
 * can be made from what someone typed.
 */
export function LinkedText({
  text,
  linkClassName = "underline underline-offset-2 break-all",
}: {
  text: string;
  linkClassName?: string;
}) {
  const parts: ReactNode[] = [];
  let last = 0;

  for (const match of text.matchAll(urlPattern)) {
    const start = match.index;
    const url = match[0].replace(trailing, "");
    if (start > last) parts.push(text.slice(last, start));
    parts.push(
      <a
        className={linkClassName}
        href={url}
        key={start}
        rel="noopener noreferrer"
        target="_blank"
      >
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));

  return (
    <>
      {parts.map((part, i) =>
        typeof part === "string" ? <Fragment key={`t${i}`}>{part}</Fragment> : part,
      )}
    </>
  );
}
