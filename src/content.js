(() => {
  const selector = "article";
  const textSelector = TWFilter.postTextSelector;
  const states = new WeakMap(),
    owners = new WeakMap(),
    controls = new WeakSet(),
    pending = new Set();
  const pressedKeys = new Set();
  let triggerArmed = false;
  let config,
    matcher,
    scheduled = false,
    invalidated = false,
    busy = false,
    captured,
    selectionFrame,
    timer,
    toastTimer,
    adaptationFailureSince,
    runtimeFailure = false;
  const host = document.createElement("div");
  host.className = "twfilter-controls";
  controls.add(host);
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent =
    ":host{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font:13px system-ui;color:#243d38}.toolbar{position:fixed;pointer-events:auto;max-width:calc(100vw - 24px);padding:8px;background:#fff;border:1px solid #cedbd3;border-radius:10px;box-shadow:0 4px 18px #0002}button{font:inherit;border:0;border-radius:6px;background:#26725b;color:white;padding:7px 11px;cursor:pointer}button:disabled{opacity:.65;cursor:default}.note{font-size:11px;max-width:280px;margin-top:5px;overflow-wrap:anywhere}.toast{position:fixed;bottom:18px;right:16px;pointer-events:auto;max-width:min(360px,calc(100vw - 32px));padding:12px;background:#183b30;color:#fff;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere}.toast button{margin:5px}[hidden]{display:none!important}";
  root.append(style);
  const toolbar = document.createElement("div");
  toolbar.className = "toolbar";
  toolbar.hidden = true;
  const add = document.createElement("button");
  add.type = "button";
  const note = document.createElement("div");
  note.className = "note";
  toolbar.append(add, note);
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.hidden = true;
  toast.setAttribute("role", "status");
  toast.setAttribute("aria-live", "polite");
  const diagnostic = document.createElement("div");
  diagnostic.className = "toast";
  diagnostic.style.bottom = "80px";
  diagnostic.setAttribute("role", "alert");
  diagnostic.hidden = true;
  root.append(toolbar, toast, diagnostic);
  function reportFailure(message, persistent = true) {
    runtimeFailure ||= persistent;
    diagnostic.textContent = message;
    diagnostic.hidden = false;
  }
  function checkAdaptation() {
    if (runtimeFailure) return;
    if (invalidated || !config?.enabled) {
      adaptationFailureSince = undefined;
      diagnostic.hidden = true;
      return;
    }
    const articles = [...document.querySelectorAll(selector)];
    // Media-only posts and loading skeletons do not prove a broken text adapter.
    const unsupported =
      articles.length > 0 &&
      !articles.some((article) => article.querySelector(textSelector)) &&
      articles.some((article) => {
        if (article.querySelector("img, video, [aria-busy=true]")) return false;
        const copy = article.cloneNode(true);
        copy
          .querySelectorAll('a, button, time, header, [role="group"]')
          .forEach((node) => node.remove());
        return Boolean(copy.textContent.trim());
      });
    if (!unsupported) {
      adaptationFailureSince = undefined;
      diagnostic.hidden = true;
    } else {
      adaptationFailureSince ??= Date.now();
      if (Date.now() - adaptationFailureSince >= 3000)
        reportFailure(
          "TWFilter 页面适配失败：检测到内容，但无法识别推文正文。划词隐藏可能不可用，请更新脚本或插件后刷新页面。",
          false,
        );
    }
  }
  document.documentElement.append(host);
  function available() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  }
  function showToast(text, refresh = false) {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    toast.hidden = false;
    if (refresh) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "刷新 X 页面";
      button.addEventListener("click", () => location.reload());
      toast.append(button);
    } else
      toastTimer = setTimeout(() => {
        toast.hidden = true;
      }, 6500);
  }
  function hideToolbar() {
    toolbar.hidden = true;
    captured = undefined;
  }
  function invalidate() {
    if (invalidated) return;
    invalidated = true;
    observer.disconnect();
    clearInterval(timer);
    pending.clear();
    hideToolbar();
    document
      .querySelectorAll("[data-twfilter-hidden]")
      .forEach((article) => article.removeAttribute("data-twfilter-hidden"));
    document
      .querySelectorAll(".twfilter-placeholder")
      .forEach((placeholder) => placeholder.remove());
    showToast("插件已更新或重新加载，请刷新 X 页面后继续划词。", true);
  }
  async function send(message) {
    try {
      if (!available()) throw Error("Extension context invalidated");
      const result = await chrome.runtime.sendMessage(message);
      if (result.error) throw Error(result.error);
      return result;
    } catch (error) {
      if (!available() || /extension context invalidated/iu.test(error.message))
        invalidate();
      throw error;
    }
  }
  function applyConfig(next) {
    if ((next.revision || 0) < (config?.revision || 0)) return;
    if (
      JSON.stringify(config?.triggerKeys || []) !==
      JSON.stringify(next.triggerKeys || [])
    ) {
      pressedKeys.clear();
      hideToolbar();
    }
    config = next;
    matcher = TWFilter.createMatcher(config);
    scan();
    checkAdaptation();
  }
  function textOf(article) {
    return [...article.querySelectorAll(textSelector)]
      .map((node) => node.textContent)
      .join("\n");
  }
  function process(article) {
    if (invalidated || !article.isConnected || !matcher) return;
    const text = textOf(article),
      identity = TWFilter.postIdentity(article);
    const signature = JSON.stringify([text, identity.author, identity.tweetId]);
    let state = states.get(article);
    if (!state) {
      state = { signature, revealed: false };
      states.set(article, state);
    }
    if (state.signature !== signature) {
      state.signature = signature;
      state.revealed = false;
    }
    const match = state.revealed ? null : matcher(text, identity.author);
    if (!match) {
      article.removeAttribute("data-twfilter-hidden");
      state.placeholder?.remove();
      return;
    }
    article.setAttribute("data-twfilter-hidden", match.type);
    if (!config.showPlaceholders) {
      state.placeholder?.remove();
      return;
    }
    if (!state.placeholder) {
      const placeholder = document.createElement("div");
      placeholder.className = "twfilter-placeholder";
      owners.set(placeholder, article);
      controls.add(placeholder);
      const shadow = placeholder.attachShadow({ mode: "closed" });
      const css = document.createElement("style");
      css.textContent =
        ":host{display:block;margin:8px 12px;font:12px system-ui;color:#6d7e77}div{display:flex;align-items:center;gap:8px;overflow-wrap:anywhere}span{flex:1;min-width:0}button{flex:none;font:inherit;border:1px solid #cedbd3;border-radius:7px;padding:5px 8px;background:#fff;color:#375d4b;cursor:pointer}";
      const panel = document.createElement("div"),
        label = document.createElement("span"),
        reveal = document.createElement("button");
      reveal.type = "button";
      reveal.textContent = "本次显示";
      reveal.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        state.revealed = true;
        enqueue(article);
      });
      panel.addEventListener("click", (event) => event.stopPropagation());
      panel.append(label, reveal);
      shadow.append(css, panel);
      state.placeholder = placeholder;
      state.label = label;
    }
    state.label.textContent =
      match.type === "word"
        ? `已隐藏 · 包含“${match.value}”`
        : `已隐藏 · 隐藏用户 @${match.value}`;
    if (article.nextSibling !== state.placeholder)
      article.after(state.placeholder);
  }
  function enqueue(article) {
    if (invalidated) return;
    pending.add(article);
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  }
  function flush() {
    scheduled = false;
    if (!available()) {
      invalidate();
      return;
    }
    for (const article of [...pending].slice(0, 20)) {
      pending.delete(article);
      try {
        process(article);
      } catch (error) {
        reportFailure(
          `TWFilter 处理推文失败：${error.message}。请更新后刷新页面。`,
        );
      }
    }
    if (pending.size) {
      scheduled = true;
      requestAnimationFrame(flush);
    }
  }
  function scan() {
    document.querySelectorAll(selector).forEach(enqueue);
  }
  const observer = new MutationObserver((records) => {
    if (!globalThis.document || invalidated) return;
    for (const record of records) {
      const element =
        record.target.nodeType === 1
          ? record.target
          : record.target.parentElement;
      const article = element?.closest(selector);
      if (article) enqueue(article);
      for (const node of record.addedNodes)
        if (node.nodeType === 1) {
          if (node.matches(selector)) enqueue(node);
          node.querySelectorAll(selector).forEach(enqueue);
        }
    }
    document
      .querySelectorAll(".twfilter-placeholder")
      .forEach((placeholder) => {
        const owner = owners.get(placeholder);
        if (!owner?.isConnected) placeholder.remove();
        else if (placeholder.previousSibling !== owner) enqueue(owner);
      });
  });
  function selectedElement(node) {
    return node?.nodeType === 1 ? node : node?.parentElement;
  }
  function updateSelection() {
    selectionFrame = undefined;
    if (busy) return;
    if (invalidated || !config?.enabled) {
      hideToolbar();
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
      hideToolbar();
      return;
    }
    const range = selection.getRangeAt(0),
      word = selection.toString().trim();
    const first = selectedElement(range.startContainer)?.closest(textSelector);
    const last = selectedElement(range.endContainer)?.closest(textSelector);
    const article = first?.closest(selector);
    if (
      !word ||
      word.length > 200 ||
      !article ||
      first !== last ||
      article.hasAttribute("data-twfilter-hidden")
    ) {
      hideToolbar();
      return;
    }
    const sameSelection =
      captured &&
      captured.article === article &&
      captured.word === word &&
      captured.startNode === range.startContainer &&
      captured.startOffset === range.startOffset &&
      captured.endNode === range.endContainer &&
      captured.endOffset === range.endOffset;
    if (!triggerArmed && !sameSelection) {
      hideToolbar();
      return;
    }
    const identity = TWFilter.postIdentity(article);
    const quote = first.closest('[data-testid="quoteTweet"], [role="link"]');
    const canIdentify =
      first === article.querySelector(textSelector) &&
      (!quote || !article.contains(quote));
    captured = {
      word,
      article,
      textElement: first,
      originalId: identity.tweetId,
      startNode: range.startContainer,
      startOffset: range.startOffset,
      endNode: range.endContainer,
      endOffset: range.endOffset,
      author: canIdentify ? identity.author : "",
      tweetId: canIdentify ? identity.tweetId : "",
    };
    add.textContent = `隐藏“${word.length > 18 ? word.slice(0, 18) + "…" : word}”`;
    add.title = `添加插件隐藏词：${word}`;
    add.disabled = false;
    note.textContent = config.alsoBlockAndMuteAuthor
      ? captured.author && captured.tweetId
        ? `同时在推特屏蔽并静音 @${captured.author}`
        : "作者无法确认，仅添加隐藏词"
      : "";
    note.hidden = !note.textContent;
    toolbar.hidden = false;
    const rect =
      range.getBoundingClientRect?.() || first.getBoundingClientRect();
    const width = toolbar.getBoundingClientRect().width || 290,
      height = toolbar.getBoundingClientRect().height || 65;
    toolbar.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    toolbar.style.top = `${Math.max(12, rect.bottom + height + 12 < window.innerHeight ? rect.bottom + 8 : rect.top - height - 8)}px`;
  }
  function scheduleSelection() {
    triggerArmed = (config?.triggerKeys || []).every((key) =>
      pressedKeys.has(key),
    );
    if (!selectionFrame)
      selectionFrame = requestAnimationFrame(updateSelection);
  }
  toolbar.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  toolbar.addEventListener("click", (event) => event.stopPropagation());
  add.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (busy || !captured) return;
    const snapshot = captured;
    if (
      !snapshot.textElement.isConnected ||
      TWFilter.postIdentity(snapshot.article).tweetId !== snapshot.originalId ||
      !TWFilter.normalize(snapshot.textElement.textContent).includes(
        TWFilter.normalize(snapshot.word),
      )
    ) {
      hideToolbar();
      showToast("推文已变化，请重新选择文字。");
      return;
    }
    busy = true;
    add.disabled = true;
    add.textContent = "正在添加…";
    try {
      const result = await send({
        type: "addSelection",
        word: snapshot.word,
        author: snapshot.author,
        tweetId: snapshot.tweetId,
      });
      applyConfig(result.config);
      let text = `已添加隐藏词“${snapshot.word}”`;
      if (result.authorResult?.error) text += `\n${result.authorResult.error}`;
      else if (result.authorResult)
        for (const [key, label] of [
          ["block", "推特屏蔽"],
          ["mute", "推特静音"],
        ])
          text += `\n${label}${result.authorResult[key]?.ok ? "成功" : `失败：${result.authorResult[key]?.error || "结果未确认"}`}`;
      showToast(text);
    } catch (error) {
      if (!invalidated) showToast(`添加失败：${error.message}`);
    } finally {
      busy = false;
      hideToolbar();
    }
  });
  for (const type of ["keydown", "keypress", "keyup"])
    window.addEventListener(
      type,
      (event) => {
        if (type === "keydown" || type === "keyup")
          TWFilter.updatePressedKeys(pressedKeys, event, type === "keydown");
        if (
          !invalidated &&
          event.composedPath().some((node) => controls.has(node))
        )
          event.stopImmediatePropagation();
      },
      { capture: true },
    );
  document.addEventListener("selectionchange", scheduleSelection);
  document.addEventListener("mouseup", scheduleSelection);
  document.addEventListener("keyup", (event) => {
    if (/^(Arrow|Home|End)/u.test(event.key)) scheduleSelection();
  });
  window.addEventListener("blur", () => {
    pressedKeys.clear();
    triggerArmed = false;
    if (!busy) hideToolbar();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      pressedKeys.clear();
      triggerArmed = false;
      if (!busy) hideToolbar();
    }
  });
  window.addEventListener(
    "scroll",
    () => {
      if (!busy) hideToolbar();
    },
    { capture: true, passive: true },
  );
  window.addEventListener("resize", () => {
    if (!busy) hideToolbar();
  });
  async function start() {
    try {
      const result = await send({ type: "get" });
      applyConfig(result.config);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["href"],
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (!invalidated && area === "local" && changes.config) {
          applyConfig(changes.config.newValue || TWFilter.defaults());
          if (!busy) scheduleSelection();
        }
      });
      timer = setInterval(() => {
        if (!available()) invalidate();
        else checkAdaptation();
      }, 1000);
    } catch (error) {
      if (!invalidated) reportFailure(`TWFilter 启动失败：${error.message}`);
    }
  }
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      observer.disconnect();
      clearInterval(timer);
    }
  });
  void start();
})();
