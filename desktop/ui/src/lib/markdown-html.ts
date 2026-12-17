// plan-exempt — plans/261216-rich-view-html/plan.md (Phase 1, T1 to T4). living-docs-exempt — see the plan; the Rich view of a note is documented in docs/features/desktop/standalone-desktop-app.
//
// The Rich view of a note is a small Markdown reader. It does not understand HTML and must never make HTML into elements (a note can come from somebody else's repository). A line that holds an HTML tag
// is shown with the tags taken out and the text kept (the `alt` of an image counts as text); a line that was only tags disappears. Code, in a fenced block or between backticks, stays exactly as typed,
// and so does prose that only looks like a tag (`List<String>`, `a < b`): only the names of real HTML tags are taken out.

const TAGS = [
  'a', 'abbr', 'audio', 'b', 'blockquote', 'br', 'button', 'center', 'cite', 'code', 'details', 'div', 'em', 'figcaption', 'figure', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'iframe', 'img', 'kbd', 'li', 'ol', 'p', 'picture',
  'pre', 'q', 's', 'samp', 'script', 'small', 'source', 'span', 'strike', 'strong', 'style', 'sub', 'summary', 'sup', 'svg', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'video',
];
const TAG = new RegExp(`<\\/?(?:${TAGS.join('|')})(?:\\s[^<>]*)?\\/?>`, 'i');
const TAG_G = new RegExp(TAG.source, 'gi');
const IMG_G = /<img\b[^<>]*>/gi;
const ALT = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const COMMENT_G = /<!--[\s\S]*?-->/g;
const CODE_SPAN = /(`[^`]*`)/;

const isFence = (line: string): boolean => line.trim().startsWith('```');

/** The parts of a line outside backticks (even indexes) and the code spans (odd indexes). */
const split = (line: string): string[] => line.split(CODE_SPAN);

/** True when the line, outside its code spans, holds an HTML tag or comment. */
export function hasHtml(line: string): boolean {
  return split(line).some((part, i) => i % 2 === 0 && (TAG.test(part) || part.includes('<!--')));
}

/** The line with the tags taken out and the text kept; code spans untouched. */
export function stripHtml(line: string): string {
  // plan-exempt — plans/261217-codeql-striphtml/plan.md (Phase 1, T2): the comment removal loops around the replace itself (the form CodeQL recognises); the outer loop stays for a comment or a tag that forms after the tags are removed.
  const removeComments = (s: string): string => {
    let cur = s;
    for (let prev: string | null = null; prev !== cur;) { prev = cur; cur = cur.replace(COMMENT_G, ''); }
    return cur;
  };
  const once = (part: string): string => removeComments(part)
    .replace(IMG_G, (img) => { const m = ALT.exec(img); return m ? (m[1] ?? m[2] ?? '') : ''; })
    .replace(TAG_G, '')
    .replace(/\s{2,}/g, ' ');
  const out = split(line).map((part, i) => {
    if (i % 2 === 1) return part;
    let cur = part;
    for (let pass = 0; pass < 20; pass += 1) { const next = once(cur); if (next === cur) break; cur = next; }
    return cur;
  });
  return out.join('').trim();
}

/** The body with every line that holds HTML cleaned, and the lines that were only tags dropped. Fenced code blocks and lines with no tag are returned exactly as they were. */
export function cleanBody(body: string): string {
  let inFence = false;
  const kept: string[] = [];
  for (const line of body.split('\n')) {
    if (isFence(line)) { inFence = !inFence; kept.push(line); continue; }
    if (inFence || !hasHtml(line)) { kept.push(line); continue; }
    const text = stripHtml(line);
    if (text !== '') kept.push(text);
  }
  return kept.join('\n');
}

/** True when more than half of the non-empty lines outside code hold HTML: such a note reads better as Raw. */
export function isMostlyHtml(body: string): boolean {
  let inFence = false;
  let lines = 0;
  let html = 0;
  for (const line of body.split('\n')) {
    if (isFence(line)) { inFence = !inFence; continue; }
    if (inFence || line.trim() === '') continue;
    lines += 1;
    if (hasHtml(line)) html += 1;
  }
  return lines > 0 && html * 2 > lines;
}
