const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '../..');

function sha256(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('餐厅目录配置完整：8 菜系、450 菜品，主配菜利润与等级来自官方 rstconfig', () => {
    const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'core/src/gameConfig/RestaurantCatalog.json'), 'utf8'));
    assert.equal(catalog.sourceVersion, '1.19.0.6');
    assert.equal(catalog.cuisines.length, 8);
    assert.equal(catalog.dishes.length, 450);
    assert.equal(catalog.cuisines.find(item => item.id === 3).name, '粤菜');
    const sweetRadish = catalog.dishes.find(item => item.id === 1903001);
    assert.equal(sweetRadish.name, '广式酸甜萝卜');
    assert.equal(sweetRadish.type, 'main');
    assert.equal(sweetRadish.cuisineName, '粤菜');
    assert.equal(sweetRadish.requiredLevel, 1);
    assert.equal(sweetRadish.profit, 10);
    assert.equal(sweetRadish.exp, 100);
    assert.equal(sweetRadish.icon, '/restaurant/dishes/1903001.png');
    const water = catalog.dishes.find(item => item.id === 1900001);
    assert.equal(water.name, '白开水');
    assert.equal(water.type, 'side');
    assert.equal(water.profit, 6);
    assert.equal(catalog.slotUnlockLevels['2'], 10);
    assert.equal(catalog.slotUnlockLevels['3'], 30);
    assert.equal(catalog.slotUnlockLevels['5'], 20);
    assert.equal(catalog.slotUnlockLevels['6'], 40);
    assert.equal(catalog.ingredients.length, 78);
    const whiteRadish = catalog.ingredients.find(item => item.id === 40002);
    assert.equal(whiteRadish.name, '白萝卜');
    assert.equal(whiteRadish.icon, '/restaurant/ingredients/40002.png');
    const chickenEgg = catalog.ingredients.find(item => item.id === 1060001);
    assert.equal(chickenEgg.name, '鸡蛋');
    const driedBamboo = catalog.ingredients.find(item => item.id === 1999015);
    assert.equal(driedBamboo.name, '竹荪');
    const dish = catalog.dishes.find(item => item.id === 1902005);
    assert.equal(dish.name, '炸萝卜丸子');
    assert.equal(dish.ingredientCount, 2);
    assert.equal(dish.researchCost, 4600);
    assert.equal(dish.studyTimeMs, 600000);
});

test('餐厅素材清单：菜品与物品图标逐一存在且 sha256 匹配', () => {
    const manifestFile = path.join(ROOT, 'web/public/restaurant/assets-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    assert.equal(manifest.version, '1.19.0.6');
    assert.equal(manifest.dishes.length, 450);
    assert.ok(manifest.items.length >= 100);
    for (const entry of manifest.dishes) {
        const file = path.join(ROOT, 'web/public', entry.file);
        assert.ok(fs.existsSync(file), `missing dish image ${entry.file}`);
        assert.equal(entry.file, `/restaurant/dishes/${entry.dishId}.png`);
        assert.equal(entry.sha256, sha256(file), `sha256 mismatch ${entry.file}`);
    }
    for (const entry of manifest.items) {
        const file = path.join(ROOT, 'web/public', entry.file);
        assert.ok(fs.existsSync(file), `missing item image ${entry.file}`);
        assert.equal(entry.file, `/restaurant/items/${entry.itemId}.png`);
        assert.equal(entry.sha256, sha256(file), `sha256 mismatch ${entry.file}`);
    }
    assert.ok(manifest.ingredients.length >= 77);
    for (const entry of manifest.ingredients) {
        const file = path.join(ROOT, 'web/public', entry.file);
        assert.ok(fs.existsSync(file), `missing ingredient image ${entry.file}`);
        assert.equal(entry.file, `/restaurant/ingredients/${entry.ingredientId}.png`);
        assert.equal(entry.sha256, sha256(file), `sha256 mismatch ${entry.file}`);
    }
    assert.equal(manifest.ui?.length, 5);
    for (const entry of manifest.ui) {
        const file = path.join(ROOT, 'web/public', entry.file);
        assert.ok(fs.existsSync(file), `missing ui image ${entry.file}`);
        assert.equal(entry.file, `/restaurant/ui/${entry.name}`);
        assert.equal(entry.sha256, sha256(file), `sha256 mismatch ${entry.file}`);
        assert.ok(entry.sourceUrl.includes('63359ed3'), `ui source provenance missing ${entry.name}`);
    }
    const itemMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'core/src/gameConfig/RestaurantItemImages.json'), 'utf8'));
    assert.equal(itemMap['1034'], '/restaurant/items/1034.png');
    assert.equal(itemMap['18010001'], '/restaurant/items/18010001.png');
    assert.equal(itemMap['180100010009'], '/restaurant/items/180100010009.png');
});
