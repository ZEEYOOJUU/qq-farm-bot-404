const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const { diffRows, decodeCocosUuid } = require(path.join(ROOT, 'tools/diff-game-config.js'));

function read(relative) {
    return fs.readFileSync(path.join(ROOT, relative), 'utf8');
}

test('节令快照与题库保持同一批 id', () => {
    const snapshot = JSON.parse(read('core/src/gameConfig/SolarTerms.json'));
    const calendar = JSON.parse(read('core/src/activity-data/solar-calendar.json'));

    assert.equal(snapshot.terms.length, 20);
    assert.equal(calendar.events.length, 20);

    const snapshotByName = new Map(snapshot.terms.map(term => [term.id, term.name]));
    for (const event of calendar.events) {
        assert.equal(snapshotByName.get(event.id), event.name, `节令 ${event.id} 名称不一致`);
    }
    // 冬季节令必须补齐，否则面板只能按 id 兜底。
    for (const id of [403, 404, 405, 406, 407, 408, 409]) {
        assert.ok(snapshotByName.has(id), `缺少节令 ${id}`);
    }
});

test('配置表比对工具按 id 识别新增、删除与字段变更', () => {
    const repo = [
        { id: 1, name: '同名' },
        { id: 2, name: '被删' },
        { id: 3, name: '改字段', level: 1 },
    ];
    const official = [
        { id: 1, name: '同名', extra: 'x' },
        { id: 3, name: '改字段', level: 2 },
        { id: 4, name: '新增' },
    ];
    const result = diffRows(repo, official);

    assert.deepEqual(result.added.map(item => item.id), [4]);
    assert.deepEqual(result.removed.map(item => item.id), [2]);
    assert.deepEqual(result.changed.map(item => item.id), [3]);
    assert.deepEqual(result.changed[0].fields, ['level']);
    // 官方新增字段单独统计，不算作仓库字段变更。
    assert.deepEqual(result.extraFields.map(([key]) => key), ['extra']);
});

test('配置表比对工具能解析 Cocos 压缩 UUID', () => {
    assert.equal(decodeCocosUuid('5buhwI84xI8pVwYFEG43Az'), '5bba1c08-f38c-48f2-9570-605106e37033');
    assert.equal(
        decodeCocosUuid('5bba1c08-f38c-48f2-9570-605106e37033'),
        '5bba1c08-f38c-48f2-9570-605106e37033',
    );
});

test('工具文档登记了缓存直读比对脚本', () => {
    const doc = read('docs/tools.md');
    assert.match(doc, /diff-game-config\.js/);
    assert.match(doc, /--cache/);
});
