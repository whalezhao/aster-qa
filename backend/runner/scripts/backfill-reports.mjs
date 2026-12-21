/**
 * 批量回填 v2 结构化报告（report.json）。
 *
 * 历史上有些 run 的 HTML 报告还在，但收尾转录被超时/重启打断，只留下 report.md。
 * 这个脚本扫描 .runs 目录，对缺失/损坏 report.json 的 run 重新执行转录。
 * 和线上 worker 用的是同一个 transcribeReport（原子写入、产物完整）。
 *
 * 用法：
 *   node scripts/backfill-reports.mjs                     # 扫描默认 .runs
 *   node scripts/backfill-reports.mjs --dry-run           # 只列出要处理的 run
 *   node scripts/backfill-reports.mjs --run <uuid>        # 只处理指定 run（可重复）
 *   node scripts/backfill-reports.mjs --runs-dir /path    # 指定产物目录
 *   node scripts/backfill-reports.mjs --force             # 已有 JSON 也重建
 *   node scripts/backfill-reports.mjs --limit 5
 *
 * 一条 run 可能有多个报告（调试/重试），取最新的一份。
 */
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { transcribeReport } from './report-to-markdown.mjs';

function parseArgs(argv) {
  const options = {
    runsDir: process.env.RUNNER_DIR
      ? join(resolve(process.env.RUNNER_DIR), '.runs')
      : resolve('.runs'),
    runs: [],
    force: false,
    dryRun: false,
    limit: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--runs-dir') options.runsDir = resolve(argv[++i]);
    else if (arg === '--run') options.runs.push(argv[++i]);
    else if (arg === '--force') options.force = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--limit') options.limit = Number(argv[++i]) || null;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function isV2(path) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf-8'));
    return data && typeof data === 'object' && data.version === 2;
  } catch {
    return false;
  }
}

function latestReportHtml(runDir) {
  const reportRoot = join(runDir, 'midscene_run', 'report');
  if (!existsSync(reportRoot)) return null;

  const candidates = [];
  for (const name of readdirSync(reportRoot)) {
    const entry = join(reportRoot, name);
    let stat;
    try {
      stat = statSync(entry);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      const index = join(entry, 'index.html');
      if (existsSync(index)) candidates.push(index);
    } else if (name.endsWith('.html')) {
      candidates.push(entry);
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);
  return candidates[0];
}

function reportRuns(options) {
  if (!existsSync(options.runsDir)) {
    throw new Error(`runs dir not found: ${options.runsDir}`);
  }
  const dirs = options.runs.length
    ? options.runs.map((id) => join(options.runsDir, id))
    : readdirSync(options.runsDir)
        .filter((name) => /^[0-9a-f-]{36}$/i.test(name))
        .map((name) => join(options.runsDir, name))
        .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);

  const targets = [];
  for (const runDir of dirs) {
    if (!existsSync(runDir)) continue;
    const htmlPath = latestReportHtml(runDir);
    if (!htmlPath) continue;
    const markdownDir = join(dirname(htmlPath), 'markdown');
    const jsonPath = join(markdownDir, 'report.json');
    if (!options.force && isV2(jsonPath)) continue;
    targets.push({ runId: basename(runDir), htmlPath, markdownDir, jsonPath });
    if (options.limit && targets.length >= options.limit) break;
  }
  return targets;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const targets = reportRuns(options);
  console.log(
    JSON.stringify({
      runsDir: options.runsDir,
      force: options.force,
      dryRun: options.dryRun,
      pending: targets.length,
    }),
  );

  let ok = 0;
  const failures = [];
  let index = 0;
  for (const target of targets) {
    index += 1;
    console.log(`[${index}/${targets.length}] ${target.runId}`);
    if (options.dryRun) {
      console.log(`  would transcribe ${target.htmlPath} -> ${target.markdownDir}`);
      continue;
    }
    try {
      const result = await transcribeReport(target.htmlPath, target.markdownDir);
      ok += 1;
      console.log(
        `  ok cases=${result.cases} steps=${result.steps} keyframes=${result.keyframes}`,
      );
    } catch (error) {
      failures.push({ runId: target.runId, error: String(error?.stack || error) });
      console.error(`  failed: ${error?.message || error}`);
    }
  }

  console.log(
    JSON.stringify({
      total: targets.length,
      ok,
      failed: failures.length,
      failures,
    }),
  );
  if (failures.length > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error?.stack || String(error));
  process.exit(1);
});
