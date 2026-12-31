/* Local literal rules. No model, similarity matching, or network access. */
(() => {
  const normalize = (text) =>
    String(text).normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
  const handle = (text) => String(text).trim().replace(/^@/u, "").toLowerCase();
  function uniqueWords(values) {
    const seen = new Set();
    return values
      .map((value) => String(value).trim())
      .filter((value) => {
        const key = normalize(value);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }
  function canonicalKey(code) {
    if (/^(Control|Alt|Shift|Meta)(Left|Right)$/u.test(code))
      return code.replace(/(Left|Right)$/u, "");
    return code;
  }
  function validTriggerKeys(keys) {
    return (
      Array.isArray(keys) &&
      keys.length <= 3 &&
      new Set(keys).size === keys.length &&
      keys.every(
        (key) =>
          typeof key === "string" &&
          /^[A-Za-z][A-Za-z0-9]{0,24}$/u.test(key) &&
          canonicalKey(key) === key &&
          !["Unidentified", "Process", "Dead"].includes(key),
      )
    );
  }
  function sortTriggerKeys(keys) {
    const order = ["Control", "Alt", "Shift", "Meta"];
    const rank = (key) => (order.includes(key) ? order.indexOf(key) : 4);
    return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  }
  function keyCode(event) {
    if (event.isComposing || event.key === "Process" || event.key === "Dead")
      return "";
    let code = event.code;
    if (!code)
      code = /^[a-z]$/iu.test(event.key || "")
        ? `Key${event.key.toUpperCase()}`
        : /^\d$/u.test(event.key || "")
          ? `Digit${event.key}`
          : event.key === " "
            ? "Space"
            : event.key;
    code = canonicalKey(code || "");
    return validTriggerKeys([code]) ? code : "";
  }
  function updatePressedKeys(pressed, event, down) {
    for (const [key, flag] of [
      ["Control", "ctrlKey"],
      ["Alt", "altKey"],
      ["Shift", "shiftKey"],
      ["Meta", "metaKey"],
    ]) {
      if (event[flag]) pressed.add(key);
      else pressed.delete(key);
    }
    const code = keyCode(event);
    if (code && !["Control", "Alt", "Shift", "Meta"].includes(code)) {
      if (down) pressed.add(code);
      else pressed.delete(code);
    }
  }
  function triggerLabel(keys) {
    const labels = {
      Control: "Ctrl",
      Alt: "Alt",
      Shift: "Shift",
      Meta: "Win / Cmd",
      Space: "空格",
      ArrowUp: "↑",
      ArrowDown: "↓",
      ArrowLeft: "←",
      ArrowRight: "→",
    };
    return keys.length
      ? sortTriggerKeys(keys)
          .map((key) => labels[key] || key.replace(/^(Key|Digit)/u, ""))
          .join(" + ")
      : "直接划词";
  }
  function defaults() {
    return {
      version: 3,
      revision: 0,
      enabled: true,
      showPlaceholders: true,
      alsoBlockAndMuteAuthor: false,
      triggerKeys: [],
      hiddenWords: [],
      hiddenUsers: [],
    };
  }
  function migrate(old = {}) {
    if (!old || typeof old !== "object") return defaults();
    if (old.version === 3)
      return {
        ...defaults(),
        revision:
          Number.isSafeInteger(old.revision) && old.revision >= 0
            ? old.revision
            : 0,
        enabled: old.enabled !== false,
        showPlaceholders: old.showPlaceholders !== false,
        alsoBlockAndMuteAuthor: old.alsoBlockAndMuteAuthor === true,
        triggerKeys: validTriggerKeys(old.triggerKeys)
          ? sortTriggerKeys(old.triggerKeys)
          : [],
        hiddenWords: uniqueWords(old.hiddenWords || []),
        hiddenUsers: [...new Set((old.hiddenUsers || []).map(handle))],
      };
    return {
      ...defaults(),
      enabled: old.enabled !== false,
      hiddenWords: uniqueWords([
        ...(old.importedWords || []),
        ...(old.categories || [])
          .filter((c) => c.enabled)
          .flatMap((c) => c.keywords || []),
      ]),
      hiddenUsers: [
        ...new Set(
          (old.importedUsers || [])
            .map(handle)
            .filter((user) => /^[a-z0-9_]{1,15}$/u.test(user)),
        ),
      ],
    };
  }
  function createMatcher(config) {
    const users = new Set(config.hiddenUsers.map(handle));
    const words = config.hiddenWords
      .map((word) => ({ word, normalized: normalize(word) }))
      .filter((item) => item.normalized);
    return (text, author = "") => {
      if (!config.enabled) return null;
      if (author && users.has(handle(author)))
        return { type: "user", value: handle(author) };
      const normalized = normalize(text);
      for (const item of words)
        if (normalized.includes(item.normalized))
          return { type: "word", value: item.word };
      return null;
    };
  }
  function exportRules(config, date = new Date()) {
    return {
      format: "twfilter-hidden-rules",
      version: 1,
      exportedAt: date.toISOString(),
      hiddenWords: [...config.hiddenWords],
      hiddenUsers: [...config.hiddenUsers],
    };
  }
  function profileHandle(href, base = "https://x.com") {
    try {
      const url = new URL(href, base);
      if (!["x.com", "twitter.com", "www.twitter.com"].includes(url.hostname))
        return "";
      return (
        /^\/([a-zA-Z0-9_]{1,15})\/?$/u.exec(url.pathname)?.[1].toLowerCase() ||
        ""
      );
    } catch {
      return "";
    }
  }
  // X serves both the legacy React layout and the newer x-web layout.
  const postTextSelector =
    '[data-testid="tweetText"], div[dir="auto"].whitespace-pre-wrap';
  function postIdentity(article) {
    const name = article.querySelector('[data-testid="User-Name"]');
    let author = "";
    for (const link of name?.querySelectorAll("a[href]") || []) {
      author = profileHandle(link.getAttribute("href"));
      if (author) break;
    }
    const permalink =
      article.querySelector("time")?.closest("a[href]") ||
      [...article.querySelectorAll("a[href]")].find((link) =>
        /^\/[a-z0-9_]{1,15}\/status\/\d+\/?$/iu.test(link.getAttribute("href")),
      );
    const match = /\/(?:[^/]+)\/status\/(\d+)(?:\/|$)/u.exec(
      permalink?.getAttribute("href") || "",
    );
    if (!author && match)
      author = profileHandle(
        permalink.getAttribute("href").split("/status/")[0],
      );
    return { author, tweetId: match?.[1] || "" };
  }
  globalThis.TWFilter = {
    normalize,
    validTriggerKeys,
    sortTriggerKeys,
    keyCode,
    updatePressedKeys,
    triggerLabel,
    handle,
    uniqueWords,
    defaults,
    migrate,
    createMatcher,
    exportRules,
    profileHandle,
    postIdentity,
    postTextSelector,
  };
})();
