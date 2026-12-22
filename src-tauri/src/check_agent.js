function (input) {
  if (location.origin !== "https://chatgpt.com") return {state:"sign-in"};

  const normalized = value => String(value ?? "").replace(/\s+/g," ").trim();
  const visible = el => el?.isConnected && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden";
  const usable = el => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const label = el => normalized(el?.innerText?.split("\n")[0] || el?.getAttribute("aria-label"));
  const first = query => [...document.querySelectorAll(query)].find(visible);
  const state = globalThis.__capyModelCheck ??= {selected:false,sent:false};

  if (first('iframe[src*="challenges.cloudflare.com"], #challenge-running, #cf-challenge-running')) {
    return {state:"challenge"};
  }
  if (first('[data-testid="login-button"], [data-testid="signup-button"]')) return {state:"sign-in"};

  const users = [...document.querySelectorAll('[data-message-author-role="user"]')];
  const model = normalized(input.model).toLowerCase();
  const currentMatches = el => [label(el), el?.getAttribute("aria-label"), el?.getAttribute("data-model-id")]
    .filter(Boolean).some(value => normalized(value).toLowerCase() === model);
  if (users.length) {
    if (users.length !== 1 || normalized(users[0].innerText) !== normalized(input.prompt)) {
      return {state:"page-error"};
    }
    const messages = [...document.querySelectorAll('[data-message-author-role="assistant"]')];
    const last = messages.at(-1);
    if (!last || first('[data-testid="stop-button"]') || last.closest('[data-is-streaming="true"]')) {
      state.snapshot = null;
      return {state:"sent"};
    }
    const content = last.querySelector(".markdown") ?? last;
    const codes = [...content.querySelectorAll("pre code")];
    const drawing = codes.map(code=>code.textContent.trim()).filter(code=>/<svg(?=\s|>)/i.test(code)).at(-1);
    const answer = drawing || content.innerText?.trim() || "";
    if (!answer) return {state:"sent"};
    if (answer.length > 256 * 1024) return {state:"page-error"};
    if (state.snapshot !== answer) {
      state.snapshot=answer;
      state.stableSince=Date.now();
      return {state:"sent"};
    }
    if (Date.now()-state.stableSince < 2600) return {state:"sent"};
    return {state:"done",answer,model:last.getAttribute("data-message-model-slug")};
  }

  if (input.pollOnly || state.sent) return {state:"sent"};
  if (location.pathname !== "/") return {state:"page-error"};
  const profile = first('[data-testid="accounts-profile-button"],[data-testid="profile-button"],[data-testid="sidebar-profile-button"],button[aria-label="Open profile menu"],button[aria-label="打开个人资料菜单"]');
  if (!profile) return {state:"wait"};
  const editor = first("#prompt-textarea");
  const namedPicker = () => first('[data-testid="model-switcher-dropdown-button"],[data-testid="model-picker-dropdown-button"]');
  const effortPicker = () => first('[data-testid="thinking-effort-toggle"],[data-testid="thinking-time-dropdown-button"],[data-testid="reasoning-effort-selector"],[data-testid="composer-thinking-effort-button"],button[aria-label="Thinking level"],button[aria-label="Reasoning level"],button[aria-label="推理强度"],button[aria-label="思考级别"]');
  if (!editor) return {state:"wait"};
  if (!state.selected && !usable(namedPicker())) {
    const trigger=effortPicker();
    const switchModel=[...document.querySelectorAll('button,[role="button"]')].find(el=>
      usable(el) && /^(select model|choose model|选择模型|切换模型)$/i.test(label(el)));
    if (switchModel && !state.openingModel) {state.openingModel=true;switchModel.click();}
    else if (usable(trigger) && !state.openingEffort) {state.openingEffort=true;trigger.click();}
  }
  const picker=namedPicker();
  const menu = [...document.querySelectorAll('[role="menu"],[role="listbox"]')].filter(visible).at(-1);
  const options = scope => scope ? [...scope.querySelectorAll('[role="menuitem"],[role="menuitemradio"],[role="option"]')].filter(usable) : [];
  if (!state.selected && input.catalog && !model) {
    if (menu && (state.openingModel || usable(picker))) {
      const choices=options(menu).filter(el=>!el.getAttribute("aria-haspopup") &&
        !/^(configure|settings|older models|legacy models|auto.switch|配置|设置|旧版模型|自动切换)/i.test(label(el)))
        .map(label).filter(Boolean);
      if(choices.length)return {state:"catalog",choices:[...new Set(choices)]};
    } else if (usable(picker)) {
      picker.click();
    }
    return {state:"wait"};
  }
  if (!usable(picker) && !menu && !state.selected) return {state:"wait"};
  if (!state.selected) {
    if (currentMatches(picker) && !menu) {
      state.selected = true;
    } else if (menu) {
      const offered = options(menu);
      const selected = offered.filter(currentMatches);
      if (selected.length === 1) {
        selected[0].click();
        state.selected = true;
      } else if (offered.length && (!state.openingEffort || state.openingModel)) {
        return {state:"model-missing"};
      }
      return {state:"wait"};
    } else {
      picker?.click();
      return {state:"wait"};
    }
  }
  if (menu && !state.effortOpened) return {state:"wait"};
  // Refuse a conversation if the app did not apply the chosen model.
  if (!currentMatches(picker)) {
    state.unconfirmedSince ??= Date.now();
    return {state:Date.now()-state.unconfirmedSince>4000?"model-missing":"wait"};
  }

  if (input.catalog || input.effort) {
    const effort = effortPicker();
    const currentEffort = () => normalized(effort?.getAttribute("aria-valuetext") ||
      effort?.getAttribute("data-effort") || label(effort));
    if (!state.effortConfirmed) {
      if (!input.catalog && !menu && currentEffort()===input.effort) {
        state.effortConfirmed=true;
      } else if (state.effortChosen && !menu) {
        state.effortUnconfirmedSince ??= Date.now();
        return {state:Date.now()-state.effortUnconfirmedSince>3500?"effort-missing":"wait"};
      } else if (menu && state.effortOpened) {
        const levels=options(menu);
        if (input.catalog && levels.length) return {state:"catalog",choices:[...new Set(levels.map(label).filter(Boolean))]};
        const match=levels.filter(el=>label(el)===input.effort);
        if (match.length===1 && !state.effortChosen) {state.effortChosen=true;match[0].click();}
        else if (!input.catalog && levels.length && !state.effortChosen) return {state:"effort-missing"};
        return {state:"wait"};
      } else if (!usable(effort)) {
        return input.catalog?{state:"catalog",choices:[]}:{state:"effort-missing"};
      } else if (!state.effortOpened) {
        state.effortOpened=true;
        effort.click();
        return {state:"wait"};
      } else {
        return {state:"wait"};
      }
    }
  }

  const currentDraft = () => normalized(editor.value ?? editor.innerText);
  if (!state.filled) {
    if (currentDraft()) return {state:"draft"};
    editor.focus();
    if (editor instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(editor,input.prompt);
      editor.dispatchEvent(new Event("input",{bubbles:true}));
    } else if (editor.isContentEditable) {
      document.execCommand("insertText",false,input.prompt);
    } else {
      return {state:"page-error"};
    }
    state.filled=true;
    return {state:"wait"};
  }
  if (currentDraft() !== normalized(input.prompt)) return {state:"draft"};
  const send = first('[data-testid="send-button"]');
  if (!usable(send)) return {state:"wait"};
  state.sent=true;
  send.click();
  return {state:"sent"};
}
