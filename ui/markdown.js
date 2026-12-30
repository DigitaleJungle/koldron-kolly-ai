// The little Markdown the AI answers with, as page elements. Text only ever becomes text: no HTML from an answer runs.

const INLINE = /\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<!\w)[*_](?=\S)(.+?)(?<=\S)[*_](?!\w)|`([^`]+)`|\[((?:[^[\]]|\[[^[\]]*\])+)\]\(([^)\s]+)\)/;

/** Text as a list of strings and `{ tag: "strong" | "em" | "code" | "a", href?, inside }`. */
export function inline(text) {
  const m = INLINE.exec(text);
  if (!m) return text ? [text] : [];
  const [all, strong, em, code, label, href] = m;
  const part = strong ? { tag: "strong", inside: inline(strong) } : em ? { tag: "em", inside: inline(em) } : code ? { tag: "code", inside: [code] } : { tag: "a", href, inside: inline(label) };
  return [...(m.index ? [text.slice(0, m.index)] : []), part, ...inline(text.slice(m.index + all.length))];
}

/** Blocks: `{ tag: "p" | "h3", inside }` and `{ tag: "ul" | "ol", items }`. Lists have one level. */
export function blocks(text) {
  const out = [];
  let open = null; // the block the next line can still belong to
  for (const line of text.split(/\r?\n/)) {
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) {
      if (open?.tag === "p") open = null; // a list goes on after an empty line
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) open = null; // a line between parts
    else if (heading) {
      out.push({ tag: "h3", inside: inline(heading[1]) });
      open = null;
    } else if (item) {
      const tag = item[1] ? "ul" : "ol";
      // Bullets under a numbered item stay in its list, so the numbers go on.
      if (open?.tag === "ol" && tag === "ul" && /^\s/.test(line)) open.items.at(-1).push("\n• ", ...inline(item[3]));
      else {
        if (open?.tag !== tag) out.push((open = { tag, items: [], ...(item[2] ? { start: Number(item[2]) } : {}) }));
        open.items.push(inline(item[3]));
      }
    } else if (open?.items && /^\s/.test(line)) open.items.at(-1).push("\n", ...inline(line.trim()));
    else if (open?.tag === "p") open.inside.push("\n", ...inline(line.trim()));
    else out.push((open = { tag: "p", inside: inline(line.trim()) }));
  }
  return out;
}

/** An answer as elements. `linkOf(href)`: a button's action for a link that opens something, or null: then only its text. */
export function render(text, linkOf) {
  const draw = (parts) =>
    parts.map((part) => {
      if (typeof part === "string") return document.createTextNode(part);
      const open = part.tag === "a" ? linkOf(part.href) : null;
      const node = document.createElement(part.tag === "a" ? (open ? "button" : "span") : part.tag);
      if (open) Object.assign(node, { type: "button", className: "entry", onclick: open });
      node.append(...draw(part.inside));
      return node;
    });
  return blocks(text).map((b) => {
    const node = document.createElement(b.tag);
    if (b.start > 1) node.start = b.start;
    for (const item of b.items ?? []) {
      const li = document.createElement("li");
      li.append(...draw(item));
      node.append(li);
    }
    node.append(...draw(b.inside ?? []));
    return node;
  });
}
