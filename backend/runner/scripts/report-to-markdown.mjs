/**
 * 把 midscene 的 HTML 报告转成平台可渲染的产物：
 *
 *   node scripts/report-to-markdown.mjs <htmlPath> <outputDir>
 *
 * 输出目录里会得到：
 *   - report.md          Markdown 版本（旧前端 / 纯文本消费）
 *   - report.json        v2 结构化版本：用例 → 步骤 → 关键帧 / 执行明细
 *   - screenshots/*.jpeg 截图
 *
 * 平台在每次执行收尾入队，由 worker 的独立协程调用；也可以手动/批量回填。
 *
 * 写入顺序很重要：所有产物先写到 outputDir 旁边的临时目录，最后把
 * screenshots → report.md → report.json 依次 rename 到正式目录。
 * report.json 放最后，页面不会读到「JSON 指向还没落盘的截图」的半成品；
 * 进程中途被杀也只会留下旧版本或临时目录，不会污染正式产物。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { reportFileToMarkdown } from '@midscene/core';
import { buildReport } from './lib/report-v2.mjs';

function moveFile(source, target) {
  try {
    renameSync(source, target);
  } catch (error) {
    if (error?.code !== 'EXDEV') throw error;
    // 跨文件系统挂载时 rename 不可用，退回复制 + 删除
    copyFileSync(source, target);
    rmSync(source, { force: true });
  }
}

function publish(tmpDir, outputDir) {
  mkdirSync(outputDir, { recursive: true });

  const shotSrc = join(tmpDir, 'screenshots');
  if (existsSync(shotSrc)) {
    const shotDst = join(outputDir, 'screenshots');
    mkdirSync(shotDst, { recursive: true });
    for (const name of readdirSync(shotSrc)) {
      moveFile(join(shotSrc, name), join(shotDst, name));
    }
  }

  moveFile(join(tmpDir, 'report.md'), join(outputDir, 'report.md'));
  // 结构化 JSON 必须是最后一步：它存在即代表整份报告已经完整落盘
  moveFile(join(tmpDir, 'report.json'), join(outputDir, 'report.json'));
}

/**
 * 转录一份 HTML 报告。失败会抛异常，调用方负责重试；不会留下半份正式产物。
 * @param {string} htmlPath
 * @param {string} outputDir
 */
export async function transcribeReport(htmlPath, outputDir) {
  if (!htmlPath || !outputDir) {
    throw new Error('htmlPath and outputDir are required');
  }
  const tmpDir = `${outputDir}.tmp-${process.pid}-${Date.now()}`;
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    const result = await reportFileToMarkdown({ htmlPath, outputDir: tmpDir });
    const markdownFiles = result.markdownFiles ?? [];
    if (markdownFiles.length === 0) {
      throw new Error('no markdown generated');
    }

    const structured = buildReport(htmlPath, { kind: 'run', markdownDir: tmpDir });
    writeFileSync(
      join(tmpDir, 'report.json'),
      JSON.stringify(structured),
      'utf-8',
    );
    publish(tmpDir, outputDir);

    return {
      markdown: join(outputDir, 'report.md'),
      screenshots: (result.screenshotFiles ?? []).length,
      structured: join(outputDir, 'report.json'),
      cases: structured.stats.cases,
      steps: structured.stats.steps,
      keyframes: structured.stats.keyframes,
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const [htmlPath, outputDir] = process.argv.slice(2);
  if (!htmlPath || !outputDir) {
    console.error('usage: node scripts/report-to-markdown.mjs <htmlPath> <outputDir>');
    process.exit(2);
  }
  try {
    const result = await transcribeReport(htmlPath, outputDir);
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error?.stack || String(error));
    process.exit(1);
  }
}
