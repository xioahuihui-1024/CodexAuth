(() => {
  const report = (ok, detail) =>
    window.__TAURI_INTERNALS__.invoke("bridge", { op: "test:result", args: [ok, detail] });
  const sleep = () => new Promise((r) => setTimeout(r, 100));
  window.addEventListener("error", (e) => report(false, e.message));
  window.addEventListener("unhandledrejection", (e) => report(false, String(e.reason)));
  window.addEventListener("load", async () => {
    try {
      if (location.pathname.endsWith("/message-dialog.html")) {
        for (let i = 0; i < 60 && !document.querySelector("#actions button.primary-btn"); i++) await sleep();
        document.querySelector("#actions button.primary-btn").click();
        return;
      }
      if (location.pathname.endsWith("/workspace.html")) {
        const invoke = (...args) => window.__TAURI_INTERNALS__.invoke("bridge", { op:"workspace:action", args });
        const ids=Array.from({length:3},()=>crypto.randomUUID());
        for (const id of ids) {
          const snapshot=await invoke("open",id);
          if (snapshot.id!==id || snapshot.live.length>2) throw Error("Workspace activation");
        }
        await invoke("check-panel", true);
        try {
          await invoke("open", ids[0]);
          throw Error("Workspace allowed navigation while model checks were open");
        } catch (error) {
          if (String(error).includes("allowed navigation")) throw error;
        }
        await invoke("check-panel", false);
        const zoomed=await invoke("zoom",125);
        if (zoomed.zoom!==125) throw Error("Workspace native zoom");
        if ((await invoke("open",ids[1])).zoom!==100) throw Error("Workspace zoom was shared");
        if ((await invoke("open",ids[2])).zoom!==125) throw Error("Workspace zoom did not survive switching");
        await invoke("downloads");
        await invoke("downloads");
        if ((await invoke("stop-loading")).loading) throw Error("Workspace stop loading");
        const status=await invoke("status");
        if (status.live.join()!==ids.slice(1).join()) throw Error("Workspace eviction");
        if ((await invoke("pause")).live.length) throw Error("Workspace sleep");
        await report(true);
        return;
      }
      const s = await window.codexAuth.getState();
      if (s.accounts.length) throw Error("Unexpected non-empty test profile");
      for (let i = 0; i < 100 && !document.querySelector("#accountList")?.childElementCount; i++) await sleep();
      if (!document.querySelector("#accountList")?.childElementCount) throw Error("Account list did not render");
      const tab = document.querySelector("#usageTab");
      if (tab) {
        if (s.settings.trayQuotaMode !== "follow" || s.settings.lastProvider !== "codex")
          throw Error("Unexpected default quota display");
        for (const trayQuotaMode of ["gravity", "codex", "follow"]) {
          const updated = await window.codexAuth.updateSettings({ trayQuotaMode });
          if (updated.settings.trayQuotaMode !== trayQuotaMode || updated.settings.lastProvider !== "codex")
            throw Error("Quota display setting was not applied independently of the panel");
        }
        const controls = document.querySelectorAll(".window-controls button:not([hidden])");
        const width = document.querySelector(".window-titlebar").offsetWidth;
        if (window.codexAuth.platform === "win32" ? controls.length !== 3 || width + 138 !== innerWidth : width)
          throw Error("Unexpected main title bar");
        tab.click();
        for (let i = 0; i < 60 && document.querySelector("#quotaSource").textContent === "--"; i++) await sleep();
        if (
          tab.getAttribute("aria-selected") !== "true" ||
          document.querySelector("#quotaSource").textContent === "--"
        )
          throw Error("Usage view did not render");
      }
      if (location.pathname.endsWith("/widget.html") && window.codexAuth.platform === "darwin") {
        if (innerWidth !== 288) throw Error("Unexpected macOS widget width");
        await window.codexAuth.fitMacPanel(450);
        await sleep();
        if (innerWidth !== 288) throw Error("macOS widget width changed on content fit");
      }
      if (location.pathname.endsWith("/widget.html") && window.codexAuth.platform === "win32") {
        const api = window.codexAuth;
        await api.startWidgetResize("nw");
        await api.setWidgetTopmost(true);
        if (!(await api.getWidgetTopmost()).pinned || (await api.startWidgetResize("nw")).ok ||
            (await api.updateWidgetResize(0,0)).ok || (await api.collapseWidgetDock()).ok)
          throw Error("Pinned widget accepted movement");
        await api.setWidgetTopmost(false);
        const before = innerWidth;
        if (!(await api.startWidgetResize("e")).ok) throw Error("Unpin did not restore resizing");
        const delta = before < 450 ? 48 : -48;
        await api.updateWidgetResize(Math.round(delta * devicePixelRatio),0);
        for (let i=0; i<20 && innerWidth===before; i++) await sleep();
        if (Math.abs(innerWidth-before-delta)>2) throw Error("Widget resize did not change width");
        await api.updateWidgetResize(0,0);
        await api.endWidgetResize();
      }
      await report(true);
    } catch (e) {
      await report(false, String(e));
    }
  });
})();
