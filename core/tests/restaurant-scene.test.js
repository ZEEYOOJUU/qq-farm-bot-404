const assert = require('node:assert/strict');
const test = require('node:test');

const network = require('../dist/utils/network');
const { loadProto, types } = require('../dist/utils/proto');

// 进入餐厅前必须 PlayerSceneLogin(3)，并在结束后恢复原场景（通常是农场 1）。
test('餐厅读取会切入餐厅场景 3 并在完成后恢复原场景', async () => {
    await loadProto();

    const sceneCalls = [];
    const userState = { globalSceneId: 1 };
    const fakeSocket = {};
    const rpcCalls = [];
    const { sendMsgAsync } = network;
    const originalGetUserState = network.getUserState;
    const originalGetWs = network.getWs;
    const originalLoginGameScene = network.loginGameScene;
    const originalSend = network.sendMsgAsync;
    try {
        network.getUserState = () => userState;
        network.getWs = () => fakeSocket;
        network.loginGameScene = async (scene) => {
            sceneCalls.push(scene);
            userState.globalSceneId = scene;
            return { global_scene_id: scene };
        };
        network.sendMsgAsync = async (service, method) => {
            rpcCalls.push(`${service}.${method}`);
            if (method === 'GetRestaurant') {
                const body = types.RestaurantGetRestaurantReply.encode(types.RestaurantGetRestaurantReply.fromObject({
                    restaurant: { profile: { name: '场景测试餐厅', level: '2' }, status: 2 },
                })).finish();
                return { body: Buffer.from(body), meta: { error_code: 0 } };
            }
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        };
        // 重新加载服务模块，让去结构的 sendMsgAsync 拿到测试桩。
        delete require.cache[require.resolve('../dist/services/restaurant')];
        const service = require('../dist/services/restaurant');
        const state = await service.getRestaurantState();
        assert.deepEqual(sceneCalls, [3, 1]);
        assert.equal(state.restaurant?.exists, true);
        assert.equal(state.restaurant?.profile?.name, '场景测试餐厅');
        assert.ok(rpcCalls.includes('gamepb.restaurantpb.RestaurantService.GetRestaurant'));
        assert.equal(userState.globalSceneId, 1);
    } finally {
        network.getUserState = originalGetUserState;
        network.getWs = originalGetWs;
        network.loginGameScene = originalLoginGameScene;
        network.sendMsgAsync = originalSend;
        void sendMsgAsync;
        delete require.cache[require.resolve('../dist/services/restaurant')];
    }
});

test('餐厅读取优先使用 PlayerSceneLogin(3) 的 restaurant_scene_ext_data 快照', async () => {
    await loadProto();
    const sceneCalls = [];
    const rpcCalls = [];
    const userState = { globalSceneId: 1 };
    const fakeSocket = {};
    const originalGetUserState = network.getUserState;
    const originalGetWs = network.getWs;
    const originalLoginGameScene = network.loginGameScene;
    const originalSend = network.sendMsgAsync;
    try {
        const extBytes = Buffer.from(types.RestaurantSceneExtData.encode(types.RestaurantSceneExtData.fromObject({
            restaurant: {
                profile: { name: '齐鲁馆', level: '4', exp: '21230', created_at: '1798438642434', character_id: '1' },
                status: 2,
            },
        })).finish());
        network.getUserState = () => userState;
        network.getWs = () => fakeSocket;
        network.loginGameScene = async (scene) => {
            sceneCalls.push(scene);
            userState.globalSceneId = scene;
            if (scene === 3) return { global_scene_id: 3, restaurant_scene_ext_data: extBytes };
            return { global_scene_id: scene };
        };
        network.sendMsgAsync = async (service, method) => {
            rpcCalls.push(`${service}.${method}`);
            if (method === 'GetRestaurant') throw new Error('不应在已有场景快照时调用 GetRestaurant');
            return { body: Buffer.alloc(0), meta: { error_code: 0 } };
        };
        delete require.cache[require.resolve('../dist/services/restaurant')];
        const service = require('../dist/services/restaurant');
        const state = await service.getRestaurantState();
        assert.deepEqual(sceneCalls, [3, 1]);
        assert.equal(state.restaurant?.exists, true);
        assert.equal(state.restaurant?.profile?.name, '齐鲁馆');
        assert.equal(state.restaurant?.profile?.level, '4');
        assert.ok(!rpcCalls.includes('gamepb.restaurantpb.RestaurantService.GetRestaurant'));
        assert.equal(userState.globalSceneId, 1);
    } finally {
        network.getUserState = originalGetUserState;
        network.getWs = originalGetWs;
        network.loginGameScene = originalLoginGameScene;
        network.sendMsgAsync = originalSend;
        delete require.cache[require.resolve('../dist/services/restaurant')];
    }
});
