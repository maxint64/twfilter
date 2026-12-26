/* Private compatibility layer; never assigns to the page's window.chrome. */
const storageListeners = new Set(),
  messageListeners = new Set();
const runtimeId = "twfilter-userscript";
// GM configuration may be a sandbox proxy, which structuredClone cannot copy.
const copy = (value) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const GMStorage = {
  async get(key) {
    if (typeof GM !== "undefined" && typeof GM.getValue === "function")
      return await GM.getValue(key);
    if (typeof GM_getValue === "function") return GM_getValue(key);
    throw Error("油猴存储接口不可用，请完整替换脚本并保存");
  },
  async set(key, value) {
    if (typeof GM !== "undefined" && typeof GM.setValue === "function")
      return await GM.setValue(key, value);
    if (typeof GM_setValue === "function") return GM_setValue(key, value);
    throw Error("油猴存储接口不可用");
  },
  async remove(key) {
    if (typeof GM !== "undefined" && typeof GM.deleteValue === "function")
      return await GM.deleteValue(key);
    if (typeof GM_deleteValue === "function") return GM_deleteValue(key);
    throw Error("油猴存储接口不可用");
  },
};
function notifyStorage(key, oldValue, newValue) {
  for (const listener of storageListeners)
    listener(
      { [key]: { oldValue: copy(oldValue), newValue: copy(newValue) } },
      "local",
    );
}
if (typeof GM_addValueChangeListener === "function")
  for (const key of ["config", "importStatus"])
    GM_addValueChangeListener(key, (_key, oldValue, newValue, remote) => {
      if (remote) notifyStorage(key, oldValue, newValue);
    });
let lockManager;
try {
  lockManager = navigator.locks;
} catch {
  /* Local storage still works. */
}
globalThis.TWFilterPlatform = {
  async withRulesLock(action) {
    return lockManager?.request
      ? await lockManager.request("twfilter-userscript-rules", action)
      : await action();
  },
  async withImportLock(action) {
    return lockManager?.request
      ? await lockManager.request("twfilter-userscript-import", action)
      : await action();
  },
  async hasLiveImport() {
    if (!lockManager?.query) return false;
    const locks = await lockManager.query();
    return locks.held.some(
      (lock) => lock.name === "twfilter-userscript-import",
    );
  },
};
const chrome = {
  storage: {
    local: {
      async get(key) {
        return { [key]: copy(await GMStorage.get(key)) };
      },
      async set(values) {
        for (const [key, value] of Object.entries(values)) {
          const oldValue = await GMStorage.get(key);
          await GMStorage.set(key, copy(value));
          notifyStorage(key, oldValue, value);
        }
      },
      async remove(keys) {
        for (const key of keys) await GMStorage.remove(key);
      },
    },
    onChanged: {
      addListener(listener) {
        storageListeners.add(listener);
      },
    },
  },
  runtime: {
    id: runtimeId,
    reload() {
      location.reload();
    },
    onMessage: {
      addListener(listener) {
        messageListeners.add(listener);
      },
    },
    async sendMessage(message) {
      const listener = [...messageListeners][0];
      if (!listener) throw Error("脚本尚未就绪，请刷新页面");
      return await new Promise((resolve) => {
        listener(
          copy(message),
          { id: runtimeId, url: location.href, tab: { id: 1 }, frameId: 0 },
          (result) => resolve(copy(result)),
        );
      });
    },
  },
  tabs: {
    async query() {
      return [{ id: 1, active: true }];
    },
    async create() {
      throw Error("请在已登录的 X 页面使用油猴菜单导入");
    },
    async remove() {},
  },
  scripting: {
    async executeScript({ func, args }) {
      return [{ result: copy(await func(...args)) }];
    },
  },
};
