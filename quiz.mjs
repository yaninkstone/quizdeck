#!/usr/bin/env node
/**
 * quiz-engine —— 通用出题/陪练引擎 CLI
 *
 * 输入一份 deck（题卡）：主题 + section/point 列表 + 难度 + 题型；
 * 输出可批改、可追踪、可导出的题目轮次。
 * 任何考试/课程/培训都能套用，学科内容只放在 deck 里。
 *
 * 约束（MVP）：零第三方依赖（只用 node: 内置模块）、纯本地、不联网、无 UI、不做多用户。
 *
 * 命令：init / plan / check / record / stats / export / render / config / decks
 * 退出码：0 成功；1 运行错误；2 用法错误或校验不通过。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- 常量

/** 本文件所在目录：用来定位内置 decks/ */
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DECK_DIR = path.join(HERE, 'decks');
const VERSION = '0.3.0';
const STATE_VERSION = 1;
/** 默认状态文件（相对当前工作目录） */
const DEFAULT_STATE_PATH = path.join('state', 'quiz.json');
/** 默认题量基线 */
const DEFAULT_QUESTION_COUNT = 10;
/** 题量下限：再由满分往上递增，也不允许低于 1 */
const MIN_QUESTION_COUNT = 1;
/** 连续答对达到该次数，视为已掌握，移出错题本（但保留 SM-2 卡片） */
const MASTERED_REPETITIONS = 2;
/** deck 没写题型时的默认值 */
const DEFAULT_QUESTION_TYPES = ['single', 'multiple'];

const USAGE = `quiz-engine ${VERSION} —— 通用出题/陪练引擎（零依赖 · 纯本地）

用法：
  node quiz.mjs init   --deck <deck.json|内置 deck id> [--state <path>] [--baseline 10]
                       [--strict true|false] [--force]
  node quiz.mjs plan   --state <path> [--limit 20]
  node quiz.mjs check  --state <path> --round <json | @file | file>
  node quiz.mjs record --state <path> --round <json | @file | file>
  node quiz.mjs stats  --state <path>
  node quiz.mjs export --state <path> --format anki|markdown [--out <file>]
                       [--include-mastered] [--header]
  node quiz.mjs render --state <path> --round <json | @file | file>
                       [--format paper|report] [--plain] [--out <file>]
                       [--round-number N]
  node quiz.mjs config --state <path> [--strict true|false] [--questions <n>]
                       [--baseline <n>] [--types single,multiple]
  node quiz.mjs decks  [--dir <目录>]

说明：
  --deck    deck 文件路径；也可以直接写 decks/ 里的 id（如 publishing-basic）
  --state   状态文件，默认 state/quiz.json（相对当前目录）
  --round   一轮结果的 JSON；可以直接写 JSON、用 @文件 或直接给文件路径
  --format  export 用 anki|markdown；render 用 paper（学生卷，默认）或 report（批改报告）
  --plain   render 输出纯文本版，不写 Markdown 标记
  --round-number  render 覆盖轮次编号（默认：paper 取下一轮，report 取当前轮）
  --out     export / render 的输出文件；省略时打印到标准输出
  --header  只给 anki 格式加 front,back,tags 表头（默认不加以便 Anki 直接导入）

退出码：0 成功；1 运行错误；2 用法错误或校验不通过
`;

// ---------------------------------------------------------------- 输出与错误

/** 打印错误并以指定退出码结束（用法/校验错误 2，运行错误 1） */
function fail(message, code = 1) {
  process.stderr.write(`quiz-engine: ${message}\n`);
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

/** FNV-1a 32 位哈希：给题干生成稳定的卡片 key，不依赖 crypto */
function fnv1a32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 题干归一化后的卡片 key：同一道题跨轮次落到同一张卡上 */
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

/** 相对当前目录的展示路径，统一成正斜杠 */
function displayPath(file) {
  return path.relative(process.cwd(), file).replaceAll('\\', '/') || file;
}

// ---------------------------------------------------------------- deck

/** 把内置 deck id 或文件路径解析成绝对路径 */
function resolveDeckPath(value) {
  const text = String(value).trim();
  const candidates = [path.resolve(text)];
  if (!/\.json$/i.test(text)) candidates.push(path.join(DECK_DIR, `${text}.json`));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  fail(
    `找不到 deck：${text}\n` +
      `内置 deck 用 node quiz.mjs decks 查看；自定义 deck 给 .json 文件路径。`,
    1,
  );
}

/**
 * 读并校验一份 deck，拍平成 sections 与 points 两份结构。
 * deck 格式：
 *   { id, title, subject, level, description, questionTypes,
 *     sections: [{ id, title, points: [{ id, name, summary }] }] }
 */
function flattenDeck(raw, source) {
  if (!raw || typeof raw !== 'object') fail(`deck 格式不对（${source}）`);
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) {
    fail(`deck 缺少 sections（${source}）`);
  }
  const sectionIds = new Set();
  const pointIds = new Set();
  const sections = [];
  const points = [];
  raw.sections.forEach((section, si) => {
    const sectionId = String(section?.id ?? `s${pad2(si + 1)}`).trim();
    const sectionTitle = String(section?.title ?? '').trim();
    if (!sectionId) fail(`deck 第 ${si + 1} 个 section 缺少 id（${source}）`);
    if (!sectionTitle) fail(`deck 第 ${si + 1} 个 section 缺少 title（${source}）`);
    if (sectionIds.has(sectionId)) fail(`deck 里 section id 重复：${sectionId}（${source}）`);
    sectionIds.add(sectionId);
    if (!Array.isArray(section.points) || section.points.length === 0) {
      fail(`deck 的 section「${sectionTitle}」没有 points（${source}）`);
    }
    const sectionPoints = [];
    section.points.forEach((point, pi) => {
      const pointId = String(point?.id ?? `${sectionId}-p${pad2(pi + 1)}`).trim();
      const pointName = String(point?.name ?? '').trim();
      if (!pointId) fail(`section「${sectionTitle}」第 ${pi + 1} 个 point 缺少 id（${source}）`);
      if (!pointName) fail(`section「${sectionTitle}」第 ${pi + 1} 个 point 缺少 name（${source}）`);
      if (pointIds.has(pointId)) fail(`deck 里 point id 重复：${pointId}（${source}）`);
      pointIds.add(pointId);
      const item = {
        id: pointId,
        name: pointName,
        summary: String(point.summary ?? '').trim(),
        section: sectionId,
        sectionTitle,
      };
      sectionPoints.push({ id: pointId, name: pointName, summary: item.summary });
      points.push(item);
    });
    sections.push({ id: sectionId, title: sectionTitle, points: sectionPoints });
  });

  const types = Array.isArray(raw.questionTypes)
    ? raw.questionTypes.map((t) => String(t).trim()).filter(Boolean)
    : [];
  return {
    id: String(raw.id ?? '').trim() || 'deck',
    title: String(raw.title ?? '').trim(),
    subject: String(raw.subject ?? '').trim(),
    level: String(raw.level ?? '').trim(),
    description: String(raw.description ?? '').trim(),
    questionTypes: types.length ? [...new Set(types)] : DEFAULT_QUESTION_TYPES,
    sections,
    points,
  };
}

/** 读一份 deck 文件 */
function readDeck(file) {
  const raw = readJSONFile(path.resolve(file), 'deck');
  const deck = flattenDeck(raw, file);
  if (!deck.title) fail(`deck 缺少 title（${file}）`);
  return deck;
}

// ---------------------------------------------------------------- 状态文件

/** 空 point 统计 */
function emptyPointStats() {
  return { attempts: 0, correct: 0, wrong: 0, lastSeenAt: null };
}

/** 新建状态对象（deck 内容快照进状态，之后与 deck 文件不再联动） */
function newState({ deck, deckSource, baseline, strict }) {
  const now = new Date().toISOString();
  const points = {};
  for (const point of deck.points) points[point.id] = emptyPointStats();
  return {
    schema: 'quiz-engine/state',
    version: STATE_VERSION,
    createdAt: now,
    updatedAt: now,
    deck: {
      id: deck.id,
      title: deck.title,
      subject: deck.subject,
      level: deck.level,
      description: deck.description,
      source: deckSource,
      questionTypes: deck.questionTypes,
      sections: deck.sections,
    },
    settings: {
      baselineQuestions: baseline,
      currentQuestions: baseline,
      strictScoring: strict,
      questionTypes: deck.questionTypes,
    },
    points,
    rounds: [],
    cards: {},
  };
}

/** 读取状态；缺字段补默认值，版本不符直接拒绝 */
function loadState(statePath) {
  if (!fs.existsSync(statePath)) {
    fail(`状态文件不存在：${statePath}\n先运行：node quiz.mjs init --deck <deck.json> --state ${statePath}`);
  }
  const state = readJSONFile(statePath, '状态文件');
  if (state.version !== STATE_VERSION) {
    fail(`状态文件版本是 ${state.version}，本工具只支持 ${STATE_VERSION}：${statePath}`);
  }
  state.points ??= {};
  state.rounds ??= [];
  state.cards ??= {};
  state.deck ??= { id: 'unknown', title: '未知 deck', subject: '', level: '', sections: [] };
  state.deck.sections ??= [];
  state.deck.questionTypes ??= DEFAULT_QUESTION_TYPES;
  state.settings ??= {};
  state.settings.baselineQuestions ??= DEFAULT_QUESTION_COUNT;
  state.settings.currentQuestions ??= state.settings.baselineQuestions;
  state.settings.strictScoring ??= true;
  state.settings.questionTypes ??= state.deck.questionTypes;
  return state;
}

/** 写状态并更新 updatedAt */
function saveState(statePath, state) {
  state.updatedAt = new Date().toISOString();
  writeJSONFile(statePath, state);
}

/** 在状态的 deck 快照里按 id 或考点名找 point */
function findPoint(state, raw) {
  const wanted = String(raw).trim();
  if (!wanted) return null;
  for (const section of state.deck.sections) {
    for (const point of section.points) {
      if (point.id === wanted) {
        return { ...point, section: section.id, sectionTitle: section.title };
      }
    }
  }
  const lower = wanted.toLowerCase();
  for (const section of state.deck.sections) {
    for (const point of section.points) {
      if (point.name === wanted || point.name.toLowerCase() === lower) {
        return { ...point, section: section.id, sectionTitle: section.title };
      }
    }
  }
  return null;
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
 * 多字母选项（如 A1）请用数组或分隔符，避免 "AB" 被拆成 A、B。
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

// ---------------------------------------------------------------- 轮次输入与校验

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
  if (!parsed || typeof parsed !== 'object') fail('--round JSON 必须是对象或题目数组', 2);
  return parsed;
}

/**
 * 校验一轮题目：范围（point 必须在 deck 里）、答案明确、verified: true、题干不重复。
 * 返回 { questions, problems, warnings, expectedRound }；problems 非空就说明这一轮不能录。
 */
function validateRound(state, input) {
  const problems = [];
  const warnings = [];
  const add = (index, code, message) => problems.push({ index, code, message });
  const expectedRound = state.rounds.length + 1;

  if (input.round != null && Number(input.round) !== expectedRound) {
    add(
      null,
      'ROUND_MISMATCH',
      `round=${input.round} 与状态里的下一轮 ${expectedRound} 不一致（可能同一轮记了两次）`,
    );
  }

  const rawQuestions = Array.isArray(input.questions) ? input.questions : null;
  if (!rawQuestions || rawQuestions.length === 0) {
    add(null, 'NO_QUESTIONS', 'round.questions 必须是非空数组');
    return { questions: [], problems, warnings, expectedRound };
  }

  const questions = [];
  const seenStems = new Map();
  rawQuestions.forEach((raw, i) => {
    const index = i + 1;
    const where = `第 ${index} 题`;
    if (!raw || typeof raw !== 'object') {
      add(index, 'NOT_OBJECT', `${where}不是对象`);
      return;
    }

    const stem = String(raw.stem ?? raw.question ?? raw.title ?? '').trim();
    if (!stem) add(index, 'MISSING_STEM', `${where}缺少题干 stem`);

    const pointRaw = String(raw.point ?? raw.pointId ?? raw.topic ?? '').trim();
    let point = null;
    if (!pointRaw) {
      add(index, 'MISSING_POINT', `${where}缺少 point（deck 里的考点 id 或考点名）`);
    } else {
      point = findPoint(state, pointRaw);
      if (!point) {
        add(
          index,
          'POINT_OUT_OF_DECK',
          `${where}的考点「${pointRaw}」不在 deck「${state.deck.title}」里（范围锁定，范围外拒收）`,
        );
      }
    }

    const answer = normalizeAnswerList(raw.answer ?? raw.correctAnswer ?? raw.correct);
    if (answer.length === 0) {
      add(index, 'MISSING_ANSWER', `${where}缺少正确答案 answer（如 ["A"]、["A","C"] 或 "AC"）`);
    }
    const userAnswer = normalizeAnswerList(raw.userAnswer ?? raw.userAnswerKeys ?? raw.selected ?? []);
    const options = normalizeOptions(raw.options ?? raw.choices);
    const optionKeys = new Set(options.map((o) => o.key).filter(Boolean));
    if (options.length > 0) {
      const missing = answer.filter((k) => !optionKeys.has(k));
      if (missing.length > 0) {
        add(
          index,
          'ANSWER_NOT_IN_OPTIONS',
          `${where}的正确答案 ${missing.join('、')} 不在选项里（现有选项 ${[...optionKeys].join('、')}）`,
        );
      }
      const bad = userAnswer.filter((k) => !optionKeys.has(k));
      if (bad.length > 0) {
        add(index, 'USER_ANSWER_NOT_IN_OPTIONS', `${where}的作答 ${bad.join('、')} 不在选项里`);
      }
    }

    if (raw.verified !== true) {
      add(
        index,
        'UNVERIFIED',
        `${where}未通过双遍校验：verified 必须是 true（出题后先独立验算/查规章，未验证的题不出）`,
      );
    }

    const type = String(raw.type ?? (answer.length > 1 ? 'multiple' : 'single')).trim();
    if (type && !state.settings.questionTypes.includes(type)) {
      warnings.push({
        index,
        code: 'TYPE_NOT_IN_DECK',
        message: `${where}的题型「${type}」不在 deck 的题型列表 ${state.settings.questionTypes.join('/')} 里`,
      });
    }

    if (stem) {
      const key = questionKey(stem);
      if (seenStems.has(key)) {
        add(
          index,
          'DUPLICATE_STEM',
          `${where}与第 ${seenStems.get(key)} 题题干重复（会撞到同一张错题卡，请改成不同的题）`,
        );
      } else {
        seenStems.set(key, index);
      }
    }

    questions.push({
      index,
      key: stem ? questionKey(stem) : '',
      id: raw.id != null ? String(raw.id) : null,
      stem,
      type,
      point: point?.id ?? pointRaw,
      pointName: point?.name ?? '',
      section: point?.section ?? '',
      sectionTitle: point?.sectionTitle ?? '',
      options,
      answer,
      userAnswer,
      explanation: String(raw.explanation ?? raw.analysis ?? '').trim(),
      verified: raw.verified === true,
    });
  });

  return { questions, problems, warnings, expectedRound };
}

/** 统计题型分布 */
function typeCounts(questions) {
  const counts = {};
  for (const question of questions) counts[question.type] = (counts[question.type] ?? 0) + 1;
  return Object.entries(counts).map(([type, count]) => ({ type, count }));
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
    point: card.point,
    pointName: card.pointName,
    section: card.section,
    stem: card.stem,
    due: card.sm2.due,
    overdueDays: Math.max(0, dayDiff(today, card.sm2.due)),
    interval: card.sm2.interval,
    repetitions: card.sm2.repetitions,
    wrongCount: card.wrongCount,
  };
}

// ---------------------------------------------------------------- 统计表

/** deck 里每个 point 的覆盖/薄弱情况（没做过也列出来，attempts=0） */
function pointRows(state) {
  const rows = [];
  for (const section of state.deck.sections) {
    for (const point of section.points) {
      const stat = state.points[point.id] ?? emptyPointStats();
      const attempts = stat.attempts ?? 0;
      const correct = stat.correct ?? 0;
      const wrong = stat.wrong ?? 0;
      rows.push({
        point: point.id,
        name: point.name,
        section: section.id,
        sectionTitle: section.title,
        attempts,
        correct,
        wrong,
        errorRate: attempts ? round2(wrong / attempts) : 0,
        accuracy: attempts ? round2(correct / attempts) : 0,
        lastSeenAt: stat.lastSeenAt ?? null,
      });
    }
  }
  return rows;
}

/** 薄弱度排序：错题率高的在前，同率比错题数，再按 id 稳定排序 */
function byWeakness(a, b) {
  return b.errorRate - a.errorRate || b.wrong - a.wrong || a.point.localeCompare(b.point);
}

/**
 * 题型配比：单选权重 3、多选权重 2、其他 1，按权重比例分配，
 * 余数从权重高的题型开始补，保证各题型数量之和 = 本轮题量。
 */
function buildTypeMix(types, questionCount) {
  const weightOf = (type) => (type === 'single' ? 3 : type === 'multiple' ? 2 : 1);
  const list = types.map((type, i) => ({ type, weight: weightOf(type), count: 0, i }));
  const totalWeight = list.reduce((sum, item) => sum + item.weight, 0) || 1;
  let assigned = 0;
  for (const item of list) {
    item.count = Math.floor((questionCount * item.weight) / totalWeight);
    assigned += item.count;
  }
  const order = [...list].sort((a, b) => b.weight - a.weight || a.i - b.i);
  let k = 0;
  while (assigned < questionCount) {
    order[k % order.length].count += 1;
    assigned += 1;
    k += 1;
  }
  return list.map(({ type, count }) => ({ type, count }));
}

// ---------------------------------------------------------------- 子命令：decks

function cmdDecks(flags) {
  const dir = typeof flags.dir === 'string' ? path.resolve(flags.dir) : DECK_DIR;
  if (!fs.existsSync(dir)) fail(`deck 目录不存在：${dir}`, 1);
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort();
  const decks = files.map((name) => {
    const file = path.join(dir, name);
    try {
      const deck = readDeck(file);
      return {
        id: deck.id,
        file: displayPath(file),
        title: deck.title,
        subject: deck.subject,
        level: deck.level,
        questionTypes: deck.questionTypes,
        sections: deck.sections.length,
        points: deck.points.length,
      };
    } catch (err) {
      return { file: displayPath(file), error: String(err.message ?? err) };
    }
  });
  printJSON({ deckDir: displayPath(dir), decks });
}

// ---------------------------------------------------------------- 子命令：init

function cmdInit(flags) {
  if (!flags.deck) fail('init 需要 --deck <deck.json|内置 deck id>', 2);
  const statePath = resolveStatePath(flags);
  if (fs.existsSync(statePath) && !boolFlag(flags, 'force', false)) {
    fail(`状态文件已存在：${statePath}\n确认要重建就加 --force（旧文件会被覆盖）`, 2);
  }
  const baseline = intFlag(flags, 'baseline', DEFAULT_QUESTION_COUNT);
  if (baseline < MIN_QUESTION_COUNT) fail(`--baseline 不能小于 ${MIN_QUESTION_COUNT}`, 2);
  const strict = boolFlag(flags, 'strict', true);

  const deckPath = resolveDeckPath(flags.deck);
  const deck = readDeck(deckPath);
  const state = newState({ deck, deckSource: displayPath(deckPath), baseline, strict });
  saveState(statePath, state);
  printJSON({
    created: true,
    statePath,
    deck: {
      id: state.deck.id,
      title: state.deck.title,
      subject: state.deck.subject,
      level: state.deck.level,
      source: state.deck.source,
      questionTypes: state.deck.questionTypes,
    },
    baselineQuestions: baseline,
    currentQuestions: baseline,
    strictScoring: strict,
    sections: state.deck.sections.length,
    points: deck.points.length,
    next: `node quiz.mjs plan --state ${flags.state ?? DEFAULT_STATE_PATH}`,
  });
}

// ---------------------------------------------------------------- 子命令：plan

/** 组装 plan 的 JSON（只读，不改状态） */
function buildPlan(state, statePath, flags) {
  const today = todayISO();
  const roundNumber = state.rounds.length + 1;
  const questionCount = state.settings.currentQuestions;
  const strict = state.settings.strictScoring !== false;
  const lastRound = state.rounds[state.rounds.length - 1] ?? null;
  const limit = Math.max(1, intFlag(flags, 'limit', 20));

  // 建议题量的来历，写清楚，agent 不用猜
  let questionCountReason;
  if (!lastRound) {
    questionCountReason = `还没有轮次记录，先用基线 ${state.settings.baselineQuestions} 道`;
  } else if (lastRound.fullMarks) {
    questionCountReason = `上一轮 ${lastRound.correctCount}/${lastRound.questionCount} 全对，题量 ${lastRound.questionCountBefore}→${lastRound.nextQuestionCount}`;
  } else {
    questionCountReason = `上一轮 ${lastRound.correctCount}/${lastRound.questionCount} 未满分，题量维持 ${questionCount}（不下降）`;
  }

  const rows = pointRows(state);
  const covered = rows.filter((r) => r.attempts > 0);
  const uncovered = rows.filter((r) => r.attempts === 0);
  const weak = rows.filter((r) => r.attempts > 0 && r.wrong > 0).sort(byWeakness);
  const due = dueReviewCards(state, today).slice(0, limit).map((c) => dueSummary(c, today));

  // section 维度的覆盖情况
  const sectionCoverage = state.deck.sections.map((section) => {
    const inSection = rows.filter((r) => r.section === section.id);
    return {
      section: section.id,
      title: section.title,
      points: inSection.length,
      covered: inSection.filter((r) => r.attempts > 0).length,
      weak: inSection.filter((r) => r.wrong > 0).length,
    };
  });

  // 下一轮聚焦 point：到期错题 > 薄弱点 > 未覆盖点
  const focus = [];
  const seen = new Set();
  const addFocus = (row, why, priority) => {
    if (!row || seen.has(row.point)) return;
    seen.add(row.point);
    focus.push({
      point: row.point,
      name: row.name,
      section: row.section,
      sectionTitle: row.sectionTitle,
      why,
      priority,
    });
  };
  for (const card of due) {
    addFocus(rows.find((r) => r.point === card.point), `错题到期复习（应复习日 ${card.due}）`, 1);
  }
  for (const row of weak.slice(0, 5)) {
    addFocus(row, `错题率 ${Math.round(row.errorRate * 100)}%（${row.wrong}/${row.attempts}）`, 2);
  }
  for (const row of uncovered) addFocus(row, '尚未覆盖', 3);
  const focusCap = Math.max(3, Math.round(questionCount / 2));
  const focusPoints = focus.slice(0, focusCap);

  const stateArg = flags.state ?? DEFAULT_STATE_PATH;
  return {
    schema: 'quiz-engine/plan',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    statePath,
    deck: {
      id: state.deck.id,
      title: state.deck.title,
      subject: state.deck.subject,
      level: state.deck.level,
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
    coverage: {
      sectionCount: state.deck.sections.length,
      pointCount: rows.length,
      coveredCount: covered.length,
      sections: sectionCoverage,
    },
    focus: {
      sections: [...new Set(focusPoints.map((p) => p.section))],
      points: focusPoints,
    },
    uncoveredPoints: uncovered.map((r) => ({
      point: r.point,
      name: r.name,
      section: r.section,
      sectionTitle: r.sectionTitle,
    })),
    weakPoints: weak,
    dueReviews: due,
    typeMix: buildTypeMix(state.settings.questionTypes, questionCount),
    protocol: {
      scopeLocked: true,
      requireVerified: true,
      explainEveryOption: true,
      noPartialCredit: strict,
      checkCommand: `node quiz.mjs check --state ${stateArg} --round '<本轮.json>'`,
      recordCommand: `node quiz.mjs record --state ${stateArg} --round '<本轮.json>'`,
      exportCommand: `node quiz.mjs export --state ${stateArg} --format anki --out state/wrongbook.csv`,
    },
  };
}

function cmdPlan(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  printJSON(buildPlan(state, statePath, flags));
}

// ---------------------------------------------------------------- 子命令：check

function cmdCheck(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  if (!flags.round) fail('check 需要 --round <json | @file | file>', 2);
  const input = parseRoundInput(flags.round);
  const { questions, problems, warnings, expectedRound } = validateRound(state, input);
  const ok = problems.length === 0;
  printJSON({
    schema: 'quiz-engine/check',
    ok,
    statePath,
    deck: { id: state.deck.id, title: state.deck.title },
    roundNumber: expectedRound,
    questionCount: questions.length,
    points: [...new Set(questions.map((q) => q.point).filter(Boolean))],
    types: typeCounts(questions),
    problems,
    warnings,
  });
  if (!ok) process.exit(2);
}

// ---------------------------------------------------------------- 子命令：record

function cmdRecord(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  if (!flags.round) fail('record 需要 --round <json | @file | file>', 2);
  const input = parseRoundInput(flags.round);
  const { questions, problems, warnings, expectedRound } = validateRound(state, input);
  if (problems.length > 0) {
    // 校验不过就不写状态：先列出问题，让人/agent 改完再用 check 确认
    printJSON({
      schema: 'quiz-engine/record',
      recorded: false,
      statePath,
      roundNumber: expectedRound,
      problems,
      warnings,
    });
    process.exit(2);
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

  // 2) point 覆盖
  for (const question of questions) {
    if (!state.points[question.point]) state.points[question.point] = emptyPointStats();
    const stat = state.points[question.point];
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
      point: question.point,
      pointName: question.pointName,
      section: question.section,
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
    card.point = question.point;
    card.pointName = question.pointName;
    card.section = question.section;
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
    sections: [...new Set(questions.map((q) => q.section).filter(Boolean))],
    points: [...new Set(questions.map((q) => q.point))],
    types: typeCounts(questions),
    questions: questions.map((q) => ({
      key: q.key,
      id: q.id,
      stem: q.stem,
      type: q.type,
      point: q.point,
      pointName: q.pointName,
      section: q.section,
      sectionTitle: q.sectionTitle,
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
    schema: 'quiz-engine/record',
    recorded: true,
    statePath,
    round: expectedRound,
    questionCount,
    correctCount,
    scoreSum,
    accuracy: roundEntry.accuracy,
    strictScoring: strict,
    fullMarks,
    types: roundEntry.types,
    questionCountChange: {
      previous: questionCountBefore,
      next: nextQuestionCount,
      reason: fullMarks ? '本轮满分，题量 +1' : '本轮未满分，题量不变（单向递增，不下降）',
    },
    wrongBook: {
      created: touched.created,
      updated: [...new Set(touched.updated)],
      mastered: touched.mastered,
      openCount: openCards.length,
    },
    dueReviewsNow: dueReviewCards(state, today).slice(0, 5).map((c) => dueSummary(c, today)),
    warnings,
    next: `node quiz.mjs plan --state ${flags.state ?? DEFAULT_STATE_PATH}`,
  });
}

// ---------------------------------------------------------------- 子命令：stats

function cmdStats(flags) {
  const statePath = resolveStatePath(flags);
  const state = loadState(statePath);
  const today = todayISO();
  const rows = pointRows(state).sort(byWeakness);
  const totalQuestions = state.rounds.reduce((sum, r) => sum + r.questionCount, 0);
  const totalCorrect = state.rounds.reduce((sum, r) => sum + r.correctCount, 0);
  const totalScore = round2(state.rounds.reduce((sum, r) => sum + (r.scoreSum ?? r.correctCount), 0));
  const cards = Object.values(state.cards);
  const strict = state.settings.strictScoring !== false;

  // section 维度汇总，便于看「哪一章最弱」
  const sections = state.deck.sections.map((section) => {
    const inSection = rows.filter((r) => r.section === section.id);
    const attempts = inSection.reduce((sum, r) => sum + r.attempts, 0);
    const correct = inSection.reduce((sum, r) => sum + r.correct, 0);
    const wrong = inSection.reduce((sum, r) => sum + r.wrong, 0);
    return {
      section: section.id,
      title: section.title,
      points: inSection.length,
      attempts,
      correct,
      wrong,
      errorRate: attempts ? round2(wrong / attempts) : 0,
    };
  }).sort((a, b) => b.errorRate - a.errorRate || b.attempts - a.attempts);

  printJSON({
    schema: 'quiz-engine/stats',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    statePath,
    deck: {
      id: state.deck.id,
      title: state.deck.title,
      subject: state.deck.subject,
      level: state.deck.level,
    },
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
    points: rows,
    sections,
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

/** 导出时的排序：按 deck 的 section/point 顺序，再按卡片 key */
function cardComparator(state) {
  const order = new Map();
  let index = 0;
  for (const section of state.deck.sections) {
    for (const point of section.points) {
      order.set(point.id, index);
      index += 1;
    }
  }
  return (a, b) => (order.get(a.point) ?? 1e9) - (order.get(b.point) ?? 1e9) || a.key.localeCompare(b.key);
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
    const front = ankiField(options.length ? `${card.stem}\n\n${options.join('\n')}` : card.stem);
    const backParts = [`正确答案：${card.answer.join('')}`];
    if (card.lastUserAnswer && card.lastUserAnswer.length) {
      backParts.push(`你的答案：${card.lastUserAnswer.join('')}`);
    }
    if (card.explanation) backParts.push('', `解析：${card.explanation}`);
    backParts.push('', `复习日期：${card.sm2?.due ?? ''}（错 ${card.wrongCount} 次）`);
    const back = ankiField(backParts.join('\n'));
    const tags = ['quiz-engine', state.deck.id, `point::${card.point}`].join(' ');
    lines.push([front, back, tags].map(csvCell).join(','));
  }
  return lines.length ? `${lines.join('\r\n')}\r\n` : '';
}

function renderMarkdown(state, cards, meta) {
  const lines = [];
  lines.push(`# 错题本 · ${state.deck.title}`, '');
  lines.push(`- deck：\`${state.deck.id}\``);
  if (state.deck.subject) lines.push(`- 科目/主题：${state.deck.subject}`);
  lines.push(`- 导出时间：${new Date().toISOString()}`);
  lines.push(`- 导出条目：${cards.length} 道${meta.includeMastered ? '（含已掌握）' : '（只含未掌握）'}`);
  lines.push('');

  if (cards.length === 0) {
    lines.push('（错题本为空）', '');
    return lines.join('\n');
  }

  // 按 point 分组，再按 section 归拢
  const groups = new Map();
  for (const card of cards) {
    if (!groups.has(card.point)) groups.set(card.point, []);
    groups.get(card.point).push(card);
  }
  const sections = state.deck.sections;
  const knownPoints = new Set();
  for (const section of sections) for (const point of section.points) knownPoints.add(point.id);

  for (const section of sections) {
    const inSection = section.points.filter((point) => groups.has(point.id));
    if (inSection.length === 0) continue;
    lines.push(`## ${section.title}`, '');
    for (const point of inSection) {
      const list = groups.get(point.id);
      lines.push(`### ${point.name}（${list.length} 道）`, '');
      list.forEach((card, index) => {
        lines.push(`#### ${index + 1}. \`${card.key}\``, '');
        lines.push(`**题干**：${card.stem}`, '');
        const options = optionLines(card);
        if (options.length) {
          for (const option of options) lines.push(`- ${option}`);
          lines.push('');
        }
        lines.push(
          `**正确答案**：${card.answer.join('')} ｜ **你的答案**：${(card.lastUserAnswer ?? []).join('') || '（未答）'}`,
          '',
        );
        if (card.explanation) lines.push(`**解析**：${card.explanation}`, '');
        lines.push(
          `**复习**：应复习日 ${card.sm2?.due ?? '—'}（错 ${card.wrongCount} 次，已连续答对 ${card.sm2?.repetitions ?? 0} 次）`,
          '',
        );
        lines.push('---', '');
      });
    }
  }

  // deck 快照里没有的 point（比如 deck 换过版本）放最后，别让错题消失
  const orphans = [...groups.keys()].filter((pointId) => !knownPoints.has(pointId));
  if (orphans.length > 0) {
    lines.push('## 其他考点（不在当前 deck 里）', '');
    for (const pointId of orphans) {
      const list = groups.get(pointId);
      lines.push(`### ${pointId}（${list.length} 道）`, '');
      for (const card of list) {
        lines.push(`- **${card.stem}** ｜ 正确答案：${card.answer.join('')} ｜ 你的答案：${(card.lastUserAnswer ?? []).join('') || '（未答）'}`, '');
      }
    }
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
      schema: 'quiz-engine/export',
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

// ---------------------------------------------------------------- 子命令：render

/** 把 render 的一轮题目答案统一成数组，同时保留原有顺序 */
function renderAnswerList(value) {
  if (Array.isArray(value)) return value.map(String);
  return value == null ? [] : [String(value)];
}

/**
 * 把一轮题渲染成 paper（学生卷）或 report（批改报告）。
 * 保留独立 render.mjs 的两种格式、--plain 纯文本、多选说明与宽松模式行为。
 */
function renderRoundText(state, round, { format, plain, roundNumber }) {
  const pointName = (id) => findPoint(state, id)?.name ?? id;
  const questions = round.questions;
  const lines = [];
  if (format === 'paper') {
    const n = roundNumber ?? Math.max(1, state.rounds.length + 1);
    const hasMulti = questions.some(
      (q) => q.type === 'multiple' || renderAnswerList(q.answer).length > 1,
    );
    if (plain) {
      lines.push(`第 ${n} 轮 · ${questions.length} 题`, '');
      lines.push(
        `答题：${hasMulti ? '直接回字母，例 1A 2B 3C；多选就把字母连写，例 3AC' : '直接回字母，例 1A 2B 3C'}。答完我批改并逐题解析。`,
        '',
      );
      questions.forEach((q, i) => {
        lines.push(`${i + 1}. ${q.stem}`);
        if (q.options && q.options.length) lines.push(q.options.map((o) => `${o.key}. ${o.text}`).join('　'));
        lines.push('');
      });
    } else {
      lines.push(`# ${state.deck.title} · 第 ${n} 轮（${questions.length} 题）`, '');
      lines.push(
        `答题说明：直接回复答案字母即可（例：1A 2B 3C${hasMulti ? '；多选字母连写，例：3AC' : ''}）。答完我批改，逐题给解析。`,
        '',
      );
      questions.forEach((q, i) => {
        lines.push(`## ${i + 1}. ${q.stem}`, '');
        if (q.options && q.options.length) lines.push(q.options.map((o) => `${o.key}. ${o.text}`).join('　'), '');
        lines.push('');
      });
    }
  } else {
    const n = roundNumber ?? Math.max(1, state.rounds.length);
    const strict = state.settings.strictScoring !== false;
    const graded = questions.map((q, i) => {
      const ansSet = new Set(renderAnswerList(q.answer));
      const usrSet = new Set(renderAnswerList(q.userAnswer));
      const hit = [...usrSet].filter((k) => ansSet.has(k)).length;
      const miss = [...ansSet].filter((k) => !usrSet.has(k)).length;
      const extra = [...usrSet].filter((k) => !ansSet.has(k)).length;
      const ok = ansSet.size > 0 && miss === 0 && extra === 0;
      const score = strict ? (ok ? 1 : 0) : Math.max(0, Math.min(1, (hit - extra) / (ansSet.size || 1)));
      return { i, q, ok, score: round2(score) };
    });
    const scoreSum = round2(graded.reduce((s, g) => s + g.score, 0));
    const correct = graded.filter((g) => g.ok).length;
    const pct = strict
      ? Math.round((correct / graded.length) * 100)
      : Math.round((scoreSum / graded.length) * 100);
    const scoreLine = strict
      ? `得分：${correct} / ${graded.length}（${pct}%）`
      : `得分：${scoreSum} / ${graded.length}（${pct}%，宽松模式含部分分）`;
    const mark = (g) => (g.ok ? '✅' : g.score > 0 ? `◐ 部分得分 ${g.score}` : '❌');
    const wrong = graded.filter((g) => !g.ok);
    const listByPoint = () => {
      if (!wrong.length) return ['本轮全对，没有错题。'];
      const byPoint = {};
      for (const g of wrong) byPoint[g.q.point] = (byPoint[g.q.point] || 0) + 1;
      return Object.entries(byPoint).map(([p, c]) => `${pointName(p)}：错 ${c} 题`);
    };
    if (plain) {
      lines.push(`第 ${n} 轮 · 批改报告`, '');
      lines.push(scoreLine, '');
      for (const g of graded) {
        const q = g.q;
        lines.push(
          `${g.i + 1}. ${mark(g)} 你答 ${renderAnswerList(q.userAnswer).join('') || '—'}，正确 ${renderAnswerList(q.answer).join('')}`,
        );
        lines.push(`考点：${pointName(q.point)}`);
        lines.push(`解析：${q.explanation || ''}`);
        lines.push('');
      }
      lines.push('薄弱点：');
      if (!wrong.length) lines.push('本轮全对，没有错题。');
      else {
        for (const item of listByPoint()) lines.push(`- ${item}`);
      }
      lines.push('', `下一轮：按 ${state.settings.currentQuestions} 题出，优先错题考点和未做章节；全对题量 +1。`);
      lines.push('');
    } else {
      lines.push(`# 第 ${n} 轮 · 批改报告`, '');
      lines.push(`**${scoreLine}**`, '');
      lines.push('## 逐题结果', '');
      for (const g of graded) {
        const q = g.q;
        lines.push(
          `**第 ${g.i + 1} 题 ${mark(g)}** 你答 ${renderAnswerList(q.userAnswer).join('') || '—'}，正确 ${renderAnswerList(q.answer).join('')}`,
        );
        lines.push(`考点：${pointName(q.point)}`);
        lines.push(`解析：${q.explanation || ''}`);
        lines.push('');
      }
      lines.push('## 薄弱点', '');
      if (!wrong.length) lines.push('- 本轮全对，没有错题。');
      else {
        for (const item of listByPoint()) lines.push(`- ${item}`);
      }
      lines.push('', '## 下一轮建议', '');
      lines.push(`下一轮按 ${state.settings.currentQuestions} 题出，优先错题考点和未做的章节；全对则题量 +1。`);
      lines.push('');
      lines.push('> 完整错题本（Anki / Markdown）见导出文件。');
    }
  }
  return lines.join('\n') + '\n';
}

function cmdRender(flags) {
  const statePath = resolveStatePath(flags);
  if (!flags.round) fail('render 需要 --round <json | @file | file>', 2);
  const format = String(flags.format ?? 'paper').trim().toLowerCase();
  if (!['paper', 'report'].includes(format)) {
    fail('render 需要 --format paper 或 --format report', 2);
  }
  let roundNumber;
  if ('round-number' in flags) {
    roundNumber = Number(flags['round-number']);
    if (!Number.isInteger(roundNumber) || roundNumber < 1) {
      fail(`--round-number 需要正整数，收到：${flags['round-number']}`, 2);
    }
  }
  const state = loadState(statePath);
  const round = parseRoundInput(flags.round);
  if (!Array.isArray(round.questions) || round.questions.length === 0) {
    fail('render 的 --round 需要非空的 questions 数组', 2);
  }
  const plain = boolFlag(flags, 'plain', false);
  const n = roundNumber ?? (format === 'paper' ? Math.max(1, state.rounds.length + 1) : Math.max(1, state.rounds.length));
  const text = renderRoundText(state, round, { format, plain, roundNumber: n });

  if (typeof flags.out === 'string' && flags.out.trim()) {
    const out = path.resolve(flags.out);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, text, 'utf8');
    printJSON({
      schema: 'quiz-engine/render',
      rendered: true,
      format,
      plain,
      roundNumber: n,
      out,
      bytes: Buffer.byteLength(text, 'utf8'),
    });
    return;
  }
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
  if ('types' in flags) {
    const types = String(flags.types)
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (types.length === 0) fail('--types 需要至少一个题型，如 single,multiple', 2);
    state.settings.questionTypes = [...new Set(types)];
    changes.questionTypes = state.settings.questionTypes;
  }
  if (Object.keys(changes).length === 0) {
    fail('config 需要至少一个参数：--strict / --questions / --baseline / --types', 2);
  }

  saveState(statePath, state);
  printJSON({ schema: 'quiz-engine/config', updated: true, statePath, settings: state.settings, changes });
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
    case 'check':
      cmdCheck(flags);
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
    case 'render':
      cmdRender(flags);
      break;
    case 'config':
      cmdConfig(flags);
      break;
    case 'decks':
      cmdDecks(flags);
      break;
    default:
      fail(`未知子命令：${command}\n\n${USAGE}`, 2);
  }
}

main();
