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
  const profile = first('[data-testid="accounts-profile-button"],[data-testid="profile-button"]');
  if (!profile) return {state:"wait"};
  const editor = first("#prompt-textarea");
  const picker = first('[data-testid="model-switcher-dropdown-button"]');
  if (!editor || !usable(picker)) return {state:"wait"};
  const menu = first('[role="menu"], [role="listbox"]');
  if (!state.selected) {
    if (currentMatches(picker) && !menu) {
      state.selected = true;
    } else if (menu) {
      const options = [...menu.querySelectorAll('[role="menuitem"],[role="menuitemradio"],[role="option"]')].filter(usable);
      const selected = options.filter(currentMatches);
      if (selected.length === 1) {
        selected[0].click();
        state.selected = true;
      } else if (options.length) {
        return {state:"model-missing"};
      }
      return {state:"wait"};
    } else {
      picker.click();
      return {state:"wait"};
    }
  }
  if (menu) return {state:"wait"};
  // Refuse a conversation if the app did not apply the chosen model.
  if (!currentMatches(picker)) {
    state.unconfirmedSince ??= Date.now();
    return {state:Date.now()-state.unconfirmedSince>4000?"model-missing":"wait"};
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
