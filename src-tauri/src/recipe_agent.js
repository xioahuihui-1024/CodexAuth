function (p) {
  try {
    const G = globalThis.__capySwitchRecipe = globalThis.__capySwitchRecipe || {};
    const norm = value => String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    const bodyText = () => norm(document.body && (document.body.innerText || document.body.textContent)).slice(0, 30000);
    const visible = el => {
      if (!el || !el.isConnected || el.hidden) return false;
      try {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" &&
          Number(style.opacity || 1) !== 0 && rect.width > 0 && rect.height > 0;
      } catch { return false; }
    };
    const usable = el => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
    const label = el => norm(el.innerText || el.value || el.getAttribute("aria-label") || "");
    const click = el => {
      try { el.scrollIntoView({ block: "center", inline: "center" }); } catch { /* optional */ }
      try { el.focus({ preventScroll: true }); } catch { /* optional */ }
      el.click();
    };
    const setValue = (el, value) => {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) desc.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const laterClick = (button, delay) => {
      if (!button) return;
      setTimeout(() => {
        try {
          if (button.isConnected && !button.disabled && button.getAttribute("aria-disabled") !== "true") click(button);
        } catch { /* navigation may have replaced the document */ }
      }, delay);
    };
    const editableInputs = () => Array.from(document.querySelectorAll("input")).filter(el => {
      if (!visible(el) || el.readOnly || el.disabled) return false;
      const type = String(el.type || "text").toLowerCase();
      return !["hidden", "checkbox", "radio", "submit", "button", "file", "range", "color"].includes(type);
    });
    const clickables = () => Array.from(document.querySelectorAll(
      'button,[role="button"],a[href],input[type="submit"],input[type="button"]'
    )).filter(usable);
    const submitButton = scope => {
      if (!scope || !scope.querySelectorAll) return null;
      const buttons = Array.from(scope.querySelectorAll('button,input[type="submit"],input[type="button"],[role="button"]')).filter(usable);
      const bad = /google|apple|microsoft|facebook|github|passkey|single sign|sso|phone|meta|sign ?up|create (account|a password)|register|forgot|reset|show|hide|cancel|back|close|register|注册|取消|返回|关闭|忘记|重置|显示|隐藏|how (?:to|do)|can'?t find|no code|trouble|need help|learn more|what is|why|doesn.?t|如何|怎么|找不到|帮助|了解|为什么|什么是|没有收到/i;
      const wanted = /continue|next|log ?in|sign ?in|submit|verify|confirm|done|继续|下一步|登录|验证|确认|完成/i;
      const text = el => label(el).toLowerCase();
      const explicit = buttons.find(el => {
        const t = text(el);
        return (el.tagName === "INPUT" || el.getAttribute("type") === "submit") && !bad.test(t);
      });
      if (explicit) return explicit;
      return buttons.find(el => wanted.test(text(el)) && !bad.test(text(el))) || null;
    };
    const dismissHelp = () => {
      const modal = Array.from(document.querySelectorAll('[role="dialog"],dialog,[aria-modal="true"]')).find(visible);
      if (!modal) return false;
      const buttons = Array.from(modal.querySelectorAll('button,[role="button"],a[href]')).filter(usable);
      const target = buttons.find(el => /^(知道了|知道了|明白了|好的|关闭|got it|i got it|ok|okay|close|dismiss)$/i.test(label(el)));
      if (!target) return false;
      click(target);
      return true;
    };

    const emailInput = inputs => inputs.find(el => {
      if (String(el.type || "").toLowerCase() === "password") return false;
      const attrs = [el.name, el.id, el.getAttribute("autocomplete"), el.getAttribute("placeholder"), el.getAttribute("aria-label")].join(" ").toLowerCase();
      return String(el.type || "").toLowerCase() === "email" ||
        /(^|\s)(email|username)(\s|$)/.test(attrs) || /e-?mail|邮箱|电子邮件/.test(attrs);
    });
    const passwordInput = inputs => inputs.find(el => String(el.type || "").toLowerCase() === "password");

    const choosePasswordButton = () => clickables().find(el => {
      const text = label(el).toLowerCase();
      if (!text || text.length > 90) return false;
      if (/forgot|reset|show|hide|manager|忘记|重置|显示|隐藏|管理/.test(text)) return false;
      if (/使用.{0,8}密码|密码登录|改用.{0,6}密码|输入.{0,6}密码/.test(text)) return true;
      if (/password/.test(text) && /(use|instead|continue|with|login|log in|sign in|enter)/.test(text)) return true;
      return false;
    });
    const loginLink = () => clickables().find(el => {
      const text = label(el).toLowerCase();
      if (/google|apple|microsoft|facebook|github|phone|passkey/.test(text)) return false;
      return /^(log ?in|sign ?in|登录|登入)(\s|$)/.test(text) && !/sign ?up|注册/.test(text);
    });
    const otpFields = inputs => {
      const attr = el => [el.name, el.id, el.getAttribute("autocomplete"), el.getAttribute("inputmode"),
        el.getAttribute("placeholder"), el.getAttribute("aria-label")].join(" ").toLowerCase();
      const candidates = inputs.filter(el => {
        const type = String(el.type || "text").toLowerCase();
        if (!["text", "tel", "number", "search", ""].includes(type)) return false;
        const attrs = attr(el);
        const name = String(el.name || el.id || "").toLowerCase();
        return el.getAttribute("autocomplete") === "one-time-code" ||
          /one[- ]?time|otp|totp|verification.?code|verify.?code|security.?code|two.?factor|验证码|动态码|安全码/.test(attrs) ||
          /^(code|otp|totp|pin|mfa)$/.test(name) || /6[- ]?digit/.test(attrs);
      });
      if (candidates.length) return { kind: candidates.length > 1 && candidates.every(el => el.maxLength === 1) ? "segmented" : "single", fields: candidates.slice(0, 8) };
      const segmented = inputs.filter(el => el.maxLength === 1 &&
        ["text", "tel", "number", ""].includes(String(el.type || "text").toLowerCase()) &&
        (/numeric|tel/.test(String(el.getAttribute("inputmode") || "").toLowerCase()) || /^\d+$/.test(el.getAttribute("pattern") || "")));
      if (segmented.length >= 4 && segmented.length <= 8) return { kind: "segmented", fields: segmented };
      return null;
    };
    const rejection = () => {
      const els = Array.from(document.querySelectorAll('[role="alert"],[aria-live="assertive"],[data-testid*="error" i]')).filter(visible);
      for (const el of els) {
        const text = norm(el.innerText || el.textContent).slice(0, 180);
        if (text && /incorrect|invalid|wrong|error|try again|not match|not found|too many|locked|错误|不正确|无效|失败|重试|太多了/.test(text.toLowerCase())) return text;
      }
      return "";
    };
    const isChallenge = () => {
      const hasField = Array.from(document.querySelectorAll(
        'input[type="email"],input[type="password"],input[autocomplete="one-time-code"]'
      )).some(visible);
      if (hasField) return false;
      const title = String(document.title || "").toLowerCase();
      const body = bodyText().toLowerCase().slice(0, 1600);
      const marker = /just a moment|请稍候|checking your browser|verify you are human|verify that you are human|security verification|attention required|安全验证|人机验证|进行安全验证|正在验证/;
      if (marker.test(title) || marker.test(body)) return true;
      try {
        return Array.from(document.querySelectorAll("iframe")).some(frame => visible(frame) &&
          /(challenges\.cloudflare\.com|challenge-platform|turnstile|hcaptcha|recaptcha)/i.test(frame.src || ""));
      } catch { return false; }
    };
    const isAuthHost = () => location.hostname === "chatgpt.com" || location.hostname === "auth.openai.com";
    // Keep only a small raster thumbnail. Never send a signed image URL to the host.
    async function thumbnail(user) {
      const profile = document.querySelector('[data-testid="accounts-profile-button"] img, [data-testid="profile-button"] img, img[alt="Profile image"]');
      // ChatGPT can show a colored monogram instead of a photo.
      const button = document.querySelector('[data-testid="accounts-profile-button"], [data-testid="profile-button"]');
      if (button && !profile && typeof user.name === "string") {
        const letters = user.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
        for (const item of button.querySelectorAll("span,div")) {
          if (!letters || item.textContent.trim().toUpperCase() !== letters || !visible(item)) continue;
          const style = getComputedStyle(item);
          if (style.backgroundColor === "rgba(0, 0, 0, 0)") continue;
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 48;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = style.backgroundColor;
          ctx.fillRect(0, 0, 48, 48);
          ctx.fillStyle = style.color;
          ctx.font = "500 19px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(letters, 24, 25);
          return canvas.toDataURL();
        }
      }
      const source = profile?.currentSrc || user.image || user.picture;
      if (!source) return null;
      try {
        const url = new URL(source, location.href);
        if (!(url.protocol === "https:" && /(^|\.)(chatgpt\.com|openai\.com|oaistatic\.com|oaiusercontent\.com|googleusercontent\.com|gravatar\.com)$/.test(url.hostname))) return null;
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.referrerPolicy = "no-referrer";
        image.src = url.href;
        await Promise.race([image.decode(), new Promise(resolve => setTimeout(resolve, 1500))]);
        if (!image.naturalWidth) return null;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 48;
        canvas.getContext("2d").drawImage(image, 0, 0, 48, 48);
        return canvas.toDataURL();
      } catch { return null; }
    }
    const sessionOutcome = () => {
      if (G.session && Date.now() - G.session.at < 2000) {
        if (!G.session.ok) return { done: true, event: null };
        if (G.session.email && G.session.email !== String(p.email || "").toLowerCase()) {
          return { done: true, event: "wrong_account", email: G.session.email };
        }
        return { done: true, event: "logged_in", avatar: G.session.avatar };
      }
      if (!G.sessionPending) {
        G.sessionPending = true;
        G.session = undefined;
        fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
          .then(async response => {
            let data = null;
            try { data = await response.json(); } catch { /* empty/HTML body */ }
            const user = data && data.user;
            G.session = {
              ok: !!(response.ok && user && (user.id || user.email)),
              email: user && user.email ? String(user.email).toLowerCase() : "",
              avatar: response.ok && user ? await thumbnail(user) : null,
              at: Date.now()
            };
          })
          .catch(() => { G.session = { ok: false, email: "", at: Date.now() }; })
          .finally(() => { G.sessionPending = false; });
      }
      return { done: false };
    };

    const handleCredentials = (p, body, inputs) => {
      const password = passwordInput(inputs);
      if (password) {
        if (password.getAttribute("autocomplete") === "new-password" ||
            /create (a |your )?password|set (a |your )?password|设置.{0,3}密码|创建.{0,3}密码/i.test(body)) {
          return { event: "signup_required" };
        }
        if (!p.password) return { event: "wait", reason: "password_missing" };
        const email = emailInput(inputs);
        if (email && String(email.value || "").trim().toLowerCase() !== String(p.email || "").toLowerCase()) {
          setValue(email, p.email);
        }
        setValue(password, p.password);
        const button = submitButton(password.closest("form") || document);
        if (!button) return { event: "wait", reason: "password_no_submit" };
        laterClick(button, 70);
        return { event: "password_submitted" };
      }
      const choice = choosePasswordButton();
      const email = emailInput(inputs);
      if (email) {
        if (choice && String(email.value || "").trim().toLowerCase() === String(p.email || "").toLowerCase()) {
          click(choice);
          return { event: "password_choice" };
        }
        setValue(email, p.email);
        const button = submitButton(email.closest("form") || document);
        if (!button) return { event: "wait", reason: "email_no_submit" };
        laterClick(button, 70);
        return { event: "email_submitted" };
      }
      if (choice) {
        click(choice);
        return { event: "password_choice" };
      }
      const otp = otpFields(inputs);
      if (otp) {
        const lower = body.toLowerCase();
        const auth = /authenticator|authentication app|two[- ]?factor|multi[- ]?factor|2fa|totp|身份验证器|验证器应用|两步验证|双重验证|多因素/.test(lower);
        const emailOtp = /we (just )?(sent|emailed)|sent (a |an )?(one[- ]time )?(code|link|email) to|check your (email|inbox)|email (verification|code)|verification (email|code)|code (was )?sent to|发送到.{0,12}(邮箱|邮件)|已发送.{0,16}(邮箱|邮件)|查收.{0,8}(邮件|邮箱)|邮箱验证码/.test(lower);
        if (!auth && emailOtp) return { event: "email_otp" };
        if (!auth && !emailOtp && !p.afterPassword) return { event: "wait", reason: "verification_unknown" };
        if (!p.totp) return { event: "totp_wait" };
        if (otp.kind === "segmented") {
          otp.fields.forEach((field, index) => setValue(field, p.totp[index] || ""));
        } else {
          setValue(otp.fields[0], p.totp);
        }
        const button = submitButton(otp.fields[0].closest("form") || document);
        if (button) laterClick(button, 100);
        return { event: "totp_submitted" };
      }
      if (p.afterPassword && /verify|verification|two[- ]?factor|multi[- ]?factor|security|authenticator|验证|两步|双重|身份验证/.test(body.toLowerCase())) {
        const method = clickables().find(el => {
          const text = label(el).toLowerCase();
          return text.length < 70 && /authenticator app|authentication app|验证器应用|身份验证器|验证器/.test(text) &&
            !/setup|set up|install|download|设置|安装|下载/.test(text);
        });
        if (method) { click(method); return { event: "verification_choice" }; }
      }
      return null;
    };

    const consentButton = () => clickables().find(el => {
      const text = label(el).toLowerCase();
      if (!text || text.length > 90) return false;
      if (/cancel|deny|reject|back|close|log ?out|another account|switch account|取消|拒绝|返回|关闭|退出|其他账号|另一个账号/.test(text)) return false;
      return /^(continue|allow|authorize|confirm|accept|approve|grant access|sign in|同意|允许|授权|确认|继续)(\s|$)/.test(text) ||
        /继续授权|确认授权|允许访问|授权访问/.test(text);
    });
    const chooseAccount = email => {
      const wanted = String(email || "").toLowerCase().replace(/\s+/g, "");
      if (!wanted) return null;
      const options = Array.from(document.querySelectorAll(
        'button,[role="button"],a[href],[role="link"],[tabindex],li'
      )).filter(usable).filter(el => {
        const raw = norm(el.innerText || el.textContent).toLowerCase();
        const compact = raw.replace(/\s+/g, "");
        if (!compact.includes(wanted)) return false;
        return raw.length <= wanted.length + 300;
      });
      options.sort((a, b) => norm(a.innerText || a.textContent).length - norm(b.innerText || b.textContent).length);
      return options[0] || null;
    };

    if (p.mode === "avatar") {
      if (location.origin !== "https://chatgpt.com") return {};
      if (!G.avatarPending && (!G.avatarAt || Date.now() - G.avatarAt > 60000)) {
        G.avatarPending = true;
        fetch("/api/auth/session", { credentials: "include", cache: "no-store" })
          .then(response => response.ok ? response.json() : null)
          .then(async data => {
            const user = data?.user;
            const avatar = user ? await thumbnail(user) : null;
            G.profile = { avatar, email: user?.email || "", name: user?.name || "" };
          })
          .catch(() => { G.profile = null; })
          .finally(() => { G.avatarAt = Date.now(); G.avatarPending = false; });
      }
      return G.avatarPending ? {} : G.profile || {};
    }

    if (p.mode === "configure" || p.mode === "phone") {
      if (G.cfg && G.cfg.nonce === p.nonce) {
        if (G.cfg.done) return { event: "config_done", result: G.cfg.result };
        return { event: "wait", reason: "config_wait" };
      }
      G.cfg = { nonce: p.nonce, done: false };
      const nonce = p.nonce;
      (async () => {
        let result;
        try { result = await runConfiguration(p); }
        catch (error) { result = { ok: false, error: "script_error" }; }
        if (G.cfg && G.cfg.nonce === nonce) {
          G.cfg.result = result;
          G.cfg.done = true;
        }
      })();
      return { event: "wait", reason: "config_started" };
    }

    if (p.mode === "authorize") {
      const body = bodyText();
      const inputs = editableInputs();
      if (isChallenge()) return { event: "challenge" };
      if (dismissHelp()) return { event: "help_dismissed" };
      const handled = handleCredentials(p, body, inputs);
      if (handled) return handled;
      if (location.hostname === "auth.openai.com") {
        if (!p.accountCooldown) {
          const account = chooseAccount(p.email);
          if (account) { click(account); return { event: "account_chosen" }; }
        }
        if (/oauth|authorize|consent|log-?in|sign-?in/i.test(location.pathname + location.search)) {
          const button = consentButton();
          if (button) { click(button); return { event: "authorize_clicked" }; }
        }
      }
      return { event: "wait", reason: "authorize" };
    }

    const body = bodyText();
    const inputs = editableInputs();
    const onAuthSurface = location.hostname === "auth.openai.com" ||
      /^\/(auth|log-?in|login|sign-?in|verify|email-verification|mfa|two-factor)/i.test(location.pathname);
    if (p.attempted && onAuthSurface) {
      const error = rejection();
      if (error) return { event: "rejected", detail: error };
    }
    if (isChallenge()) return { event: "challenge" };
    if (dismissHelp()) return { event: "help_dismissed" };
    const handled = handleCredentials(p, body, inputs);
    if (handled) return handled;
    if (location.hostname === "chatgpt.com") {
      const outcome = sessionOutcome();
      if (!outcome.done) return { event: "wait", reason: "checking_session" };
      if (outcome.event) return { event: outcome.event, email: outcome.email, avatar: outcome.avatar };
      const link = loginLink();
      if (link) { click(link); return { event: "login_clicked" }; }
    }
    return { event: "wait", reason: document.readyState === "complete" ? "unknown" : "loading" };
  } catch (error) {
    return { event: "script_error", detail: String(error && error.message || error).slice(0, 140) };
  }

  async function runConfiguration(p) {
    const sessionResponse = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
    if (!sessionResponse.ok) return { ok: false, error: "session_http_" + sessionResponse.status };
    let session = null;
    try { session = await sessionResponse.json(); } catch { return { ok: false, error: "session_invalid" }; }
    const user = session && session.user ? session.user : {};
    const email = String(user.email || "").toLowerCase();
    if (email !== String(p.email || "").toLowerCase()) return { ok: false, error: "wrong_account" };
    const token = session.accessToken || session.access_token || "";
    if (!token) return { ok: false, error: "missing_access_token" };
    let accountId = "";
    try {
      let part = String(token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      part += "=".repeat((4 - part.length % 4) % 4);
      const binary = atob(part);
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const claims = JSON.parse(new TextDecoder().decode(bytes));
      const auth = claims["https://api.openai.com/auth"] || {};
      accountId = String(auth.chatgpt_account_id || auth.account_id || "");
    } catch { /* fall through to session fields */ }
    if (!accountId && session.account) accountId = String(session.account.id || session.account.account_id || "");
    if (!accountId) return { ok: false, error: "missing_account_id" };
    const call = async (method, path) => {
      const target = "/backend-api" + path;
      try {
        const response = await fetch(target, {
          method,
          credentials: "include",
          cache: "no-store",
          headers: {
            "Authorization": "Bearer " + token,
            "ChatGPT-Account-ID": accountId,
            "X-OpenAI-Target-Path": target,
            "X-OpenAI-Target-Route": target
          }
        });
        const text = await response.text();
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON response */ }
        let error = "";
        if (!response.ok) {
          const detail = data && (data.error && (data.error.message || data.error) || data.message || data.detail);
          error = String(typeof detail === "string" ? detail : "http_" + response.status).slice(0, 160);
        }
        return { ok: response.ok, status: response.status, data, error };
      } catch {
        return { ok: false, status: 0, data: null, error: "network" };
      }
    };
    const meResponse = await call("GET", "/me");
    const number = meResponse.data?.phone_number;
    const known = meResponse.ok && (number === null || typeof number === "string") &&
      (!meResponse.data?.email || String(meResponse.data.email).toLowerCase() === email);
    const phone = {
      ok: known,
      bound: known && !!number?.trim(),
      http: meResponse.status,
      error: known ? "" : "unknown"
    };
    if (p.mode === "phone") return { ok: true, email, phone };
    const ageResponse = await call("GET", "/settings/is_adult");
    const ageData = ageResponse.data || {};
    const ageStatus = String(ageData.age_status || ageData.ageStatus || ageData.status || "");
    const age = {
      ok: ageResponse.ok,
      status: ageStatus,
      verified: ageData.has_verified_age_or_dob === true || ageData.hasVerifiedAgeOrDob === true,
      canVerify: false,
      http: ageResponse.status,
      error: ageResponse.error
    };
    age.canVerify = age.ok && age.status !== "over_18" && !age.verified;
    const deviceResponse = await call("PATCH", "/settings/account_user_setting?feature=enable_device_code_auth&value=true");
    const device = {
      ok: deviceResponse.ok,
      enabled: deviceResponse.ok,
      http: deviceResponse.status,
      error: deviceResponse.error
    };
    const changeResponse = await call("GET", "/accounts/change_email/eligibility");
    const changeData = changeResponse.data || {};
    const emailChange = {
      ok: changeResponse.ok,
      eligible: changeResponse.ok && changeData.eligible === true,
      type: String(changeData.eligibility_type || changeData.eligibilityType || ""),
      http: changeResponse.status,
      error: changeResponse.error
    };
    return { ok: true, email, age, device, phone, emailChange };
  }
}
