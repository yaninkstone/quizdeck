#!/usr/bin/env node
/**
 * exam-coach —— 出版专业资格考试刷题陪练 CLI
 *
 * 设计约束（MVP）：
 *   - 零第三方依赖，只用 node: 内置模块；
 *   - 纯本地，不联网，不写 UI，不做多用户；
 *   - 状态是一个 JSON 文件，跨会话、跨 agent 可继续。
 *
 * 命令：init / plan / record / stats / export / config / presets
 * 退出码：0 成功；1 运行错误；2 用法错误。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- 常量

/** 本文件所在目录：用来定位内置考点大纲 presets/ */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PRESET_DIR = path.join(HERE, 'presets');
const VERSION = '0.1.0';
const STATE_VERSION = 1;
/** 默认状态文件（相对当前工作目录） */
const DEFAULT_STATE_PATH = path.join('state', 'coach.json');
/** 默认题量基线 */
const DEFAULT_QUESTION_COUNT = 10;
/** 题量下限：再由满分往上递增，也不允许低于 1 */
const MIN_QUESTION_COUNT = 1;
/** 连续答对达到该次数，视为已掌握，移出错题本（但保留 SM-2 卡片） */
const MASTERED_REPETITIONS = 2;
/** 支持的考试类型：两个内置大纲 + 自定义 */
const EXAM_IDS = ['publishing-basic', 'publishing-practice', 'custom'];

const USAGE = `exam-coach ${VERSION} —— 出版专业资格考试刷题陪练（零依赖 · 纯本地）

用法：
  node coach.mjs init   --exam <publishing-basic|publishing-practice|custom> [--state <path>]
                        [--preset <file>] [--name <考试名>] [--baseline 10]
                        [--strict true|false] [--force]
  node coach.mjs plan   --state <path> [--limit 20]
  node coach.mjs record --state <path> --round <json | @file | file> [--allow-unverified]
  node coach.mjs stats  --state <path>
  node coach.mjs export --state <path> --format anki|markdown [--out <file>]
                        [--include-mastered] [--header]
  node coach.mjs config --state <path> [--strict true|false] [--questions <n>] [--baseline <n>]
  node coach.mjs presets

说明：
  --state    状态文件路径，默认 state/coach.json（相对当前目录）
  --round    一轮结果的 JSON；可以直接写 JSON、用 @文件 或直接给文件路径
  --out      export 的输出文件；省略时打印到标准输出
  --header   只在 anki 格式加表头（front,back,tags），默认不加以便 Anki 直接导入

退出码：0 成功；1 运行错误；2 用法错误
`;

// ---------------------------------------------------------------- 输出与错误

/** 打印错误并以指定退出码结束（用法错误 2，运行错误 1） */
function fail(message, code = 1) {
  process.stderr.write(`exam-coach: ${message}\n`);
  process.exit(code);
}

/** 把对象以 JSON 打到 stdout（agent 直接 parse） */
function printJSON(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** 保留两位小数，避免浮点尾巴（0.30000000000000004） */
function round2(n) {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------- 参数解析

/**
 * 极简参数解析：支持 --key value、--key=value、--flag，以及 -h / -v。
 * 返回 { flags, positionals }。子命令是第一个位置参数。
 */
function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      flags.version = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
        continue;
      }
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(arg);
  }
  return { flags, positionals };
}

/** 读取布尔型 flag：缺省返回 fallback，接受 true/false/1/0/yes/no */
function boolFlag(flags, key, fallback) {
  if (!(key in flags)) return fallback;
  const raw = String(flags[key]).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on'].includes(raw)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(raw)) return false;
  fail(`--${key} 只接受 true 或 false，收到：${flags[key]}`, 2);
}

/** 读取整数型 flag */
function intFlag(flags, key, fallback) {
  if (!(key in flags)) return fallback;
  const n = Number(flags[key]);
  if (!Number.isInteger(n)) fail(`--${key} 需要整数，收到：${flags[key]}`, 2);
  return n;
}

/** 状态文件路径：相对路径按当前工作目录解析 */
function resolveStatePath(flags) {
  return path.resolve(typeof flags.state === 'string' ? flags.state : DEFAULT_STATE_PATH);
}

// ---------------------------------------------------------------- 时间工具

const pad2 = (n) => String(n).padStart(2, '0');

/** 本地日期 YYYY-MM-DD（不用 toISOString，避免时区把日期推错一天） */
function todayISO(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseISODate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text));
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** 在 YYYY-MM-DD 上加减天数，返回 YYYY-MM-DD */
function addDays(iso, days) {
  const p = parseISODate(iso);
  if (!p) return iso;
  const t = Date.UTC(p.y, p.m - 1, p.d) + days * 86400000;
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** b - a，单位天（a、b 都是 YYYY-MM-DD） */
function dayDiff(b, a) {
  const p = parseISODate(a);
  const q = parseISODate(b);
  if (!p || !q) return 0;
  return Math.round((Date.UTC(q.y, q.m - 1, q.d) - Date.UTC(p.y, p.m - 1, p.d)) / 86400000);
}

/** FNV-1a 32 位哈希：用来给题干生成稳定的卡片 key，不依赖 crypto */
function fnv1a32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 题干归一化后的卡片 key：同一道题跨轮次必须落到同一张卡上 */
function questionKey(stem) {
  const normalized = String(stem).replace(/\s+/g, '').toLowerCase();
  return `q${fnv1a32(normalized).toString(16).padStart(8, '0')}`;
}

// ---------------------------------------------------------------- 文件读写

function readTextFile(file, label) {
  if (!fs.existsSync(file)) fail(`${label} 不存在：${file}`);
  try {
    // 去掉 Windows 记事本可能写进去的 BOM
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch (err) {
    return fail(`读不了 ${label}：${file}（${err.message}）`);
  }
}

function readJSONFile(file, label) {
  const text = readTextFile(file, label);
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(`${label} 不是合法 JSON：${file}（${err.message}）`);
  }
}

function writeJSONFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

// ---------------------------------------------------------------- 考点大纲

/** 内置大纲文件路径 */
function presetFileFor(examId) {
  return path.join(PRESET_DIR, `${examId}.json`);
}

/**
 * 读并校验一份考点大纲，拍平成 topics 列表。
 * 大纲格式：{ id, name, subject, chapters: [{ id, title, topics: [{ id, name, summary }] }] }
 */
function flattenPreset(raw, source) {
  if (!raw || typeof raw !== 'object') fail(`考点大纲格式不对（${source}）`);
  if (!Array.isArray(raw.chapters) || raw.chapters.length === 0) {
    fail(`考点大纲缺少 chapters（${source}）`);
  }
  const outline = [];
  const seen = new Set();
  raw.chapters.forEach((chapter, ci) => {
    const chapterId = String(chapter.id ?? `ch${pad2(ci + 1)}`);
    const chapterTitle = String(chapter.title ?? '').trim();
    if (!chapterTitle) fail(`考点大纲第 ${ci + 1} 章缺少 title（${source}）`);
    if (!Array.isArray(chapter.topics) || chapter.topics.length === 0) {
      fail(`考点大纲「${chapterTitle}」没有 topics（${source}）`);
    }
    chapter.topics.forEach((topic, ti) => {
      const id = String(topic.id ?? `${chapterId}-${pad2(ti + 1)}`).trim();
      const name = String(topic.name ?? '').trim();
      if (!id) fail(`考点大纲「${chapterTitle}」第 ${ti + 1} 个考点缺少 id（${source}）`);
      if (!name) fail(`考点大纲「${chapterTitle}」第 ${ti + 1} 个考点缺少 name（${source}）`);
      if (seen.has(id)) fail(`考点大纲里考点 id 重复：${id}（${source}）`);
      seen.add(id);
      outline.push({
        id,
        name,
        summary: String(topic.summary ?? '').trim(),
        chapter: chapterId,
        chapterTitle,
      });
    });
  });
  return {
    id: String(raw.id ?? '').trim(),
    name: String(raw.name ?? '').trim(),
    subject: String(raw.subject ?? '').trim(),
    outline,
  };
}

/** 读取一份考点大纲文件 */
function readPreset(file) {
  const raw = readJSONFile(path.resolve(file), '考点大纲');
  const preset = flattenPreset(raw, file);
  if (!preset.name) fail(`考点大纲缺少 name（${file}）`);
  return preset;
}

/** 按考试类型取大纲；custom 允许没有大纲（开放范围） */
function loadPresetFor(examId, flags) {
  if (examId === 'custom') {
    if (typeof flags.preset === 'string') {
      return { ...readPreset(flags.preset), source: path.resolve(flags.preset) };
    }
    return { id: 'custom', name: '', subject: '', outline: [], source: null };
  }
  const file = presetFileFor(examId);
  const preset = readPreset(file);
  return { ...preset, source: `presets/${examId}.json` };
}

// ---------------------------------------------------------------- 状态文件

/** 空考点统计 */
function emptyTopicStats() {
  return { attempts: 0, correct: 0, wrong: 0, lastSeenAt: null };
}

/** 新建状态对象 */
function newState({ examId, preset, baseline, strict }) {
  const now = new Date().toISOString();
  const topics = {};
  for (const topic of preset.outline) topics[topic.id] = emptyTopicStats();
  const examName = preset.name || '自定义考试（请在 --name 里写清科目）';
  return {
    schema: 'exam-coach/state',
    version: STATE_VERSION,
    createdAt: now,
    updatedAt: now,
    exam: {
      id: examId,
      name: examName,
      subject: preset.subject,
      presetSource: preset.source,
      // 有大纲就锁定范围（范围校验生效）；自定义且无大纲则为开放范围
      outlineLocked: preset.outline.length > 0,
    },
    settings: {
      baselineQuestions: baseline,
      currentQuestions: baseline,
      strictScoring: strict,
    },
    outline: preset.outline,
    topics,
    rounds: [],
    cards: {},
  };
}

/** 读取状态；缺字段的旧状态补默认值，版本不符直接拒绝 */
function loadState(statePath) {
  if (!fs.existsSync(statePath)) {
    fail(`状态文件不存在：${statePath}\n先运行：node coach.mjs init --exam <类型> --state ${statePath}`);
  }
  const state = readJSONFile(statePath, '状态文件');
  if (state.version !== STATE_VERSION) {
    fail(`状态文件版本是 ${state.version}，本工具只支持 ${STATE_VERSION}：${statePath}`);
  }
  state.topics ??= {};
  state.rounds ??= [];
  state.cards ??= {};
  state.outline ??= [];
  state.settings ??= {};
  state.settings.baselineQuestions ??= DEFAULT_QUESTION_COUNT;
  state.settings.currentQuestions ??= state.settings.baselineQuestions;
  state.settings.strictScoring ??= true;
  return state;
}

/** 写状态并更新 updatedAt */
function saveState(statePath, state) {
  state.updatedAt = new Date().toISOString();
  writeJSONFile(statePath, state);
}

// ---------------------------------------------------------------- 答案与得分

/** 去重、大写、排序后的选项 key 列表 */
function uniqUpperList(values) {
  const out = [];
  for (const value of values) {
    const s = String(value).trim().toUpperCase();
    if (s && !out.includes(s)) out.push(s);
  }
  return out.sort();
}

/**
 * 归一化答案：接受 ["A","B"]、"A"、"AB"、"A,B"、"A、B"。
 * 题干/答案里出现多字母选项（如 A1）时请用数组或分隔符，避免 "AB" 被拆成 A、B。
 */
function normalizeAnswerList(value) {
  if (value == null) return [];
  if (Array.isArray(value)) {
    const flat = [];
    for (const item of value) flat.push(...String(item).split(/[\s,，、;；/|]+/));
    return uniqUpperList(flat.filter(Boolean));
  }
  const raw = String(value).trim();
  if (!raw) return [];
  if (/^[A-Za-z]+$/.test(raw) && raw.length > 1) return uniqUpperList(raw.split(''));
  return uniqUpperList(raw.split(/[\s,，、;；/|]+/).filter(Boolean));
}

/** 归一化选项：接受 [{key,text}]、["A. 文本"]、{A:"文本"} 三种写法 */
function normalizeOptions(value) {
  if (value == null) return [];
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item && typeof item === 'object') {
          return {
            key: String(item.key ?? item.label ?? item.id ?? '').trim().toUpperCase(),
            text: String(item.text ?? item.value ?? item.content ?? '').trim(),
          };
        }
        const s = String(item).trim();
        const m = /^([A-Za-z])[.．、:：)）]\s*(.*)$/.exec(s) ?? /^([A-Za-z])\s+(.*)$/.exec(s);
        return m ? { key: m[1].toUpperCase(), text: m[2].trim() } : { key: '', text: s };
      })
      .filter((o) => o.text);
  }
  if (typeof value === 'object') {
    return Object.entries(value).map(([key, text]) => ({
      key: String(key).trim().toUpperCase(),
      text: String(text).trim(),
    }));
  }
  return [];
}

/**
 * 判一道题：strict 全对才得分（与正式考试一致，无部分分）；
 * 宽松模式按 (选对 - 选错) / 正确项数 给部分分，夹在 0~1。
 */
function scoreQuestion(question, strict) {
  const answer = new Set(question.answer);
  const user = new Set(question.userAnswer);
  const hit = [...user].filter((k) => answer.has(k)).length;
  const miss = [...answer].filter((k) => !user.has(k)).length;
  const extra = [...user].filter((k) => !answer.has(k)).length;
  const correct = miss === 0 && extra === 0;
  let score;
  if (strict) {
    score = correct ? 1 : 0;
  } else {
    const base = answer.size || 1;
    score = Math.max(0, Math.min(1, (hit - extra) / base));
  }
  return { correct, score: round2(score), hit, miss, extra };
}

/**
 * SM-2：quality 5 = 完全答对，2 = 答错（宽松模式的部分分不改变复习质量）。
 * 答错 → 间隔归 1 天、重复次数清零；答对 → 1 天、6 天、上次间隔 × 难度系数。
 */
function sm2Review(previous, quality, today) {
  const prev = previous ?? { ease: 2.5, interval: 0, repetitions: 0 };
  let { ease = 2.5, interval = 1, repetitions = 0 } = prev;
  if (quality >= 3) {
    if (repetitions === 0) interval = 1;
    else if (repetitions === 1) interval = 6;
    else interval = Math.max(1, Math.round(interval * ease));
    repetitions += 1;
  } else {
    repetitions = 0;
    interval = 1;
  }
  const delta = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  ease = Math.max(1.3, round2(ease + delta));
  return { ease, interval, repetitions, due: addDays(today, interval), lastReviewedAt: today, quality };
}

// ---------------------------------------------------------------- 考点范围校验

/**
 * 把题目里的 topic（考点 id 或考点名）解析成大纲条目。
 * 有大纲时严格校验：范围外的考点直接拒绝（协议第一条：范围锁定）。
 * 自定义且无大纲时是开放范围，允许新考点，记录时会补进大纲。
 */
function resolveTopicForRecord(state, raw) {
  const outline = state.outline ?? [];
  const wanted = String(raw).trim();
  if (outline.length === 0) {
    return {
      id: wanted,
      name: wanted,
      summary: '',
      chapter: 'custom',
      chapterTitle: '自定义范围',
      open: true,
    };
  }
  const byId = outline.find((t) => t.id === wanted);
  if (byId) return byId;
  const lower = wanted.toLowerCase();
  const byName =
    outline.find((t) => t.name === wanted) ?? outline.find((t) => t.name.toLowerCase() === lower);
  if (byName) return byName;
  const sample = outline.slice(0, 8).map((t) => t.id).join(' / ');
  fail(
    `考点「${wanted}」不在「${state.exam.name}」的考试范围内（范围锁定）。\n` +
      `大纲考点 id 示例：${sample} … 共 ${outline.length} 个，用 plan 查看全部。\n` +
      '协议要求：只出当前考试/科目范围内的题，范围外的题拒答。',
    2,
  );
}

// ---------------------------------------------------------------- 轮次输入

/** 解析 --round：JSON 字符串、@文件、或裸文件路径；也允许直接给题目数组 */
function parseRoundInput(raw) {
  const text = String(raw);
  let jsonText;
  if (text.startsWith('@')) {
    jsonText = readTextFile(path.resolve(text.slice(1)), '--round 文件');
  } else if (text.trimStart().startsWith('{') || text.trimStart().startsWith('[')) {
    jsonText = text;
  } else {
    jsonText = readTextFile(path.resolve(text), '--round 文件');
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    fail(`--round 不是合法 JSON：${err.message}`, 2);
  }
  if (Array.isArray(parsed)) parsed = { questions: parsed };
  if (!parsed || !Array.isArray(parsed.questions)) fail('--round JSON 需要 questions 数组', 2);
  return parsed;
}

/** 归一化并校验一道题；范围/解析失败直接退出 */
function normalizeQuestion(state, raw, index, opts) {
  const where = `第 ${index + 1} 题`;
  if (!raw || typeof raw !== 'object') fail(`${where} 不是对象`, 2);
  const stem = String(raw.stem ?? raw.question ?? raw.title ?? '').trim();
  if (!stem) fail(`${where} 缺少题干 stem`, 2);
  const topicRaw = String(raw.topic ?? raw.topicId ?? raw.tag ?? '').trim();
  if (!topicRaw) fail(`${where} 缺少考点 topic（写考点 id 或考点名）`, 2);
  const topic = resolveTopicForRecord(state, topicRaw);
  const answer = normalizeAnswerList(raw.answer ?? raw.correctAnswer ?? raw.correct);
  if (answer.length === 0) fail(`${where} 缺少正确答案 answer（如 ["A"]、["A","C"] 或 "AC"）`, 2);
  const userAnswer = normalizeAnswerList(raw.userAnswer ?? raw.userAnswerKeys ?? raw.selected ?? []);
  const options = normalizeOptions(raw.options ?? raw.choices);
  if (options.length > 0) {
    const keys = new Set(options.map((o) => o.key).filter(Boolean));
    const missing = answer.filter((k) => !keys.has(k));
    if (missing.length > 0) {
      fail(`${where} 的正确答案 ${missing.join('、')} 不在选项里（现有选项 ${[...keys].join('、')}）`, 2);
    }
  }
  if (raw.verified !== true && !opts.allowUnverified) {
    fail(
      `${where} 未通过双遍校验：verified 必须是 true。\n` +
        '协议要求：出题后先独立验算/查规章/算数，标记 verified: true 才能出给自己做；未验证的题不出。\n' +
        '确实要记录未验证的题，加 --allow-unverified。',
      2,
    );
  }
  return {
    key: questionKey(stem),
    id: raw.id != null ? String(raw.id) : null,
    stem,
    type: String(raw.type ?? (answer.length > 1 ? 'multiple' : 'single')).trim(),
    topic: topic.id,
    topicName: topic.name,
    topicMeta: topic, // 只在本次记录里用，不落盘（落盘时显式挑字段）
    options,
    answer,
    userAnswer,
    explanation: String(raw.explanation ?? raw.analysis ?? '').trim(),
    verified: raw.verified === true,
  };
}

// ---------------------------------------------------------------- 复习队列

/** 未掌握且到期的错题卡，按到期日升序 */
function dueReviewCards(state, today) {
  return Object.values(state.cards)
    .filter((card) => card.masteredAt == null && card.sm2?.due && card.sm2.due <= today)
    .sort((a, b) => a.sm2.due.localeCompare(b.sm2.due) || a.key.localeCompare(b.key));
}

/** 每张卡片的摘要（plan / stats 共用） */
function dueSummary(card, today) {
  return {
    key: card.key,
    topic: card.topic,
    topicName: card.topicName,
    stem: card.stem,
    due: card.sm2.due,
    overdueDays: Math.max(0, dayDiff(today, card.sm2.due)),
    interval: card.sm2.interval,
    repetitions: card.sm2.repetitions,
    wrongCount: card.wrongCount,
  };
}

// ---------------------------------------------------------------- 统计表

/** 大纲里每个考点的覆盖/薄弱情况（未见过的考点也列出来，attempts=0） */
function topicRows(state) {
  const rows = state.outline.map((topic) => {
    const stat = state.topics[topic.id] ?? emptyTopicStats();
    const attempts = stat.attempts ?? 0;
    const correct = stat.correct ?? 0;
    const wrong = stat.wrong ?? 0;
    return {
      topic: topic.id,
      name: topic.name,
      chapter: topic.chapter,
      chapterTitle: topic.chapterTitle,
      attempts,
      correct,
      wrong,
      errorRate: attempts ? round2(wrong / attempts) : 0,
      accuracy: attempts ? round2(correct / attempts) : 0,
      lastSeenAt: stat.lastSeenAt ?? null,
    };
  });
  return rows;
}

/** 薄弱度排序：错题率高的在前，同率比错题数，再按 id 稳定排序 */
function byWeakness(a, b) {
  return b.errorRate - a.errorRate || b.wrong - a.wrong || a.topic.localeCompare(b.topic);
}

// ---------------------------------------------------------------- 子命令：presets

function cmdPresets() {
  const items = EXAM_IDS.filter((id) => id !== 'custom').map((id) => {
    const file = presetFileFor(id);
    if (!fs.existsSync(file)) return { id, available: false, file };
    const preset = readPreset(file);
    return {
      id,
      available: true,
      name: preset.name,
      subject: preset.subject,
      chapters: new Set(preset.outline.map((t) => t.chapter)).size,
      topics: preset.outline.length,
      file: path.relative(process.cwd(), file).replaceAll('\\', '/'),
    };
  });
  printJSON({ presets: items });
}

// ---------------------------------------------------------------- 子命令：init

function cmdInit(flags) {
  const examId = flags.exam;
  if (!examId) fail('init 需要 --exam <publishing-basic|publishing-practice|custom>', 2);
  if (!EXAM_IDS.includes(String(examId))) {
    fail(`未知考试类型：${examId}；可选 ${EXAM_IDS.join(' / ')}`, 2);
  }
  const statePath = resolveStatePath(flags);
  if (fs.existsSync(statePath) && !boolFlag(flags, 'force', false)) {
    fail(`状态文件已存在：${statePath}\n确认要重建就加 --force（旧文件会被覆盖）`, 2);
  }

  const baseline = intFlag(flags, 'baseline', DEFAULT_QUESTION_COUNT);
  if (baseline < MIN_QUESTION_COUNT) fail(`--baseline 不能小于 ${MIN_QUESTION_COUNT}`, 2);
  const strict = boolFlag(flags, 'strict', true);

  const preset = loadPresetFor(String(examId), flags);
  if (typeof flags.name === 'string' && flags.name.trim()) preset.name = flags.name.trim();

  const state = newState({ examId: String(examId), preset, baseline, strict });
  saveState(statePath, state);
  printJSON({
    created: true,
    statePath,
    exam: state.exam,
    baselineQuestions: baseline,
    currentQuestions: baseline,
    strictScoring: strict,
    chapters: new Set(state.outline.map((t) => t.chapter)).size,
    topics: state.outline.length,
    next: `node coach.mjs plan --state ${flags.state ?? DEFAULT_STATE_PATH}`,
  });
}

// ---------------------------------------------------------------- 子命令：plan

/** 组装 plan 的 JSON（只读，不改状态） */
function buildPlan(state, statePath, flags) {
  const today = todayISO();
  const roundNumber = state.rounds.length + 1;
  const questionCount = state.settings.currentQuestions;
  const lastRound = state.rounds[state.rounds.length - 1] ?? null;
  const limit = Math.max(1, intFlag(flags, 'limit', 20));
  const strict = state.settings.strictScoring !== false;

  // 建议题量的来历，写清楚，agent 不用猜
  let questionCountReason;
  if (!lastRound) {
    questionCountReason = `还没有轮次记录，先用基线 ${state.settings.baselineQuestions} 道`;
  } else if (lastRound.fullMarks) {
    questionCountReason = `上一轮 ${lastRound.correctCount}/${lastRound.questionCount} 全对，题量 ${lastRound.questionCountBefore}→${lastRound.nextQuestionCount}`;
  } else {
    questionCountReason = `上一轮 ${lastRound.correctCount}/${lastRound.questionCount} 未满分，题量维持 ${questionCount}（不下降）`;
  }

  const rows = topicRows(state);
  const covered = rows.filter((r) => r.attempts > 0);
  const uncovered = rows.filter((r) => r.attempts === 0);
  const weak = rows.filter((r) => r.attempts > 0 && r.wrong > 0).sort(byWeakness);
  const due = dueReviewCards(state, today).slice(0, limit).map((c) => dueSummary(c, today));

  // 下一轮聚焦考点：到期错题 > 薄弱考点 > 未覆盖考点
  const focus = [];
  const seen = new Set();
  const addFocus = (topicId, why, priority) => {
    if (!topicId || seen.has(topicId)) return;
    const meta = state.outline.find((t) => t.id === topicId);
    seen.add(topicId);
    focus.push({
      topic: topicId,
      name: meta?.name ?? topicId,
      chapter: meta?.chapter ?? '',
      chapterTitle: meta?.chapterTitle ?? '',
      why,
      priority,
    });
  };
  for (const card of due) addFocus(card.topic, `错题到期复习（应复习日 ${card.due}）`, 1);
  for (const row of weak.slice(0, 5)) {
    addFocus(row.topic, `错题率 ${Math.round(row.errorRate * 100)}%（${row.wrong}/${row.attempts}）`, 2);
  }
  for (const row of uncovered) addFocus(row.topic, '尚未覆盖', 3);
  const focusCap = Math.max(3, Math.round(questionCount / 2));
  const focusTrimmed = focus.slice(0, focusCap);

  const stateArg = flags.state ?? DEFAULT_STATE_PATH;
  return {
    schema: 'exam-coach/plan',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    statePath,
    exam: {
      id: state.exam.id,
      name: state.exam.name,
      subject: state.exam.subject,
    },
    roundNumber,
    questionCount,
    questionCountReason,
    scoring: {
      strict,
      partialCredit: !strict,
      description: strict
        ? '严格模式：多选全对才得分（与正式考试一致，无部分分）'
        : '宽松模式：按 (选对-选错)/正确项数 给部分分',
    },
    scope: {
      exam: state.exam.id,
      locked: state.exam.outlineLocked === true,
      topicCount: rows.length,
      coveredCount: covered.length,
      focus: focusTrimmed,
      outOfScope: '拒答：只出当前考试/科目范围内的题',
    },
    coveredTopics: covered,
    uncoveredTopics: uncovered.map((r) => ({
      topic: r.topic,
      name: r.name,
      chapter: r.chapter,
      chapterTitle: r.chapterTitle,
    })),
    weakTopics: weak,
    dueReviews: due,
    protocol: {
      scopeLocked: state.exam.outlineLocked === true,
      requireVerified: true,
      explainEveryOption: true,
      noPartialCredit: strict,
      recordCommand: `node coach.mjs record --state ${stateArg} --round '<本轮结果.json>'`,
      exportCommand: `node coach.mjs export --state ${stateArg} --format anki --out state/wrongbook.csv`,
    },
  };
}

function cmdPlan(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  printJSON(buildPlan(state, statePath, flags));
}

// ---------------------------------------------------------------- 子命令：record

function cmdRecord(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  if (!flags.round) fail('record 需要 --round <json | @file | file>', 2);

  const input = parseRoundInput(flags.round);
  const allowUnverified = boolFlag(flags, 'allow-unverified', false);
  const questions = input.questions.map((q, i) =>
    normalizeQuestion(state, q, i, { allowUnverified }),
  );
  if (questions.length === 0) fail('这一轮没有任何题目', 2);

  const expectedRound = state.rounds.length + 1;
  if (input.round != null && Number(input.round) !== expectedRound) {
    fail(
      `--round 里的 round=${input.round} 与状态的下一轮 ${expectedRound} 不一致` +
        '（可能是同一轮记了两次；确认后删掉 round 字段再提交）',
      2,
    );
  }

  const strict = state.settings.strictScoring !== false;
  const today = todayISO();
  const recordedAt = new Date().toISOString();

  // 1) 判分
  for (const question of questions) question.result = scoreQuestion(question, strict);
  const questionCount = questions.length;
  const correctCount = questions.filter((q) => q.result.correct).length;
  const scoreSum = round2(questions.reduce((sum, q) => sum + q.result.score, 0));
  const fullMarks = correctCount === questionCount;

  // 2) 考点覆盖
  for (const question of questions) {
    const meta = question.topicMeta;
    if (!state.topics[meta.id]) state.topics[meta.id] = emptyTopicStats();
    if (!state.outline.some((t) => t.id === meta.id)) {
      // 自定义开放范围：新考点补进大纲，plan / export 才能按章节分组
      state.outline.push({
        id: meta.id,
        name: meta.name,
        summary: meta.summary ?? '',
        chapter: meta.chapter,
        chapterTitle: meta.chapterTitle,
      });
    }
    const stat = state.topics[meta.id];
    stat.attempts += 1;
    if (question.result.correct) stat.correct += 1;
    else stat.wrong += 1;
    stat.lastSeenAt = today;
  }

  // 3) 错题本 + SM-2 复习日期
  const touched = { created: [], updated: [], mastered: [] };
  for (const question of questions) {
    const existing = state.cards[question.key];
    if (question.result.correct) {
      // 从来没错的题答对：不建卡片，别把错题本撑大
      if (!existing || existing.masteredAt != null) continue;
      existing.correctCount += 1;
      existing.lastSeenAt = today;
      existing.lastUserAnswer = question.userAnswer;
      existing.sm2 = sm2Review(existing.sm2, 5, today);
      if (existing.sm2.repetitions >= MASTERED_REPETITIONS) {
        existing.masteredAt = today;
        touched.mastered.push(question.key);
      }
      touched.updated.push(question.key);
      continue;
    }
    const card = existing ?? {
      key: question.key,
      questionId: question.id,
      topic: question.topic,
      topicName: question.topicName,
      stem: question.stem,
      type: question.type,
      options: question.options,
      answer: question.answer,
      explanation: question.explanation,
      wrongCount: 0,
      correctCount: 0,
      firstWrongAt: today,
      lastSeenAt: today,
      lastUserAnswer: [],
      sm2: null,
      masteredAt: null,
    };
    // 每次记录都以最新版本刷新题面，agent 改过解析也能同步
    card.questionId = question.id ?? card.questionId;
    card.topic = question.topic;
    card.topicName = question.topicName;
    card.stem = question.stem;
    card.type = question.type;
    card.options = question.options;
    card.answer = question.answer;
    if (question.explanation) card.explanation = question.explanation;
    card.wrongCount += 1;
    card.lastSeenAt = today;
    card.lastUserAnswer = question.userAnswer;
    card.sm2 = sm2Review(card.sm2, 2, today);
    card.masteredAt = null; // 再错一次，重新回到错题本
    state.cards[question.key] = card;
    if (existing) touched.updated.push(question.key);
    else touched.created.push(question.key);
  }

  // 4) 题量：满分 +1；否则不变；不低于 1，不设上限
  const questionCountBefore = state.settings.currentQuestions;
  const nextQuestionCount = Math.max(
    MIN_QUESTION_COUNT,
    fullMarks ? questionCountBefore + 1 : questionCountBefore,
  );
  state.settings.currentQuestions = nextQuestionCount;

  // 5) 轮次历史
  const roundEntry = {
    number: expectedRound,
    startedAt: input.startedAt != null ? String(input.startedAt) : null,
    recordedAt,
    note: input.note != null ? String(input.note) : '',
    questionCount,
    correctCount,
    scoreSum,
    accuracy: round2(correctCount / questionCount),
    strictScoring: strict,
    fullMarks,
    questionCountBefore,
    nextQuestionCount,
    topics: [...new Set(questions.map((q) => q.topic))],
    questions: questions.map((q) => ({
      key: q.key,
      id: q.id,
      stem: q.stem,
      type: q.type,
      topic: q.topic,
      topicName: q.topicName,
      options: q.options,
      answer: q.answer,
      userAnswer: q.userAnswer,
      correct: q.result.correct,
      score: q.result.score,
      miss: q.result.miss,
      extra: q.result.extra,
      explanation: q.explanation,
      verified: q.verified,
    })),
  };
  state.rounds.push(roundEntry);
  saveState(statePath, state);

  const openCards = Object.values(state.cards).filter((c) => c.masteredAt == null);
  printJSON({
    schema: 'exam-coach/record',
    recorded: true,
    statePath,
    round: expectedRound,
    questionCount,
    correctCount,
    scoreSum,
    accuracy: roundEntry.accuracy,
    strictScoring: strict,
    fullMarks,
    questionCountChange: {
      previous: questionCountBefore,
      next: nextQuestionCount,
      reason: fullMarks
        ? '本轮满分，题量 +1'
        : '本轮未满分，题量不变（单向递增，不下降）',
    },
    wrongBook: {
      created: touched.created,
      updated: [...new Set(touched.updated)],
      mastered: touched.mastered,
      openCount: openCards.length,
    },
    dueReviewsNow: dueReviewCards(state, today).slice(0, 5).map((c) => dueSummary(c, today)),
    next: `node coach.mjs plan --state ${flags.state ?? DEFAULT_STATE_PATH}`,
  });
}

// ---------------------------------------------------------------- 子命令：stats

function cmdStats(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  const today = todayISO();
  const rows = topicRows(state).sort(byWeakness);
  const totalQuestions = state.rounds.reduce((sum, r) => sum + r.questionCount, 0);
  const totalCorrect = state.rounds.reduce((sum, r) => sum + r.correctCount, 0);
  const totalScore = round2(state.rounds.reduce((sum, r) => sum + (r.scoreSum ?? r.correctCount), 0));
  const cards = Object.values(state.cards);
  const strict = state.settings.strictScoring !== false;

  printJSON({
    schema: 'exam-coach/stats',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    statePath,
    exam: { id: state.exam.id, name: state.exam.name, subject: state.exam.subject },
    strictScoring: strict,
    questionCount: state.settings.currentQuestions,
    rounds: state.rounds.length,
    questions: totalQuestions,
    correct: totalCorrect,
    accuracy: totalQuestions ? round2(totalCorrect / totalQuestions) : 0,
    scoreRate: totalQuestions ? round2(totalScore / totalQuestions) : 0,
    wrongBook: {
      total: cards.length,
      open: cards.filter((c) => c.masteredAt == null).length,
      mastered: cards.filter((c) => c.masteredAt != null).length,
      due: dueReviewCards(state, today).length,
    },
    topics: rows,
    recentRounds: state.rounds.slice(-5).map((r) => ({
      number: r.number,
      recordedAt: r.recordedAt,
      questionCount: r.questionCount,
      correctCount: r.correctCount,
      accuracy: r.accuracy,
      fullMarks: r.fullMarks,
      nextQuestionCount: r.nextQuestionCount,
    })),
  });
}

// ---------------------------------------------------------------- 子命令：export

/** 导出时的排序：按大纲章节顺序，再按卡片 key */
function cardComparator(state) {
  const order = new Map(state.outline.map((topic, index) => [topic.id, index]));
  return (a, b) =>
    (order.get(a.topic) ?? 1e9) - (order.get(b.topic) ?? 1e9) || a.key.localeCompare(b.key);
}

/** Anki 字段：换行转 <br>（Anki 默认按 HTML 渲染），避免多行 CSV 字段 */
function ankiField(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br>')
    .trim();
}

/** RFC 4180 风格转义：包含逗号、引号、换行时加引号 */
function csvCell(value) {
  const s = String(value ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 选项拼成一段可读文本 */
function optionLines(card) {
  return (card.options ?? []).map((option) => `${option.key}. ${option.text}`);
}

function renderAnki(state, cards, withHeader) {
  const lines = [];
  if (withHeader) lines.push(['front', 'back', 'tags'].join(','));
  for (const card of cards) {
    const options = optionLines(card);
    const front = ankiField(
      options.length ? `${card.stem}\n\n${options.join('\n')}` : card.stem,
    );
    const backParts = [`正确答案：${card.answer.join('')}`];
    if (card.lastUserAnswer && card.lastUserAnswer.length) {
      backParts.push(`你的答案：${card.lastUserAnswer.join('')}`);
    }
    if (card.explanation) backParts.push('', `解析：${card.explanation}`);
    backParts.push('', `复习日期：${card.sm2?.due ?? ''}（错 ${card.wrongCount} 次）`);
    const back = ankiField(backParts.join('\n'));
    const tags = ['exam-coach', state.exam.id, `topic::${card.topic}`].join(' ');
    lines.push([front, back, tags].map(csvCell).join(','));
  }
  return lines.length ? `${lines.join('\r\n')}\r\n` : '';
}

function renderMarkdown(state, cards, meta) {
  const lines = [];
  lines.push(`# 错题本 · ${state.exam.name}`, '');
  lines.push(`- 考试类型：\`${state.exam.id}\``);
  lines.push(`- 导出时间：${new Date().toISOString()}`);
  lines.push(`- 导出条目：${cards.length} 道${meta.includeMastered ? '（含已掌握）' : '（只含未掌握）'}`);
  lines.push('');

  if (cards.length === 0) {
    lines.push('（错题本为空）', '');
    return lines.join('\n');
  }

  const groups = new Map();
  for (const card of cards) {
    if (!groups.has(card.topic)) groups.set(card.topic, []);
    groups.get(card.topic).push(card);
  }

  // 按大纲顺序分组；大纲里没有的卡片（自定义范围）放最后
  const order = [...state.outline];
  const knownTopics = new Set(state.outline.map((t) => t.id));
  for (const topicId of groups.keys()) {
    if (!knownTopics.has(topicId)) {
      order.push({ id: topicId, name: topicId, chapterTitle: '范围外/自定义考点' });
    }
  }

  for (const topic of order) {
    const list = groups.get(topic.id);
    if (!list || list.length === 0) continue;
    lines.push(`## ${topic.chapterTitle} · ${topic.name}（${list.length} 道）`, '');
    list.forEach((card, index) => {
      lines.push(`### ${index + 1}. \`${card.key}\``, '');
      lines.push(`**题干**：${card.stem}`, '');
      const options = optionLines(card);
      if (options.length) {
        for (const option of options) lines.push(`- ${option}`);
        lines.push('');
      }
      lines.push(`**正确答案**：${card.answer.join('')} ｜ **你的答案**：${(card.lastUserAnswer ?? []).join('') || '（未答）'}`, '');
      if (card.explanation) lines.push(`**解析**：${card.explanation}`, '');
      lines.push(
        `**复习**：应复习日 ${card.sm2?.due ?? '—'}（错 ${card.wrongCount} 次，已连续答对 ${card.sm2?.repetitions ?? 0} 次）`,
        '',
      );
      lines.push('---', '');
    });
  }
  return lines.join('\n');
}

function cmdExport(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  const format = String(flags.format ?? '').trim().toLowerCase();
  if (!['anki', 'markdown'].includes(format)) {
    fail('export 需要 --format anki 或 --format markdown', 2);
  }
  const includeMastered = boolFlag(flags, 'include-mastered', false);
  const cards = Object.values(state.cards)
    .filter((card) => includeMastered || card.masteredAt == null)
    .sort(cardComparator(state));

  const text =
    format === 'anki'
      ? renderAnki(state, cards, boolFlag(flags, 'header', false))
      : renderMarkdown(state, cards, { includeMastered });

  if (typeof flags.out === 'string' && flags.out.trim()) {
    const out = path.resolve(flags.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text, 'utf8');
    printJSON({
      schema: 'exam-coach/export',
      exported: true,
      format,
      out,
      cards: cards.length,
      bytes: Buffer.byteLength(text, 'utf8'),
      includeMastered,
    });
    return;
  }
  // 没给 --out 就打到标准输出，方便管道
  process.stdout.write(text);
}

// ---------------------------------------------------------------- 子命令：config

function cmdConfig(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  const changes = {};

  if ('strict' in flags) {
    state.settings.strictScoring = boolFlag(flags, 'strict', true);
    changes.strictScoring = state.settings.strictScoring;
  }
  if ('questions' in flags) {
    const n = intFlag(flags, 'questions', state.settings.currentQuestions);
    if (n < MIN_QUESTION_COUNT) fail(`--questions 不能小于 ${MIN_QUESTION_COUNT}`, 2);
    state.settings.currentQuestions = n;
    changes.currentQuestions = n;
  }
  if ('baseline' in flags) {
    const n = intFlag(flags, 'baseline', state.settings.baselineQuestions);
    if (n < MIN_QUESTION_COUNT) fail(`--baseline 不能小于 ${MIN_QUESTION_COUNT}`, 2);
    state.settings.baselineQuestions = n;
    changes.baselineQuestions = n;
  }
  if (Object.keys(changes).length === 0) {
    fail('config 需要至少一个参数：--strict / --questions / --baseline', 2);
  }

  saveState(statePath, state);
  printJSON({ schema: 'exam-coach/config', updated: true, statePath, settings: state.settings, changes });
}

// ---------------------------------------------------------------- 入口

function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  if (flags.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (flags.help || positionals.length === 0) {
    process.stdout.write(USAGE);
    return;
  }
  const command = positionals[0];
  switch (command) {
    case 'init':
      cmdInit(flags);
      break;
    case 'plan':
      cmdPlan(flags);
      break;
    case 'record':
      cmdRecord(flags);
      break;
    case 'stats':
      cmdStats(flags);
      break;
    case 'export':
      cmdExport(flags);
      break;
    case 'config':
      cmdConfig(flags);
      break;
    case 'presets':
      cmdPresets();
      break;
    default:
      fail(`未知子命令：${command}\n\n${USAGE}`, 2);
  }
}

main();
