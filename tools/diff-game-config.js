'use strict';

/**
 * Compare the repository's game config tables against the official client's
 * cached bundle resources.
 *
 * The game ships whole config tables as Cocos TextAsset payloads (base64 + XOR)
 * inside the bundle manifest. The existing `download-game-config.js` needs a
 * decompiled mini program source tree to learn the CDN URLs. This script takes a
 * different path: it reads the already-downloaded `gamecaches` directory, so it
 * works on any machine that has run the mini program at least once.
 *
 * Usage:
 *   node tools/diff-game-config.js
 *   node tools/diff-game-config.js --cache "<path>/usr/gamecaches"
 *   node tools/diff-game-config.js --table SolarTerms --table ItemInfo --json
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DEFAULT_REPO = path.join(ROOT, 'core', 'src', 'gameConfig');
const XOR_KEY = Buffer.from('NQF_SHANGXIANDAMAI_#2026_SECURE', 'utf8');
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BUNDLE_NAME = 'mainscene';

// Repository file name → official config path.
const TABLE_ALIASES = {
    MutantEffect: 'mutant_effect',
};

// Known cache roots, checked in order when --cache is omitted.
const CACHE_CANDIDATES = [
    process.env.QQ_FARM_GAMECACHES,
    path.join(process.env.APPDATA || '', 'Tencent', 'xwechat', 'radium', 'users'),
    path.join(process.env.APPDATA || '', 'QQEX', 'miniapp', 'fs'),
    path.join(process.env.HOME || '', 'Library', 'Containers', 'com.tencent.qqexminiprogram',
        'Data', 'Library', 'Application Support', 'QQEX', 'miniapp', 'fs'),
].filter(Boolean);

function printUsage() {
    console.log(`用法：
  node tools/diff-game-config.js [--cache <gamecaches 目录>] [--repo <仓库配置目录>]
                                 [--table <表名>]... [--json]

默认参数：
  --cache  自动探测微信 / QQ 端 gamecaches
  --repo   ${path.relative(ROOT, DEFAULT_REPO)}
  --table  ${Object.keys(TABLE_ALIASES).concat(['ItemInfo', 'Plant', 'SolarTerms']).join(', ')}

输出：
  每张表的新增 / 删除 / 字段变更，退出码 0 表示全部一致，1 表示存在差异。`);
}

function parseArgs(argv) {
    const options = { cache: null, repo: DEFAULT_REPO, tables: null, json: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--help' || arg === '-h') { printUsage(); process.exit(0); }
        if (arg === '--json') { options.json = true; continue; }
        if (arg !== '--cache' && arg !== '--repo' && arg !== '--table') throw new Error(`未知参数: ${arg}`);
        const value = argv[++i];
        if (!value || value.startsWith('--')) throw new Error(`${arg} 缺少路径参数`);
        if (arg === '--table') (options.tables = options.tables || []).push(value);
        else options[arg.slice(2)] = path.resolve(value);
    }
    return options;
}

function findCacheList(dir) {
    const file = path.join(dir, 'cacheList.json');
    return fs.existsSync(file) ? file : null;
}

function resolveCacheRoot(input) {
    if (input) {
        if (!findCacheList(input)) throw new Error(`目录中没有 cacheList.json: ${input}`);
        return input;
    }
    for (const candidate of CACHE_CANDIDATES) {
        if (!fs.existsSync(candidate)) continue;
        for (const dir of scanForCacheList(candidate, 6)) return dir;
    }
    throw new Error('未找到 gamecaches，请用 --cache 指定（目录内应包含 cacheList.json）');
}

function* scanForCacheList(dir, depth) {
    if (depth < 0) return;
    if (findCacheList(dir)) { yield dir; return; }
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        yield* scanForCacheList(path.join(dir, entry.name), depth - 1);
    }
}

function decodeCocosUuid(value) {
    const uuid = String(value || '').split('@')[0];
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return uuid.toLowerCase();
    if (!/^[A-Za-z0-9+/]{22}$/.test(uuid)) throw new Error(`不支持的 Cocos UUID: ${value}`);
    let hex = uuid.slice(0, 2);
    for (let i = 2; i < 22; i += 2) {
        const left = BASE64_ALPHABET.indexOf(uuid[i]);
        const right = BASE64_ALPHABET.indexOf(uuid[i + 1]);
        if (left < 0 || right < 0) throw new Error(`Cocos UUID 含无效字符: ${value}`);
        hex += (left >> 2).toString(16);
        hex += (((left & 3) << 2) | (right >> 4)).toString(16);
        hex += (right & 15).toString(16);
    }
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function isManifest(value) {
    return Boolean(value) && typeof value === 'object'
        && Array.isArray(value.uuids) && value.paths && typeof value.paths === 'object';
}

function loadManifest(cacheDir) {
    const bundleDir = path.join(cacheDir, BUNDLE_NAME);
    const files = fs.existsSync(bundleDir) ? fs.readdirSync(bundleDir).filter(name => name.endsWith('.json')) : [];
    let best = null;
    for (const name of files) {
        let parsed;
        try { parsed = readJson(path.join(bundleDir, name)); }
        catch { continue; }
        if (!isManifest(parsed)) continue;
        const count = Object.keys(parsed.paths).length;
        if (!best || count > best.count) best = { count, file: path.join(bundleDir, name), manifest: parsed };
    }
    if (!best) throw new Error(`缓存中未找到 ${BUNDLE_NAME} bundle 清单: ${bundleDir}`);
    return best;
}

function buildFileIndex(cacheDir) {
    const list = readJson(path.join(cacheDir, 'cacheList.json')).files || {};
    const index = new Map();
    for (const [url, meta] of Object.entries(list)) {
        const local = String(meta.url || '').replace(/^(qq|wx)file:\/\/usr\/gamecaches\//, '');
        if (!local || local === String(meta.url || '')) continue;
        index.set(url, path.join(cacheDir, local));
    }
    return index;
}

function readTextAsset(file) {
    const payload = readJson(file);
    const matches = [];
    const visit = value => {
        if (!Array.isArray(value)) return;
        if (value.length >= 3 && typeof value[1] === 'string' && typeof value[2] === 'string') {
            matches.push({ name: value[1], text: value[2] });
        }
        for (const child of value) visit(child);
    };
    visit(payload);
    return matches;
}

function decodeConfigText(text, tableName) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error(`${tableName} 的 text 不是 Base64`);
    const encrypted = Buffer.from(text, 'base64');
    const plain = Buffer.allocUnsafe(encrypted.length);
    for (let i = 0; i < encrypted.length; i += 1) plain[i] = encrypted[i] ^ XOR_KEY[i % XOR_KEY.length];
    return JSON.parse(plain.toString('utf8'));
}

function loadOfficialTable(context, tableName) {
    const configPath = `config/${TABLE_ALIASES[tableName] || tableName}`;
    const { manifest, fileIndex, cacheDir } = context;
    for (const [rawIndex, entry] of Object.entries(manifest.paths)) {
        if (!Array.isArray(entry) || entry[0] !== configPath) continue;
        const uuid = decodeCocosUuid(manifest.uuids[Number(rawIndex)]);
        for (const [url, localFile] of fileIndex) {
            if (!url.includes(uuid)) continue;
            if (!fs.existsSync(localFile)) continue;
            const texts = readTextAsset(localFile);
            if (texts.length === 0) continue;
            return {
                rows: decodeConfigText(texts[0].text, tableName),
                source: url,
                cacheFile: path.relative(cacheDir, localFile),
            };
        }
    }
    return null;
}

function normalizeRepoRows(tableName, data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.terms)) return data.terms;
    if (Array.isArray(data?.data)) return data.data;
    if (Array.isArray(data?.rows)) return data.rows;
    if (Array.isArray(data?.events)) return data.events;
    throw new Error(`仓库 ${tableName}.json 结构无法识别`);
}

function label(row) {
    return row?.name || row?.effect_name || row?.title || '';
}

function sameValue(left, right) {
    const normalize = value => (value === undefined ? null : value);
    return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function diffRows(repoRows, officialRows) {
    const repo = new Map(repoRows.filter(row => row && row.id !== undefined).map(row => [row.id, row]));
    const official = new Map(officialRows.filter(row => row && row.id !== undefined).map(row => [row.id, row]));
    const added = [];
    const removed = [];
    const changed = [];
    const fields = new Map();
    const extraFields = new Map();
    for (const [id, row] of official) {
        const before = repo.get(id);
        if (!before) { added.push({ id, name: label(row) }); continue; }
        // 仓库快照可能只保留部分字段：只比较仓库已有的键，
        // 官方新增字段单独统计，避免整张表被判成“全部变更”。
        for (const key of Object.keys(row)) {
            if (key in before) continue;
            extraFields.set(key, (extraFields.get(key) || 0) + 1);
        }
        const diff = [];
        for (const key of Object.keys(before)) {
            // 官方表常用 null 表示空，仓库导出时可能直接省略该键，两者视为相同。
            if (sameValue(before[key], row[key])) continue;
            diff.push(key);
            fields.set(key, (fields.get(key) || 0) + 1);
        }
        if (diff.length > 0) changed.push({ id, name: label(row), fields: diff });
    }
    for (const [id, row] of repo) if (!official.has(id)) removed.push({ id, name: label(row) });
    return {
        repoCount: repo.size,
        officialCount: official.size,
        added,
        removed,
        changed,
        fields: [...fields.entries()].sort((a, b) => b[1] - a[1]),
        extraFields: [...extraFields.entries()].sort((a, b) => b[1] - a[1]),
    };
}

function formatReport(report, options) {
    const lines = [];
    for (const [table, result] of Object.entries(report.tables)) {
        if (result.error) { lines.push(`✗ ${table}: ${result.error}`); continue; }
        const { added, removed, changed, fields } = result;
        const dirty = added.length + removed.length + changed.length > 0;
        lines.push(`${dirty ? '≠' : '='} ${table}: 仓库 ${result.repoCount} / 官方 ${result.officialCount}`
            + `  +${added.length} -${removed.length} ~${changed.length}`);
        if (added.length) lines.push(`    新增: ${added.slice(0, 10).map(item => `${item.id} ${item.name}`).join(' | ')}${added.length > 10 ? ' …' : ''}`);
        if (removed.length) lines.push(`    删除: ${removed.slice(0, 10).map(item => `${item.id} ${item.name}`).join(' | ')}${removed.length > 10 ? ' …' : ''}`);
        if (result.extraFields.length) {
            const top = result.extraFields.slice(0, 6).map(([key, count]) => `${key}×${count}`).join(' ');
            lines.push(`    官方附加字段(仓库未保存): ${top}`);
        }
        if (changed.length) {
            const top = fields.slice(0, 6).map(([key, count]) => `${key}×${count}`).join(' ');
            lines.push(`    变更字段: ${top}`);
            const sample = changed.slice(0, 3).map(item => `${item.id} ${item.name}(${item.fields.slice(0, 4).join(',')})`).join(' | ');
            lines.push(`    样例: ${sample}`);
        }
        if (result.source) lines.push(`    来源: ${result.source}`);
    }
    return lines.join('\n');
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const cacheDir = resolveCacheRoot(options.cache);
    const context = { cacheDir, ...loadManifest(cacheDir), fileIndex: buildFileIndex(cacheDir) };
    const tables = options.tables || ['ItemInfo', 'Plant', 'SolarTerms', 'MutantEffect'];
    const report = { cache: cacheDir, manifest: path.relative(cacheDir, context.file), tables: {} };
    for (const table of tables) {
        const repoFile = path.join(options.repo, `${table}.json`);
        if (!fs.existsSync(repoFile)) { report.tables[table] = { error: `仓库缺少 ${path.relative(ROOT, repoFile)}` }; continue; }
        let official;
        try { official = loadOfficialTable(context, table); }
        catch (error) { report.tables[table] = { error: error.message }; continue; }
        if (!official) { report.tables[table] = { error: '官方缓存中没有该配置表' }; continue; }
        const repoRows = normalizeRepoRows(table, readJson(repoFile));
        report.tables[table] = {
            ...diffRows(repoRows, official.rows),
            source: official.source,
            cacheFile: official.cacheFile,
        };
    }
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(formatReport(report, options));
    const dirty = Object.values(report.tables).some(result => result.error
        || result.added.length + result.removed.length + result.changed.length > 0);
    process.exit(dirty ? 1 : 0);
}

if (require.main === module) {
    try { main(); }
    catch (error) { console.error(`错误：${error.message}`); process.exit(2); }
}

module.exports = { decodeConfigText, decodeCocosUuid, diffRows };
