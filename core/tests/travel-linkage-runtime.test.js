const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const runtime = require('../dist/services/travel-linkage-runtime');
const { activeDogFor } = require('../dist/services/travel-linkage-agent');
const { WorkerApiDispatcher } = require('../dist/core/worker-api');

const ROOT = path.resolve(__dirname, '..');

test('worker 占用位可启停，并在释放时请求按原逻辑恢复普通旅行定时器', async () => {
    runtime.setTravelLinkageOwned(false);
    const sent = [];
    const ownershipChanges = [];
    const dispatcher = new WorkerApiDispatcher({
        isReady: () => true,
        applyRuntimeConfig: () => 1,
        getAutomation: () => ({}),
        runExclusiveAutomationTask: async (_name, task) => task(),
        sendToMaster: payload => sent.push(payload),
        getDailyGiftOverview: async () => ({}),
        getSchedulerRegistrySnapshot: () => ({}),
        onTravelLinkageOwnershipChanged: value => ownershipChanges.push(value),
        services: {},
    });

    await dispatcher.handle({ id: 1, method: 'setTravelLinkageOwned', args: [true] });
    assert.equal(runtime.isTravelLinkageOwned(), true);
    await dispatcher.handle({ id: 2, method: 'setTravelLinkageOwned', args: [false] });
    assert.equal(runtime.isTravelLinkageOwned(), false);
    assert.deepEqual(ownershipChanges, [true, false]);
    assert.equal(sent.length, 2);
});

test('普通旅行自动化文件保持独立，只由 worker 的定时器就绪回调让路', () => {
    const ordinaryAuto = fs.readFileSync(path.join(ROOT, 'src/services/travel-auto.ts'), 'utf8');
    const worker = fs.readFileSync(path.join(ROOT, 'src/core/worker.ts'), 'utf8');
    assert.doesNotMatch(ordinaryAuto, /travel-linkage/);
    assert.match(worker, /startTravelTimer\(workerScheduler, \(\) => session\.loginReady && !isTravelLinkageOwned\(\)\)/);
    assert.match(worker, /onTravelLinkageOwnershipChanged: \(owned: boolean\)/);
});

test('空闲快照即使保留上只狗的 trip.dogId，也不会被误判成正在旅行', () => {
    const idleDog = {
        id: '90031',
        kind: 'tiangong',
        state: 0,
        busy: false,
        restRemainingSec: 0,
    };
    const snapshot = {
        serverTime: 100,
        trip: { dogId: '90031', beginTime: 50, endTime: 80, remainingSec: 0 },
        dogs: [idleDog],
    };
    assert.equal(activeDogFor(snapshot), null);
    assert.equal(activeDogFor({
        ...snapshot,
        dogs: [{ ...idleDog, state: 2, busy: true }],
    }).id, '90031');
});

