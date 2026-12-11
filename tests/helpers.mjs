/**
 * 测试公共工具：每个用例都通过真实 CLI（node quiz.mjs ...）跑，
 * 不直接 import 内部函数，保证测的是 agent 真正会用的那条路径。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** quiz.mjs 的绝对路径（测试文件在 tests/ 下） */
export const QUIZ = path.resolve(import.meta.dirname, '..', 'quiz.mjs');

/** 建一个临时目录，测试用的状态文件都放这里，不碰仓库 */
export function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-engine-test-'));
}

/**
 * 跑一次 CLI 并返回退出码与输出。
 * 注意：受限沙箱里子进程不能用管道 stdio（EPERM），所以把 stdout/stderr
 * 重定向到临时文件再读回；普通机器上这样跑同样没问题。
 */
export function run(args, options = {}) {
  const cwd = options.cwd ?? tmpDir();
  const tag = `qe-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  const outFile = path.join(os.tmpdir(), `${tag}.out`);
  const errFile = path.join(os.tmpdir(), `${tag}.err`);
  const outFd = fs.openSync(outFile, 'w');
  const errFd = fs.openSync(errFile, 'w');
  let status = 0;
  try {
    execFileSync(process.execPath, [QUIZ, ...args], {
      cwd,
      stdio: ['ignore', outFd, errFd],
    });
  } catch (err) {
    status = typeof err.status === 'number' ? err.status : 1;
  } finally {
    fs.closeSync(outFd);
    fs.closeSync(errFd);
  }
  const stdout = fs.readFileSync(outFile, 'utf8');
  const stderr = fs.readFileSync(errFile, 'utf8');
  fs.rmSync(outFile, { force: true });
  fs.rmSync(errFile, { force: true });
  return { status, stdout, stderr };
}

/** 跑一次 CLI 并解析 stdout 的 JSON，失败时把 stderr 带进异常方便定位 */
export function runJSON(args, options) {
  const result = run(args, options);
  if (result.status !== 0) {
    throw new Error(`命令失败（${args.join(' ')}，退出码 ${result.status}）：${result.stderr}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`stdout 不是合法 JSON（${args.join(' ')}）：${result.stdout.slice(0, 300)}`);
  }
}

/** 读状态文件 */
export function readState(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 本地日期 + n 天，和 CLI 里的 todayISO/addDays 对齐（用于断言 SM-2 到期日） */
export function todayPlus(days) {
  const now = new Date();
  const t = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + days * 86400000;
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 初始化一份状态，deck 可以给内置 id 或 deck 文件路径；返回 { dir, state } */
export function initState(deck = 'publishing-basic', extraArgs = []) {
  const dir = tmpDir();
  const state = path.join(dir, 'quiz.json');
  runJSON(['init', '--deck', deck, '--state', state, ...extraArgs]);
  return { dir, state };
}

/** 把一轮 JSON 写进临时文件，返回路径（避免命令行长度与转义问题） */
export function writeRound(dir, round) {
  const file = path.join(dir, `round-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.json`);
  fs.writeFileSync(file, JSON.stringify(round, null, 2), 'utf8');
  return file;
}

/** 录入一轮：直接给题目数组 */
export function recordRound(dir, state, questions) {
  const file = writeRound(dir, { questions });
  return runJSON(['record', '--state', state, '--round', file]);
}

/** 造一道单选题（默认答对：答案 B） */
export function question(overrides = {}) {
  return {
    stem: '默认题干：（ ）是出版活动的中心环节。',
    point: 'ch01-01',
    options: [
      { key: 'A', text: '复制' },
      { key: 'B', text: '编辑' },
    ],
    answer: ['B'],
    userAnswer: ['B'],
    explanation: '编辑工作在出版工作中处于中心位置；复制与发行以编辑成果为基础。',
    verified: true,
    ...overrides,
  };
}

/** 造 n 道全对的题；题干带轮次标记，避免跨轮撞到同一张错题卡 */
export function allCorrect(n, tag, point = 'ch01-01') {
  const list = [];
  for (let i = 1; i <= n; i += 1) {
    list.push(question({ stem: `[${tag}] 第 ${i} 题：（ ）是出版活动的中心环节。`, point }));
  }
  return list;
}

/** 极简 CSV 单行解析：够校验三列与引号转义用 */
export function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}
