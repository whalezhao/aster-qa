/**
 * Markdown 回退报告的切段工具。
 *
 * midscene 转出来的报告 Markdown 是「按执行段平铺」的，一份大报告可能有几十个
 * 一级标题、上百张截图；整篇直接交给 XMarkdown 渲染会得到几十万像素的长页面。
 * 这里按一级标题切成若干段，报告页据此折叠展示，默认只展开第一段。
 *
 * 只认代码围栏外的 `# ` 行，避免把 JSON 日志里的 `#` 当成标题。
 */

export interface MarkdownSection {
  key: string;
  title: string;
  body: string;
}

export interface SplitMarkdown {
  intro: string;
  sections: MarkdownSection[];
}

const FENCE = /^\s*(```|~~~)/;
const H1 = /^#\s+(.*)$/;

export function splitMarkdownSections(markdown: string): SplitMarkdown {
  const lines = markdown.split('\n');
  const intro: string[] = [];
  const sections: MarkdownSection[] = [];
  let title: string | null = null;
  let body: string[] = [];
  let inFence = false;

  const flush = () => {
    if (title === null) return;
    sections.push({
      key: `section-${sections.length}`,
      title: title || `Section ${sections.length + 1}`,
      body: body.join('\n').trim(),
    });
  };

  for (const line of lines) {
    const fence = FENCE.test(line);
    if (fence) inFence = !inFence;
    const heading = !inFence && !fence ? line.match(H1) : null;
    if (heading) {
      flush();
      title = heading[1].trim() || `Section ${sections.length + 1}`;
      body = [];
      continue;
    }
    if (title === null) intro.push(line);
    else body.push(line);
  }
  flush();

  return { intro: intro.join('\n').trim(), sections };
}