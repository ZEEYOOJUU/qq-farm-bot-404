const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('联动配置独立持久化并保存启停、下一轮领队和检查点', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqfarm-travel-linkage-'));
    const previous = process.env.FARM_DATA_DIR;
    process.env.FARM_DATA_DIR = dataDir;
    try {
        const storePath = require.resolve('../dist/models/store/travel-linkages');
        const pathsPath = require.resolve('../dist/config/runtime-paths');
        delete require.cache[storePath];
        delete require.cache[pathsPath];
        const store = require(storePath);

        store.savePair({
            id: 'pair-store',
            name: '持久化测试',
            members: [
                { accountId: 'a', tiangongDogOrder: ['90031'], normalDogOrder: [] },
                { accountId: 'b', tiangongDogOrder: [], normalDogOrder: ['90003'] },
            ],
            startLeaderAccountId: 'a',
            nextLeaderAccountId: 'a',
        });
        store.setPairEnabled('pair-store', true);
        store.setNextLeader('pair-store', 'b');
        store.updateCheckpoint('pair-store', {
            phase: 'traveling',
            leaderAccountId: 'b',
            legKey: 'b:90021:123',
        });

        const state = store.getState();
        assert.equal(state.pairs[0].enabled, true);
        assert.equal(state.pairs[0].nextLeaderAccountId, 'b');
        assert.equal(state.pairs[0].members[0].tiangongDogOrder[0], '90031');
        assert.equal(state.checkpoints['pair-store'].phase, 'traveling');
        assert.equal(fs.existsSync(path.join(dataDir, 'travel-linkages.json')), true);

        store.removePair('pair-store');
        assert.equal(store.getState().pairs.length, 0);
    }
    finally {
        if (previous === undefined) delete process.env.FARM_DATA_DIR;
        else process.env.FARM_DATA_DIR = previous;
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
});

