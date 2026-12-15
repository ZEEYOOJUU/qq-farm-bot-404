export {};

/**
 * 当前账号是否把“开始旅行 / 发邀请 / 接受邀请”交给主进程的联动协调器。
 * 它只影响本账号普通旅行定时任务是否让路，不属于普通旅行自动化的决策状态。
 */
let linkageOwned = false;

function setTravelLinkageOwned(value: unknown): boolean {
    linkageOwned = value === true;
    return linkageOwned;
}

function isTravelLinkageOwned(): boolean {
    return linkageOwned;
}

module.exports = {
    setTravelLinkageOwned,
    isTravelLinkageOwned,
};

