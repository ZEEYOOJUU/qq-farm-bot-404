const assert = require('node:assert/strict');
const test = require('node:test');

const network = require('../dist/utils/network');
const { loadProto, types } = require('../dist/utils/proto');

function restoreNetwork(original) {
    network.getUserState = original.getUserState;
    network.getWs = original.getWs;
    network.loginGameScene = original.loginGameScene;
    network.sendMsgAsync = original.sendMsgAsync;
    delete require.cache[require.resolve('../dist/services/restaurant')];
}

function installStubs({ sendMsgAsync, failRestore = false }) {
    const sceneCalls = [];
    const rpcCalls = [];
    const userState = { globalSceneId: 1 };
    const fakeSocket = {};
    network.getUserState = () => userState;
    network.getWs = () => fakeSocket;
    network.loginGameScene = async (scene) => {
        sceneCalls.push(scene);
        if (failRestore && scene === 1) throw new Error('恢复场景失败');
        userState.globalSceneId = scene;
        return { global_scene_id: scene };
    };
    network.sendMsgAsync = async (service, method) => {
        rpcCalls.push(`${service}.${method}`);
        return sendMsgAsync(service, method);
    };
    delete require.cache[require.resolve('../dist/services/restaurant')];
    return { sceneCalls, rpcCalls, userState, service: require('../dist/services/restaurant') };
}

function restaurantReply(name = '视图测试餐厅') {
    return {
        body: Buffer.from(types.RestaurantGetRestaurantReply.encode(types.RestaurantGetRestaurantReply.fromObject({
            restaurant: { profile: { name, level: '2' }, status: 2 },
        })).finish()),
        meta: { error_code: 0 },
    };
}

test('餐厅按视图分片读取：仓库视图只请求仓库与基础数据，不拉菜谱/员工/任务', async () => {
    await loadProto();
    const original = {
        getUserState: network.getUserState,
        getWs: network.getWs,
        loginGameScene: network.loginGameScene,
        sendMsgAsync: network.sendMsgAsync,
    };
    const allowed = new Set(['GetRestaurant', 'GetBagTab', 'GetBag']);
    const { service, rpcCalls, sceneCalls } = installStubs({
        sendMsgAsync: (serviceName, method) => {
            assert.ok(allowed.has(method), `仓库视图不应调用 ${method}`);
            if (method === 'GetRestaurant') return restaurantReply();
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        },
    });
    try {
        const state = await service.getRestaurantState(undefined, 'warehouse');
        assert.equal(state.view, 'warehouse');
        assert.equal(state.restaurant?.exists, true);
        assert.ok(state.warehouse && Array.isArray(state.warehouse.items));
        assert.equal(state.catalog, undefined);
        assert.equal(state.recipes, undefined);
        assert.equal(state.staff, undefined);
        assert.equal(state.tasks, undefined);
        const methods = rpcCalls.map(name => name.split('.').pop());
        assert.ok(methods.includes('GetBagTab'));
        assert.ok(methods.includes('GetBag'));
        assert.ok(!methods.includes('GetAllRecipeProgress'));
        assert.ok(!methods.includes('GetEmployOverview'));
        assert.ok(!methods.includes('GetRestaurantTaskInfo'));
        assert.deepEqual(state.errors, {});
        assert.deepEqual(sceneCalls, [3, 1]);
    } finally {
        restoreNetwork(original);
    }
});

test('餐厅按视图分片读取：菜谱视图带 catalog 与学艺记录，不拉员工/仓库', async () => {
    await loadProto();
    const original = {
        getUserState: network.getUserState,
        getWs: network.getWs,
        loginGameScene: network.loginGameScene,
        sendMsgAsync: network.sendMsgAsync,
    };
    const allowed = new Set(['GetRestaurant', 'GetAllRecipeProgress', 'GetStudyDispatches', 'GetHostLearners']);
    const { service, rpcCalls } = installStubs({
        sendMsgAsync: (serviceName, method) => {
            assert.ok(allowed.has(method), `菜谱视图不应调用 ${method}`);
            if (method === 'GetRestaurant') return restaurantReply();
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        },
    });
    try {
        const state = await service.getRestaurantState(undefined, 'recipes');
        assert.equal(state.view, 'recipes');
        assert.ok(state.catalog?.dishes?.length >= 450);
        assert.ok(state.recipes);
        assert.ok(state.study);
        assert.equal(state.staff, undefined);
        assert.equal(state.warehouse, undefined);
        assert.equal(state.tasks, undefined);
        const methods = rpcCalls.map(name => name.split('.').pop());
        assert.ok(methods.includes('GetAllRecipeProgress'));
        assert.ok(methods.includes('GetStudyDispatches'));
        assert.ok(!methods.includes('GetBag'));
        assert.ok(!methods.includes('GetStaffCandidates'));
    } finally {
        restoreNetwork(original);
    }
});

test('场景恢复失败时返回 sceneRestored=false 与 refreshRequired=true', async () => {
    await loadProto();
    const original = {
        getUserState: network.getUserState,
        getWs: network.getWs,
        loginGameScene: network.loginGameScene,
        sendMsgAsync: network.sendMsgAsync,
    };
    const { service, sceneCalls, userState } = installStubs({
        failRestore: true,
        sendMsgAsync: (serviceName, method) => {
            if (method === 'GetRestaurant') return restaurantReply();
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        },
    });
    try {
        const state = await service.getRestaurantState(undefined, 'orders');
        assert.equal(state.restaurant?.exists, true);
        assert.equal(state.sceneRestored, false);
        assert.equal(state.refreshRequired, true);
        assert.deepEqual(sceneCalls, [3, 1, 1]);
        assert.equal(userState.globalSceneId, 3);
    } finally {
        restoreNetwork(original);
    }
});

test('服务端返回餐厅不存在时兜底为空快照，让页面展示创建入口而不是加载失败', async () => {
    await loadProto();
    const original = {
        getUserState: network.getUserState,
        getWs: network.getWs,
        loginGameScene: network.loginGameScene,
        sendMsgAsync: network.sendMsgAsync,
    };
    const { service } = installStubs({
        sendMsgAsync: (serviceName, method) => {
            if (method === 'GetRestaurant') {
                return { body: Buffer.alloc(0), meta: { error_code: 408, error_message: '餐厅不存在' } };
            }
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        },
    });
    try {
        const state = await service.getRestaurantState(undefined, 'recipes');
        assert.equal(state.restaurant?.exists, false);
        assert.equal(state.errors?.restaurant, undefined);
        assert.ok(state.catalog);
    } finally {
        restoreNetwork(original);
    }
});
