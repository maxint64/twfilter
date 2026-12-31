/* Serialized into X's MAIN world; only fixed native actions are permitted. */
(() => {
  async function accessPage({ mode, cursor = "-1", author, tweetId, word }) {
    const pageDocument =
      typeof unsafeWindow !== "undefined" ? unsafeWindow.document : document;
    const sources = {
      words: ["mutes/keywords/list", "muted_keywords"],
      users: ["mutes/users/list", "users"],
    };
    if (!["probe", "authorActions", ...Object.keys(sources)].includes(mode))
      return { error: "不支持的推特操作" };
    const root = pageDocument.querySelector("#react-root");
    const key = Object.keys(root || {}).find((key) =>
      key.startsWith("__reactContainer$"),
    );
    const fiber = root?.[key],
      stack = [fiber?.stateNode?.current || fiber],
      visited = new Set();
    let store, client;
    while (stack.length && visited.size < 20000 && !client) {
      const node = stack.pop();
      if (!node || visited.has(node)) continue;
      visited.add(node);
      for (const props of [node.memoizedProps, node.pendingProps]) {
        const candidate = props?.store || props?.value?.store;
        if (
          typeof candidate?.dispatch !== "function" ||
          typeof candidate?.getState !== "function"
        )
          continue;
        try {
          const extra = candidate.dispatch(
            (_dispatch, _getState, extra) => extra,
          );
          if (typeof extra?.api?.apiClient?.get === "function") {
            store = candidate;
            client = extra.api.apiClient;
            break;
          }
        } catch {
          /* Continue to the application provider. */
        }
      }
      stack.push(node.child, node.sibling);
    }
    if (!client)
      return { error: "X 网页尚未就绪或网页结构已更新", retryable: true };
    const account = () => {
      const session = store.getState()?.session;
      return String(session?.user_id || session?.userId || "");
    };
    const accountKey = account();
    if (!accountKey)
      return { error: "请先在此 Chrome 中登录 x.com", retryable: true };
    if (mode === "probe") return { accountKey };
    function failure(error) {
      const status =
        error?.status || error?.statusCode || error?.response?.status;
      const code = Number(error?.code || error?.errors?.[0]?.code);
      if (status === 429 || code === 88) return "推特请求限流，请稍后重试";
      if (status === 401 || code === 32 || code === 89)
        return "推特登录已失效，请重新登录";
      return `推特请求失败${status ? `（HTTP ${status}）` : ""}`;
    }
    if (mode === "authorActions") {
      if (
        !/^[a-z0-9_]{1,15}$/iu.test(author || "") ||
        !/^\d+$/u.test(tweetId || "") ||
        typeof word !== "string" ||
        !word.trim() ||
        word.length > 200
      )
        return { error: "无法确认所选推文作者，未执行推特操作" };
      const normalize = (text) =>
        text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
      const article = [...pageDocument.querySelectorAll("article")].find(
        (article) => {
          const link =
            article.querySelector("time")?.closest("a[href]") ||
            [...article.querySelectorAll("a[href]")].find((link) =>
              /^\/[a-z0-9_]{1,15}\/status\/\d+\/?$/iu.test(
                link.getAttribute("href"),
              ),
            );
          const id = /\/status\/(\d+)(?:\/|$)/u.exec(
            link?.getAttribute("href") || "",
          )?.[1];
          if (id !== tweetId) return false;
          const name = article.querySelector('[data-testid="User-Name"]');
          const authorLinks = name?.querySelectorAll("a[href]") || [];
          const sameAuthor =
            (!name &&
              link?.getAttribute("href").split("/status/")[0].toLowerCase() ===
                `/${author.toLowerCase()}`) ||
            [...authorLinks].some((link) => {
              try {
                return (
                  new URL(
                    link.getAttribute("href"),
                    location.origin,
                  ).pathname.toLowerCase() === `/${author.toLowerCase()}`
                );
              } catch {
                return false;
              }
            });
          const text = article.querySelector(
            '[data-testid="tweetText"], div[dir="auto"].whitespace-pre-wrap',
          );
          const quote = text?.closest(
            '[data-testid="quoteTweet"], [role="link"]',
          );
          return (
            sameAuthor &&
            text &&
            (!quote || !article.contains(quote)) &&
            normalize(text.textContent).includes(normalize(word))
          );
        },
      );
      if (!article)
        return { error: "推文已变化或无法确认作者，未执行推特操作" };
      if (typeof client.post !== "function")
        return { error: "推特客户端不支持此操作" };
      const result = {};
      // Each action is reported separately; partial success is never retried silently.
      for (const [key, path] of [
        ["block", "blocks/create"],
        ["mute", "mutes/users/create"],
      ]) {
        if (account() !== accountKey) {
          result[key] = { ok: false, error: "账号已切换，操作已停止" };
          continue;
        }
        try {
          await client.post(
            path,
            { screen_name: author, skip_status: true },
            {},
          );
          result[key] = { ok: true };
        } catch (error) {
          result[key] = { ok: false, error: failure(error) };
        }
      }
      return { accountKey, ...result };
    }
    if (typeof cursor !== "string" || cursor.length > 1024)
      return { error: "分页参数无效" };
    try {
      const [path, field] = sources[mode];
      const data = await client.get(
        path,
        mode === "words" && cursor === "-1"
          ? {}
          : { cursor, count: 200, skip_status: true, include_entities: false },
        {},
      );
      if (account() !== accountKey)
        return { error: "导入期间账号发生变化，请重新导入" };
      if (!Array.isArray(data?.[field]))
        return { error: "推特静音列表结构变化，导入未完成" };
      const values = data[field].map((entry) =>
        mode === "words" ? entry?.keyword : entry?.screen_name,
      );
      if (
        values.some(
          (value) =>
            typeof value !== "string" ||
            !value.trim() ||
            value.length > 200 ||
            (mode === "users" && !/^[a-zA-Z0-9_]{1,15}$/u.test(value)),
        )
      )
        return { error: "推特静音列表数据无效" };
      let nextCursor;
      if (typeof data.next_cursor_str === "string")
        nextCursor = data.next_cursor_str;
      else if (typeof data.next_cursor === "string")
        nextCursor = data.next_cursor;
      else if (Number.isSafeInteger(data.next_cursor))
        nextCursor = String(data.next_cursor);
      else if (
        mode === "words" &&
        data.next_cursor === undefined &&
        data.next_cursor_str === undefined
      )
        nextCursor = "0";
      else return { error: "静音用户列表缺少有效分页信息" };
      return { accountKey, values, nextCursor };
    } catch (error) {
      return { error: failure(error) };
    }
  }
  async function execute(tabId, args) {
    let timer;
    try {
      const result = await Promise.race([
        chrome.scripting.executeScript({
          target: { tabId },
          world: "MAIN",
          func: accessPage,
          args: [args],
        }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("推特请求超时，请检查结果后再重试")),
            args.mode === "authorActions" ? 45000 : 20000,
          );
        }),
      ]);
      if (!result?.[0]?.result) throw Error("无法读取 X 网页");
      return result[0].result;
    } finally {
      clearTimeout(timer);
    }
  }
  function createTransport() {
    let tabId,
      owned = false;
    return {
      async open() {
        const tabs = await chrome.tabs.query({
          url: [
            "https://x.com/*",
            "https://twitter.com/*",
            "https://www.twitter.com/*",
          ],
        });
        const existing = tabs.find((tab) => tab.active) || tabs[0];
        if (existing) tabId = existing.id;
        else {
          const tab = await chrome.tabs.create({
            url: "https://x.com/home",
            active: false,
          });
          tabId = tab.id;
          owned = true;
        }
        let last = "请先登录 x.com";
        for (let i = 0; i < 40; i++) {
          try {
            const result = await execute(tabId, { mode: "probe" });
            if (!result.error) return;
            last = result.error;
            if (!result.retryable) break;
          } catch {
            last = "无法连接 X 网页，请确认登录状态与站点访问权限";
          }
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        throw Error(last);
      },
      async read(args) {
        return await execute(tabId, args);
      },
      async close() {
        if (owned) {
          try {
            await chrome.tabs.remove(tabId);
          } catch {
            /* Already closed. */
          }
        }
      },
    };
  }
  globalThis.TWNative = { accessPage, execute, createTransport };
})();
