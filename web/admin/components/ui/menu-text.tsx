import * as React from "react";

/**
 * Menu item labels stay on one line and truncate with an ellipsis once the
 * menu reaches its max width. Consecutive text nodes are merged into one
 * truncating span; icons and other elements are left as they are.
 */
export function menuText(children: React.ReactNode): React.ReactNode {
  const out: React.ReactNode[] = [];
  let run: (string | number)[] = [];
  const flush = () => {
    if (run.length) {
      out.push(
        <span key={`t${out.length}`} className="min-w-0 truncate">
          {run.join("")}
        </span>,
      );
      run = [];
    }
  };
  React.Children.forEach(children, (c) => {
    if (typeof c === "string" || typeof c === "number") run.push(c);
    else {
      flush();
      if (c !== null && c !== undefined && typeof c !== "boolean") out.push(c);
    }
  });
  flush();
  return out;
}
