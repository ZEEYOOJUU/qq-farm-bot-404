const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');

test('版本对齐文档与三处 package.json 版本一致', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/game-update-20261211.md'), 'utf8');
    const corePackage = require(path.join(ROOT, 'core/package.json'));
    const webPackage = require(path.join(ROOT, 'web/package.json'));
    const rootPackage = require(path.join(ROOT, 'package.json'));

    assert.equal(corePackage.version, '20261211');
    assert.equal(webPackage.version, corePackage.version);
    assert.equal(rootPackage.version, corePackage.version);
    assert.match(doc, /20261211/);
});

test('版本对齐文档记录两端版本与未同步项', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/game-update-20261211.md'), 'utf8');
    assert.match(doc, /1\.18\.1\.14_20261210/);
    // 当天两次热更新都要记录，避免只留一个版本号。
    assert.match(doc, /1\.18\.0\.7_20261201/);
    // ItemInfo 本轮刻意不同步，文档必须写明，避免后续误以为漏掉。
    assert.match(doc, /ItemInfo[\s\S]{0,80}未同步/);
    assert.match(doc, /LandLevel/);
});

test('文档索引收录新文档', () => {
    const index = fs.readFileSync(path.join(ROOT, 'docs/README.md'), 'utf8');
    assert.match(index, /game-update-20261211\.md/);
    assert.match(index, /travel-20261211\.md/);
});
