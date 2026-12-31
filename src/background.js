importScripts("engine.js", "native-reader.js", "account-sync.js");
const VERSION = "0.1.1";
let queue = Promise.resolve(),
  importJob;
const selectionJobs = new Map();
async function load() {
  const { config: saved } = await chrome.storage.local.get("config");
  const config = TWFilter.migrate(saved);
  if (saved?.version !== 3) await chrome.storage.local.set({ config });
  return config;
}
function validateRules(words, users) {
  if (
    !Array.isArray(words) ||
    words.length > 10000 ||
    words.some(
      (word) => typeof word !== "string" || !word.trim() || word.length > 200,
    )
  )
    throw Error("隐藏词需为 1–200 字符，最多 10000 条");
  if (
    !Array.isArray(users) ||
    users.length > 100000 ||
    users.some(
      (user) =>
        typeof user !== "string" ||
        !/^@?[a-zA-Z0-9_]{1,15}$/u.test(user.trim()),
    )
  )
    throw Error("隐藏用户格式无效，最多 100000 个");
}
async function handle(message) {
  const config = await load();
  if (message.type === "get") {
    const { importStatus } = await chrome.storage.local.get("importStatus");
    return {
      config,
      importStatus,
      backendVersion: VERSION,
      capabilities: ["selection-hide-v1"],
    };
  }
  if (message.type === "settings") {
    const keys = ["enabled", "showPlaceholders", "alsoBlockAndMuteAuthor"];
    if (
      (!keys.some((key) => key in message) && !("triggerKeys" in message)) ||
      ("triggerKeys" in message &&
        !TWFilter.validTriggerKeys(message.triggerKeys)) ||
      keys.some((key) => key in message && typeof message[key] !== "boolean")
    )
      throw Error("设置无效");
    for (const key of keys) if (key in message) config[key] = message[key];
    if ("triggerKeys" in message)
      config.triggerKeys = TWFilter.sortTriggerKeys(message.triggerKeys);
  } else if (message.type === "replaceRules") {
    validateRules(message.hiddenWords, message.hiddenUsers);
    config.hiddenWords = TWFilter.uniqueWords(message.hiddenWords);
    config.hiddenUsers = [...new Set(message.hiddenUsers.map(TWFilter.handle))];
  } else if (message.type === "addWord") {
    if (!config.enabled) throw Error("插件隐藏已关闭");
    validateRules([message.word], []);
    config.hiddenWords = TWFilter.uniqueWords([
      ...config.hiddenWords,
      message.word,
    ]);
    validateRules(config.hiddenWords, config.hiddenUsers);
  } else if (message.type === "mergeRules") {
    validateRules(message.words, message.users);
    config.hiddenWords = TWFilter.uniqueWords([
      ...config.hiddenWords,
      ...message.words,
    ]);
    config.hiddenUsers = [
      ...new Set([
        ...config.hiddenUsers,
        ...message.users.map(TWFilter.handle),
      ]),
    ];
    validateRules(config.hiddenWords, config.hiddenUsers);
  } else throw Error("插件已更新，请重新加载插件并刷新 X 页面");
  config.revision++;
  await chrome.storage.local.set({ config });
  return { config };
}
function enqueue(message) {
  const previous = queue;
  const job = (async () => {
    await previous;
    if (globalThis.TWFilterPlatform?.withRulesLock)
      return await globalThis.TWFilterPlatform.withRulesLock(() =>
        handle(message),
      );
    return await handle(message);
  })();
  queue = (async () => {
    try {
      await job;
    } catch {
      /* Errors reach the requester. */
    }
  })();
  return job;
}
const startup = (async () => {
  // Retire the old block-list sync and inactive checkpoints. No native actions.
  try {
    await chrome.alarms?.clear?.("account-sync-resume");
  } catch {
    /* The retired alarm permission may already be gone. */
  }
  await chrome.storage.local.remove(["accountSync", "accountSyncCheckpoint"]);
  const { importStatus } = await chrome.storage.local.get("importStatus");
  if (
    importStatus?.state === "running" &&
    !(await globalThis.TWFilterPlatform?.hasLiveImport?.())
  )
    await chrome.storage.local.set({
      importStatus: { state: "error", label: "上次导入已中断，请重新导入" },
    });
})();
async function addSelection(message, sender) {
  const { config } = await enqueue({ type: "addWord", word: message.word });
  if (!config.alsoBlockAndMuteAuthor) return { config };
  const author = TWFilter.handle(message.author || "");
  let sourceAllowed = false;
  try {
    sourceAllowed = ["x.com", "twitter.com", "www.twitter.com"].includes(
      new URL(sender.url).hostname,
    );
  } catch {
    /* Not a site message. */
  }
  if (
    !sourceAllowed ||
    !Number.isInteger(sender.tab?.id) ||
    (sender.frameId || 0) !== 0 ||
    !/^[a-z0-9_]{1,15}$/u.test(author) ||
    !/^\d+$/u.test(message.tweetId || "")
  )
    return {
      config,
      authorResult: { error: "无法确认作者，未执行推特屏蔽或静音" },
    };
  let authorResult;
  try {
    authorResult = await TWNative.execute(sender.tab.id, {
      mode: "authorActions",
      author,
      tweetId: message.tweetId,
      word: message.word,
    });
  } catch (error) {
    authorResult = { error: `作者操作结果未确认：${error.message}` };
  }
  // Native mute success becomes a local hidden-user rule, just as an import would.
  if (authorResult.mute?.ok) {
    const latest = await enqueue({
      type: "mergeRules",
      words: [],
      users: [author],
    });
    return { config: latest.config, authorResult };
  }
  return { config: (await enqueue({ type: "get" })).config, authorResult };
}
async function importMuted() {
  let transport;
  try {
    await startup;
    await chrome.storage.local.set({
      importStatus: { state: "running", label: "连接当前推特账号" },
    });
    transport = TWNative.createTransport();
    await transport.open();
    const data = await TWMuteImport.collect({
      read: (args) => transport.read(args),
      progress: async (status) => {
        await chrome.storage.local.set({
          importStatus: { state: "running", ...status },
        });
      },
    });
    const result = await enqueue({ type: "mergeRules", ...data });
    const importStatus = {
      state: "done",
      label: `已导入 ${data.words.length} 个推特静音词、${data.users.length} 个静音用户`,
    };
    await chrome.storage.local.set({ importStatus });
    return { ...result, importStatus };
  } catch (error) {
    await chrome.storage.local.set({
      importStatus: { state: "error", label: error.message },
    });
    return { error: error.message };
  } finally {
    try {
      await transport?.close();
    } finally {
      importJob = undefined;
    }
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  void (async () => {
    try {
      await startup;
      if (message.type === "addSelection") {
        const key = JSON.stringify([
          sender.tab?.id,
          message.tweetId,
          message.word,
        ]);
        let job = selectionJobs.get(key);
        if (!job) {
          job = addSelection(message, sender);
          selectionJobs.set(key, job);
          try {
            respond(await job);
          } finally {
            selectionJobs.delete(key);
          }
        } else respond(await job);
      } else if (message.type === "importMuted") {
        if (!importJob)
          importJob = globalThis.TWFilterPlatform?.withImportLock
            ? globalThis.TWFilterPlatform.withImportLock(importMuted)
            : importMuted();
        respond(await importJob);
      } else respond(await enqueue(message));
    } catch (error) {
      respond({ error: error.message });
    }
  })();
  return true;
});
