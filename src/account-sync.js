/* Import native mute lists only. No block-list reads and no automatic retries. */
(() => {
  async function collect({
    read,
    progress = async () => {},
    maxPages = 100,
    maxItems = 10000,
  }) {
    const probe = await read({ mode: "probe" });
    if (probe.error || !probe.accountKey)
      throw Error(probe.error || "请先登录 x.com");
    const account = probe.accountKey,
      output = { words: [], users: [] },
      counts = {};
    for (const mode of ["words", "users"]) {
      let cursor = "-1",
        completed = false;
      const seen = new Set(),
        values = new Set();
      for (let page = 0; page < maxPages; page++) {
        if (seen.has(cursor)) throw Error("推特分页重复，导入未完成");
        seen.add(cursor);
        await progress({
          label: mode === "words" ? "导入推特静音词" : "导入推特静音用户",
          counts: { ...counts, [mode]: values.size },
        });
        const data = await read({ mode, cursor });
        if (data.error) throw Error(data.error);
        if (data.accountKey !== account)
          throw Error("导入期间账号发生变化，请重新导入");
        if (
          !Array.isArray(data.values) ||
          typeof data.nextCursor !== "string" ||
          data.nextCursor.length > 1024
        )
          throw Error("推特分页结构变化，导入未完成");
        for (const value of data.values) {
          if (
            typeof value !== "string" ||
            !value.trim() ||
            value.length > 200 ||
            (mode === "users" && !/^[a-zA-Z0-9_]{1,15}$/u.test(value))
          )
            throw Error("推特静音列表数据无效");
          values.add(mode === "users" ? value.toLowerCase() : value.trim());
          if (values.size > maxItems) throw Error("静音列表超过导入上限");
        }
        cursor = data.nextCursor;
        if (cursor === "0" || cursor === "") {
          completed = true;
          break;
        }
      }
      if (!completed) throw Error("静音列表分页超过上限");
      output[mode] = [...values];
      counts[mode] = values.size;
    }
    const final = await read({ mode: "probe" });
    if (final.error || final.accountKey !== account)
      throw Error("导入期间账号发生变化，请重新导入");
    return output;
  }
  globalThis.TWMuteImport = { collect };
})();
