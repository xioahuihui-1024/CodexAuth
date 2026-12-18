const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const source = fs.readFileSync(path.resolve(__dirname, "../src-tauri/src/recipe_agent.js"), "utf8");
const channel = process.env.PLAYWRIGHT_CHANNEL ||
  (fs.existsSync(chromium.executablePath()) ? "chromium" : "chrome");

const b64url = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const accessToken = [
  b64url({ alg: "none", typ: "JWT" }),
  b64url({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-demo-123" } }),
  "test-signature",
].join(".");

function pageHtml(pathname) {
  if (pathname === "/") {
    return `<!doctype html><title>ChatGPT</title>
      <a href="/pricing">Pricing</a><button onclick="location.href='/login'">Log in</button>
      <button onclick="location.href='/signup'">Sign up</button>`;
  }
  if (pathname === "/login") {
    return `<!doctype html><title>Log in</title><form onsubmit="event.preventDefault();localStorage.setItem('emailSeen',this.email.value);location.href='/login/password-option'">
      <input type="email" name="email" autocomplete="email" placeholder="Email address">
      <button type="submit">Continue</button></form>`;
  }
  if (pathname === "/login/password-option") {
    return `<!doctype html><title>Check your email</title><p>We sent a code to your email. Check your inbox.</p>
      <input autocomplete="one-time-code" name="code">
      <button type="button" onclick="location.href='/login/password'">Use password instead</button>`;
  }
  if (pathname === "/login/password") {
    return `<!doctype html><title>Enter your password</title><form onsubmit="event.preventDefault();localStorage.setItem('passwordSeen',this.password.value);location.href='/login/totp'">
      <input type="password" name="password" autocomplete="current-password">
      <button type="submit">Continue</button></form>`;
  }
  if (pathname === "/login/totp") {
    return `<!doctype html><meta charset="utf-8"><title>Two-factor authentication</title><p>Enter the 6-digit code from your authenticator app.</p>
      <dialog id="help-dialog" open><h2>如何找到验证码</h2><p>在身份验证器应用中查找 ChatGPT 或 OpenAI。</p>
        <button type="button" onclick="this.closest('dialog').removeAttribute('open')">知道了</button>
        <a href="#">还是找不到吗？</a>
      </dialog>
      <form onsubmit="event.preventDefault();const v=this.code.value;localStorage.setItem('totpSeen',v);if(v==='123456'){document.cookie='logged_in=1; path=/';location.href='/home'}else{document.body.append('Incorrect code')}">
      <input autocomplete="one-time-code" name="code" inputmode="numeric" maxlength="6">
      <button type="button" id="help-button" onclick="document.querySelector('#help-dialog').showModal()">How to find a verification code?</button>
      <button type="submit">Verify</button></form>`;
  }
  if (pathname === "/home") return `<!doctype html><title>ChatGPT</title><div>What can I help with?</div>`;
  if (pathname === "/email-otp") {
    return `<!doctype html><title>Check your email</title><p>We emailed a verification code. Check your inbox.</p>
      <input name="code" autocomplete="one-time-code"><button>Verify</button>`;
  }
  if (pathname === "/challenge") {
    return `<!doctype html><title>Just a moment...</title><p>Verify you are human. Checking your browser.</p>`;
  }
  return "";
}

async function call(page, payload) {
  return page.evaluate(({ source, payload }) => {
    if (!window.__capyRecipeAgent) {
      window.__capyRecipeAgent = new Function("return (" + source + ")")();
    }
    return window.__capyRecipeAgent(payload);
  }, { source, payload });
}

async function untilEvent(page, payload, wanted) {
  for (let i = 0; i < 30; i++) {
    const result = await call(page, payload);
    if (result.event === wanted) return result;
    if (result.event !== "wait") assert.fail(`wanted ${wanted}, got ${JSON.stringify(result)}`);
    await page.waitForTimeout(100);
  }
  assert.fail(`timed out waiting for ${wanted}`);
}

async function test() {
  const browser = await chromium.launch({ channel });
  let sessionEmail = "person@example.com";
  let phoneBound = true;
  const apiCalls = [];
  try {
    const context = await browser.newContext({ locale: "en-US" });
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.hostname === "chatgpt.com") {
        if (url.pathname === "/avatar.svg") return route.fulfill({ contentType:"image/svg+xml", body:'<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="red"/></svg>' });
        if (url.pathname === "/api/auth/session") {
          const loggedIn = (request.headers().cookie || "").includes("logged_in=1");
          return route.fulfill({
            contentType: "application/json",
            body: JSON.stringify(loggedIn ? {
              user: { id: "user-demo-1", name: "Test User", email: sessionEmail, image: "https://chatgpt.com/avatar.svg" },
              accessToken,
            } : { user: null }),
          });
        }
        if (url.pathname.startsWith("/backend-api/")) {
          apiCalls.push({
            method: request.method(),
            url: request.url(),
            headers: request.headers(),
          });
          if (url.pathname === "/backend-api/settings/is_adult") {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ age_status: "under_18", has_verified_age_or_dob: false }) });
          }
          if (url.pathname === "/backend-api/settings/account_user_setting") {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
          }
          if (url.pathname === "/backend-api/me") {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ email: sessionEmail, phone_number: phoneBound === undefined ? undefined : phoneBound ? "+15550001234" : null }) });
          }
          if (url.pathname === "/backend-api/accounts/change_email/eligibility") {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify({ eligible: true, eligibility_type: "password" }) });
          }
          return route.fulfill({ status: 404, body: "unknown API" });
        }
        const html = pageHtml(url.pathname);
        if (html) return route.fulfill({ contentType: "text/html", body: html });
      }
      if (url.hostname === "auth.openai.com" && url.pathname === "/oauth/authorize") {
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><title>Authorize Codex</title>
            <h1>Authorize Codex</h1><p>Review this access request.</p>
            <button id="deny">Deny</button>
            <button id="continue" onclick="this.textContent='Authorized'; this.disabled=true">Continue</button>`,
        });
      }
      if (url.hostname === "auth.openai.com" && url.pathname === "/oauth/choose-account") {
        return route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset="utf-8"><title>欢迎回来</title>
            <h1>欢迎回来</h1><p>选择一个账户以继续前往 Codex</p>
            <button id="choose-account" onclick="location.href='/oauth/authorize?client_id=demo'">
              <b>Linda Rodriguez</b><span>person@example.com</span>
            </button>
            <button id="choose-other">使用其他账户</button>`,
        });
      }
      return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));

    // Landing -> login -> password choice -> password -> authenticator code -> session.
    await page.goto("https://chatgpt.com/");
    const login = { mode: "login", email: "person@example.com", password: "p@ssword-with----dashes", totp: "123456", afterPassword: false, attempted: true };
    await untilEvent(page, login, "login_clicked");
    await page.waitForURL("**/login");
    assert.equal((await call(page, login)).event, "email_submitted");
    await page.waitForURL("**/login/password-option");
    assert.equal((await call(page, login)).event, "password_choice");
    await page.waitForURL("**/login/password");
    assert.equal((await call(page, login)).event, "password_submitted");
    await page.waitForURL("**/login/totp");
    assert.equal(await page.locator("#help-dialog").isVisible(), true);
    assert.equal((await call(page, { ...login, afterPassword: true })).event, "help_dismissed");
    assert.equal(await page.locator("#help-dialog").isVisible(), false);
    assert.equal(await page.locator('input[name="code"]').inputValue(), "");
    assert.equal((await call(page, { ...login, afterPassword: true, totp: "" })).event, "totp_wait");
    assert.equal(await page.locator('input[name="code"]').inputValue(), "");
    assert.equal((await call(page, { ...login, afterPassword: true })).event, "totp_submitted");
    await page.waitForURL("**/home");
    const signedIn = await untilEvent(page, { ...login, afterPassword: true }, "logged_in");
    assert.ok(signedIn.avatar.startsWith("data:image/png;base64,"));
    await page.evaluate(()=>document.body.insertAdjacentHTML("beforeend",'<button data-testid="accounts-profile-button"><span style="background:#d32222;color:white">TU</span></button>'));
    await call(page,{mode:"avatar"});
    await page.waitForFunction(()=>window.__capySwitchRecipe.profile?.avatar);
    const profile = await call(page,{mode:"avatar"});
    assert.equal(profile.email,sessionEmail);
    assert.equal(profile.name,"Test User");
    assert.match(profile.avatar,/^data:image\/png;base64,/);
    assert.notEqual(profile.avatar,signedIn.avatar);
    const stored = await page.evaluate(() => ({
      email: localStorage.getItem("emailSeen"),
      password: localStorage.getItem("passwordSeen"),
      totp: localStorage.getItem("totpSeen"),
    }));
    assert.deepEqual(stored, { email: "person@example.com", password: "p@ssword-with----dashes", totp: "123456" });

    // Configure uses the current same-origin session and never puts the token in the result.
    const config = { mode: "configure", email: "person@example.com", nonce: "configure-demo-1" };
    assert.equal((await call(page, config)).event, "wait");
    let configured;
    for (let i = 0; i < 30; i++) {
      const result = await call(page, config);
      if (result.event === "config_done") { configured = result.result; break; }
      assert.equal(result.event, "wait");
      await page.waitForTimeout(50);
    }
    assert.ok(configured && configured.ok === true);
    assert.equal(configured.email, "person@example.com");
    assert.equal(configured.device.ok, true);
    assert.equal(configured.device.enabled, true);
    assert.deepEqual(configured.age, { ok: true, status: "under_18", verified: false, canVerify: true, http: 200, error: "" });
    assert.deepEqual(configured.emailChange, { ok: true, eligible: true, type: "password", http: 200, error: "" });
    assert.deepEqual(configured.phone, { ok: true, bound: true, http: 200, error: "" });
    assert.equal(JSON.stringify(configured).includes(accessToken), false);
    const patch = apiCalls.find(call => call.method === "PATCH");
    assert.ok(patch);
    assert.match(patch.url, /feature=enable_device_code_auth&value=true/);
    assert.equal(patch.headers["chatgpt-account-id"], "acct-demo-123");
    assert.equal(patch.headers.authorization, "Bearer " + accessToken);
    assert.equal(patch.headers["x-openai-target-path"], "/backend-api/settings/account_user_setting?feature=enable_device_code_auth&value=true");
    assert.ok(apiCalls.some(call => call.method === "GET" && call.url.endsWith("/backend-api/settings/is_adult")));
    assert.ok(apiCalls.some(call => call.method === "GET" && call.url.endsWith("/backend-api/accounts/change_email/eligibility")));
    assert.ok(apiCalls.some(call => call.method === "GET" && call.url.endsWith("/backend-api/me")));

    // Recheck without leaving the current profile or repeating device setup.
    phoneBound = false;
    const phoneConfig = { mode: "configure", email: "person@example.com", nonce: "configure-demo-no-phone" };
    assert.equal((await call(page, phoneConfig)).event, "wait");
    let withoutPhone;
    for (let i = 0; i < 30; i++) {
      const result = await call(page, phoneConfig);
      if (result.event === "config_done") { withoutPhone = result.result; break; }
      assert.equal(result.event, "wait");
      await page.waitForTimeout(50);
    }
    assert.equal(withoutPhone.phone.bound, false);
    const before = apiCalls.length;
    phoneBound = true;
    const retry = { ...phoneConfig, mode: "phone", nonce: "retry" };
    const updated = await untilEvent(page, retry, "config_done");
    assert.equal(updated.result.phone.bound, true);
    assert.equal(apiCalls.length, before + 1);
    assert.ok(apiCalls.at(-1).url.endsWith("/backend-api/me"));
    phoneBound = undefined;
    const missing = await untilEvent(page, { ...retry, nonce: "missing" }, "config_done");
    assert.equal(missing.result.phone.ok, false);

    // OAuth consent: click Continue, never Deny.
    await page.goto("https://auth.openai.com/oauth/authorize?client_id=demo");
    const auth = { ...login, mode: "authorize", afterPassword: true };
    assert.equal((await call(page, auth)).event, "authorize_clicked");
    await page.waitForTimeout(50);
    assert.equal(await page.locator("#continue").innerText(), "Authorized");
    assert.equal(await page.locator("#continue").isDisabled(), true);
    assert.equal(await page.locator("#deny").isEnabled(), true);
    assert.equal((await call(page, auth)).event, "wait");

    // OAuth can first show an account chooser; select the card matching the email.
    await page.goto("https://auth.openai.com/oauth/choose-account");
    assert.equal((await call(page, { ...auth, accountCooldown: true })).event, "wait");
    assert.equal((await call(page, auth)).event, "account_chosen");
    await page.waitForURL("**/oauth/authorize?client_id=demo");
    assert.equal((await call(page, auth)).event, "authorize_clicked");
    await page.waitForTimeout(50);
    assert.equal(await page.locator("#continue").innerText(), "Authorized");
    assert.equal(await page.locator("#deny").isEnabled(), true);

    // An email verification page must never receive the TOTP secret's code.
    await page.goto("https://chatgpt.com/email-otp");
    const emailOtp = await call(page, login);
    assert.equal(emailOtp.event, "email_otp");
    assert.equal(await page.locator('input[name="code"]').inputValue(), "");

    // Cloudflare-style interstitials are reported, not bypassed.
    await page.goto("https://chatgpt.com/challenge");
    assert.equal((await call(page, login)).event, "challenge");

    // A different signed-in mailbox is rejected before importing anything.
    sessionEmail = "other@example.com";
    await page.goto("https://chatgpt.com/home");
    assert.equal((await untilEvent(page, { ...login, afterPassword: true }, "wrong_account")).event, "wrong_account");
    assert.deepEqual(errors, []);
    await context.close();
    console.log("Recipe passed: login, password fallback, TOTP gate, email-OTP guard, challenge stop, configure APIs and OAuth consent.");
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
