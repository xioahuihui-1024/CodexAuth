//! The shell is local Tauri UI. Remote pages are plain WebView2 children, with
//! no Tauri initialization scripts, commands, custom protocols, or IPC handlers.
#[path = "workspace_checks.rs"]
mod checks;

use crate::{Fail, Result};
use serde_json::{json, Value as V};
use std::{
    cell::{Cell, RefCell},
    collections::{HashSet, VecDeque},
    path::Path,
    rc::Rc,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment7, ICoreWebView2Settings4, ICoreWebView2_16, ICoreWebView2_9,
    COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER,
};
use windows::core::{Interface, PWSTR};
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const HOME: &str = "https://chatgpt.com/";
const MAX_LIVE: usize = 2;
const RECIPE_AGENT: &str = include_str!("recipe_agent.js");
const RECIPE_COOLDOWN: Duration = Duration::from_millis(1500);
const ACCOUNT_CHOICE_COOLDOWN: Duration = Duration::from_secs(8);

#[derive(Clone, Copy, PartialEq, Eq)]
enum RecipePhase {
    Launch,
    Login,
    LoginOnly,
    Configure,
    PhoneChoice,
    PhoneSkip,
    Authorize,
}

struct RecipeRun {
    queue: VecDeque<crate::workspace_recipe::Account>,
    total: usize,
    existing_accounts: HashSet<String>,
    results: Vec<V>,
    current: Option<crate::workspace_recipe::Account>,
    profile_ids: VecDeque<String>,
    current_profile_id: Option<String>,
    tab_id: Option<String>,
    phase: RecipePhase,
    outcome: &'static str,
    message: String,
    stop_requested: bool,
    polling: bool,
    desktop: V,
    deadline: Instant,
    last_action: Option<Instant>,
    challenge_since: Option<Instant>,
    email_submits: u32,
    password_submits: u32,
    password_sent: bool,
    totp_submits: u32,
    last_totp_step: Option<u64>,
    config_nonce: Option<String>,
    config_result: Option<V>,
    manual_phone: bool,
    avatar: Option<String>,
    authorize_started: bool,
    last_authorize_click: Option<Instant>,
    last_account_click: Option<Instant>,
}

impl RecipeRun {
    fn manual_authorization(&self) -> Option<&str> {
        if self.active()
            && !self.stop_requested
            && self.phase == RecipePhase::Authorize
            && self.manual_phone
            && self.authorize_started
            && Instant::now() < self.deadline
        {
            self.config_nonce.as_deref()
        } else {
            None
        }
    }

    fn active(&self) -> bool {
        self.outcome == "running"
    }
}

static RECIPE: Mutex<Option<RecipeRun>> = Mutex::new(None);

fn recipe_lock() -> std::sync::MutexGuard<'static, Option<RecipeRun>> {
    RECIPE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn recipe_view(run: Option<&RecipeRun>) -> V {
    let Some(run) = run else {
        return json!({"active":false,"outcome":"idle","total":0,"completed":0,"success":0,"failed":0,"current":null,"message":"","results":[],"desktop":null,"totp":null});
    };
    let success = run.results.iter().filter(|row| row["ok"] == true).count();
    let now = unix_now();
    let totp = run
        .current
        .as_ref()
        .and_then(|account| crate::workspace_recipe::totp_at(&account.totp_secret, now).ok())
        .map(|code| json!({"code":code,"remaining":30 - now % 30}));
    json!({
        "active": run.active(),
        "outcome": run.outcome,
        "total": run.total,
        "completed": run.results.len(),
        "success": success,
        "failed": run.results.len().saturating_sub(success),
        "current": run.current.as_ref().map(|account| json!({"email":&account.email,"message":&run.message})),
        "message": &run.message,
        "results": &run.results,
        "desktop": &run.desktop,
        "totp": if run.manual_phone || run.phase == RecipePhase::PhoneChoice { None } else { totp },
        "avatar": &run.avatar,
        "profileId": &run.current_profile_id,
        "manualAuthorization": run.manual_authorization(),
        "phoneChoice": (run.phase == RecipePhase::PhoneChoice && !run.stop_requested).then(|| json!({
            "id": &run.config_nonce,
            "seconds": run.deadline.saturating_duration_since(Instant::now()).as_millis().div_ceil(1000),
        })),
    })
}

fn recipe_state() -> V {
    recipe_view(recipe_lock().as_ref())
}
// A workspace request belongs to one live native view. No renderer can supply
// the owner token, select a verification URL, or inspect a panel login.
struct Authorization {
    owner: String,
    opened: bool,
    engine: crate::engine::Engine,
}
impl Drop for Authorization {
    fn drop(&mut self) {
        self.engine
            .send("workspace-oauth-cancel", json!([self.owner]));
    }
}
struct Tab {
    authorization: Option<Authorization>,
    id: String,
    view: WebView,
    blocked: Rc<Cell<bool>>,
    loading: Rc<Cell<bool>>,
    callback: Rc<RefCell<Option<Callback>>>,
}
// WebView2 controllers must stay on the STA that created them. Active tab is last.
thread_local! {
    static TABS: RefCell<Vec<Tab>> = const { RefCell::new(Vec::new()) };
    static GENERATION: Cell<u64> = const { Cell::new(0) };
}

pub fn close() {
    checks::close();
    GENERATION.with(|g| g.set(g.get().wrapping_add(1)));
    TABS.with(|t| {
        if let Ok(mut tabs) = t.try_borrow_mut() {
            tabs.clear()
        }
    });
    let _ = recipe_lock().take();
}

fn valid_profile_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|u| u.get_version_num() == 4 && u.to_string() == id)
}

pub fn valid(a: &V) -> bool {
    let Some(args) = a.as_array() else {
        return false;
    };
    match a[0].as_str() {
        Some("check-account" | "check-cancel" | "check-panel" | "modeltool") => checks::valid(args),
        Some("zoom") => {
            args.len() == 2 && a[1].as_u64().is_some_and(|zoom| (50..=200).contains(&zoom))
        }
        Some("navigate") => {
            args.len() == 2
                && a[1]
                    .as_str()
                    .is_some_and(|url| url.len() <= 8192 && site(url).is_some())
        }
        Some("open" | "delete" | "authorize" | "cancel-auth" | "auth-status") => {
            args.len() == 2 && a[1].as_str().is_some_and(valid_profile_id)
        }
        Some("profile-avatar" | "recipe-reopen" | "external-login") => {
            args.len() == 2 && a[1].as_str().is_some_and(valid_profile_id)
        }
        Some("phone-choice") => {
            args.len() == 3
                && a[1].as_str().is_some_and(valid_profile_id)
                && matches!(a[2].as_str(), Some("skip" | "continue" | "retry"))
        }
        Some("recipe-start") => {
            args.len() == 3
                && a[1].as_str().is_some_and(|input| {
                    !input.is_empty() && input.len() <= crate::workspace_recipe::MAX_INPUT
                })
                && a[2].as_array().is_some_and(|rows| {
                    rows.len() <= crate::workspace_recipe::MAX_ACCOUNTS
                        && rows.iter().all(|row| {
                            row.as_object().is_some_and(|fields| {
                                fields.len() == 2
                                    && row["email"].as_str().is_some_and(|email| {
                                        !email.is_empty() && email.len() <= 254
                                    })
                                    && row["id"].as_str().is_some_and(valid_profile_id)
                            })
                        })
                })
        }
        Some("credential-code") => {
            args.len() == 2
                && a[1].as_str().is_some_and(|email| {
                    email.len() <= 254
                        && email.contains('@')
                        && !email.contains(char::is_whitespace)
                })
        }
        Some("recipe-status" | "recipe-stop" | "credentials-list" | "profile-summary") => {
            args.len() == 1
        }
        Some(
            "cover" | "uncover" | "home" | "back" | "forward" | "reload" | "resize" | "status"
            | "pause" | "stop-loading" | "downloads" | "print-page",
        ) => args.len() == 1,
        _ => false,
    }
}

fn browser_page(url: &str) -> bool {
    url == "about:blank" || site(url.strip_prefix("blob:").unwrap_or(url)).is_some()
}
fn site(url: &str) -> Option<tauri::Url> {
    let u = tauri::Url::parse(url).ok()?;
    let host = u.host_str()?;
    (u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && u.port().is_none()
        && host.parse::<std::net::IpAddr>().is_err()
        && !host.contains(':')
        && host.contains('.')
        && !host.ends_with('.')
        && !host.ends_with(".localhost")
        && !host.ends_with(".local"))
    .then_some(u)
}

#[derive(Debug)]
struct Callback {
    url: tauri::Url,
    state: String,
}
impl Callback {
    fn from_login(raw: &str) -> Result<Self> {
        crate::login::official(raw)?;
        let direct = tauri::Url::parse(raw).map_err(failed)?;
        let wrapped = direct.query_pairs().find(|(k, _)| k == "authorize_url");
        let url = if let Some((_, inner)) = wrapped {
            crate::login::official(&inner)?;
            tauri::Url::parse(&inner).map_err(failed)?
        } else {
            direct
        };
        if url.host_str() != Some("auth.openai.com") || url.path() != "/oauth/authorize" {
            return Err("无法识别官方授权页。".into());
        }
        let field = |name| {
            url.query_pairs()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.into_owned())
                .ok_or("授权参数缺失。")
        };
        let raw_callback = field("redirect_uri")?;
        let callback = tauri::Url::parse(&raw_callback).map_err(failed)?;
        let state = field("state")?;
        if callback.scheme() != "http"
            || !matches!(
                callback.host_str(),
                Some("127.0.0.1" | "localhost" | "[::1]")
            )
            || callback.port().is_none()
            || callback.path() != "/auth/callback"
            || callback.query().is_some()
            || callback.fragment().is_some()
            || !callback.username().is_empty()
            || callback.password().is_some()
            || state.is_empty()
        {
            return Err("官方授权回调地址无效。".into());
        }
        Ok(Self {
            url: callback,
            state,
        })
    }
    fn accepts(&self, raw: &str) -> bool {
        let Ok(mut u) = tauri::Url::parse(raw) else {
            return false;
        };
        let state_matches = u
            .query_pairs()
            .filter(|(key, _)| key == "state")
            .map(|(_, v)| v.into_owned())
            .eq([self.state.clone()]);
        u.set_query(None);
        state_matches && u == self.url
    }
}

fn host(url: &str) -> Option<String> {
    let u = tauri::Url::parse(url).ok()?;
    let name = u.host_str()?;
    (u.scheme() == "https"
        && u.port().is_none()
        && u.username().is_empty()
        && u.password().is_none()
        && matches!(
            name,
            "chatgpt.com"
                | "auth.openai.com"
                | "auth0.openai.com"
                | "accounts.google.com"
                | "appleid.apple.com"
                | "account.apple.com"
                | "login.live.com"
                | "login.microsoftonline.com"
        ))
    .then(|| name.to_owned())
}

fn bounds(w: &WebviewWindow) -> Result<wry::Rect> {
    // Match the fixed sidebar and toolbar in workspace.css, including high DPI.
    let scale = w.scale_factor()?;
    let size = w.inner_size()?;
    let x = (224. * scale).round() as u32;
    let y = (68. * scale).round() as u32;
    Ok(wry::Rect {
        position: wry::dpi::PhysicalPosition::new(x as i32, y as i32).into(),
        size: wry::dpi::PhysicalSize::new(
            size.width.saturating_sub(x).max(1),
            size.height.saturating_sub(y).max(1),
        )
        .into(),
    })
}

fn failed<T>(_: T) -> Fail {
    "工作区操作失败，请重新打开环境。".into()
}

fn secure(view: &WebView, path: &Path) -> Result<()> {
    // Policies can override a requested directory. Fail closed before navigation.
    let env = view
        .environment()
        .cast::<ICoreWebView2Environment7>()
        .map_err(failed)?;
    let mut folder = PWSTR::null();
    unsafe { env.UserDataFolder(&mut folder) }.map_err(failed)?;
    let actual = webview2_com::take_pwstr(folder);
    if Path::new(&actual).canonicalize()? != path.canonicalize()? {
        return Err("WebView2 存储目录不匹配。".into());
    }
    unsafe {
        let settings = view.webview().Settings().map_err(failed)?;
        settings.SetIsWebMessageEnabled(false).map_err(failed)?;
        settings.SetAreHostObjectsAllowed(false).map_err(failed)?;
        settings
            .cast::<ICoreWebView2Settings4>()
            .map_err(failed)?
            .SetIsPasswordAutosaveEnabled(false)
            .map_err(failed)?;
    }
    Ok(())
}

fn browser_base(w: &WebviewWindow) -> Result<std::path::PathBuf> {
    let shell = w.state::<crate::desktop::Shell>();
    let root = if shell.smoke || cfg!(debug_assertions) {
        shell.root.clone()
    } else {
        w.path().app_local_data_dir()?
    };
    Ok(root.join("BrowserWorkspaces"))
}

fn remove_profile_data(w: &WebviewWindow, id: &str) -> Result<()> {
    let dir = browser_base(w)?.join(id);
    for _ in 0..10 {
        match std::fs::remove_dir_all(&dir) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => std::thread::sleep(Duration::from_millis(60)),
        }
    }
    Err("无法删除环境数据，请稍后重试。".into())
}

fn create(w: &WebviewWindow, id: &str) -> Result<Tab> {
    create_view(w, id, false)
}

fn create_view(w: &WebviewWindow, id: &str, check_only: bool) -> Result<Tab> {
    let shell = w.state::<crate::desktop::Shell>();
    let base = browser_base(w)?;
    let path = base.join(id);
    std::fs::create_dir_all(&path)?;
    if path.canonicalize()? != base.canonicalize()?.join(id) {
        return Err("环境路径无效。".into());
    }
    let mut context = WebContext::new(Some(path.clone()));
    let blocked = Rc::new(Cell::new(false));
    let denied = blocked.clone();
    let popup = blocked.clone();
    let callback = Rc::new(RefCell::new(None::<Callback>));
    let allowed_callback = callback.clone();
    let loading = Rc::new(Cell::new(true));
    let busy = loading.clone();
    let view = WebViewBuilder::new_with_web_context(&mut context)
        .with_visible(false)
        .with_bounds(bounds(w)?)
        .with_devtools(false)
        .with_browser_accelerator_keys(true)
        .with_general_autofill_enabled(false)
        .with_default_context_menus(true)
        .with_navigation_handler(move |url| {
            let ok = if check_only {
                url == "about:blank" || checks::chat_url(&url)
            } else {
                browser_page(&url)
                    || allowed_callback
                        .borrow()
                        .as_ref()
                        .is_some_and(|callback| callback.accepts(&url))
            };
            denied.set(!ok);
            ok
        })
        .with_new_window_req_handler(move |url, _| {
            if !check_only && browser_page(&url) {
                return wry::NewWindowResponse::Allow;
            }
            popup.set(true);
            wry::NewWindowResponse::Deny
        })
        .with_on_page_load_handler(move |event, _| {
            busy.set(matches!(event, wry::PageLoadEvent::Started))
        })
        .build_as_child(w)
        .map_err(failed)?;
    secure(&view, &path)?;
    if !shell.smoke {
        view.load_url(HOME).map_err(failed)?;
    }
    Ok(Tab {
        authorization: None,
        id: id.to_owned(),
        view,
        blocked,
        loading,
        callback,
    })
}

fn run(w: &WebviewWindow, a: V, tabs: &mut Vec<Tab>) -> Result<V> {
    let op = a[0].as_str().unwrap();
    if (checks::panel_open() || checks::active()) && !matches!(op, "status" | "resize") {
        return Err("请先停止模型检测。".into());
    }
    if recipe_lock().as_ref().is_some_and(RecipeRun::active) && !matches!(op, "status" | "resize") {
        return Err("请先停止自动登录任务。".into());
    }
    if tabs.last().is_some_and(|t| t.authorization.is_some())
        && !matches!(op, "status" | "resize" | "reload")
    {
        return Err("请先完成或取消授权。".into());
    }
    if op == "delete" {
        let id = a[1].as_str().unwrap();
        if tabs.iter().any(|tab| tab.id == id) {
            return Err("请先点击全部休眠，再删除。".into());
        }
        remove_profile_data(w, id)?;
        return Ok(
            json!({"deleted":true,"live":tabs.iter().map(|tab| &tab.id).collect::<Vec<_>>()}),
        );
    }
    if op == "open" {
        let id = a[1].as_str().unwrap();
        if tabs.last().is_none_or(|t| t.id != id) {
            let next = if let Some(index) = tabs.iter().position(|t| t.id == id) {
                tabs.remove(index)
            } else {
                create(w, id)?
            };
            next.view.set_bounds(bounds(w)?).map_err(failed)?;
            if let Some(prior) = tabs.last() {
                prior.view.set_visible(false).map_err(failed)?;
            }
            if next.view.set_visible(true).is_err() {
                if let Some(prior) = tabs.last() {
                    let _ = prior.view.set_visible(true);
                }
                return Err(failed(()));
            }
            tabs.push(next);
            if tabs.len() > MAX_LIVE {
                tabs.remove(0);
            }
        }
    } else if op == "pause" {
        tabs.clear();
    } else if let Some(t) = tabs.last() {
        match op {
            "cover" | "uncover" => t.view.set_visible(op == "uncover").map_err(failed)?,
            "navigate" => {
                t.view.load_url(a[1].as_str().unwrap()).map_err(failed)?;
            }
            "home" => t.view.load_url(HOME).map_err(failed)?,
            "reload" => t.view.reload().map_err(failed)?,
            "stop-loading" => {
                unsafe { t.view.webview().Stop() }.map_err(failed)?;
                t.loading.set(false);
            }
            "zoom" => t.view.zoom(a[1].as_f64().unwrap() / 100.).map_err(failed)?,
            "downloads" => {
                let view = t.view.webview().cast::<ICoreWebView2_9>().map_err(failed)?;
                let mut open = Default::default();
                unsafe {
                    view.IsDefaultDownloadDialogOpen(&mut open)
                        .map_err(failed)?;
                    if open.as_bool() {
                        view.CloseDefaultDownloadDialog()
                    } else {
                        view.OpenDefaultDownloadDialog()
                    }
                }
                .map_err(failed)?;
            }
            "print-page" => {
                let view = t
                    .view
                    .webview()
                    .cast::<ICoreWebView2_16>()
                    .map_err(failed)?;
                unsafe { view.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER) }
                    .map_err(failed)?;
            }
            "back" if t.view.can_go_back().unwrap_or(false) => t.view.go_back().map_err(failed)?,
            "forward" if t.view.can_go_forward().unwrap_or(false) => {
                t.view.go_forward().map_err(failed)?
            }
            "resize" => t.view.set_bounds(bounds(w)?).map_err(failed)?,
            _ => {}
        }
    }
    let Some(t) = tabs.last() else {
        return Ok(json!({"live":[]}));
    };
    let url = t.view.url().ok().and_then(|raw| site(&raw));
    let address = url.clone().map(|mut url| {
        if url.host_str() == Some("auth.openai.com") || t.authorization.is_some() {
            url.set_query(None);
            url.set_fragment(None);
        }
        url.to_string()
    });
    let mut zoom = 1.;
    let _ = unsafe { t.view.controller().ZoomFactor(&mut zoom) };
    Ok(
        json!({"zoom":(zoom * 100.).round() as u32,"address":address,"id":t.id,"live":tabs.iter().map(|t|&t.id).collect::<Vec<_>>(),
        "authorizing":t.authorization.is_some(), "host":url.as_ref().and_then(|u|u.host_str()),"blocked":t.blocked.get(),"loading":t.loading.get(),
        "back":t.view.can_go_back().unwrap_or(false),"forward":t.view.can_go_forward().unwrap_or(false)}),
    )
}

type Reply = tokio::sync::oneshot::Receiver<std::result::Result<V, String>>;
fn authorization_command(
    w: &WebviewWindow,
    a: &V,
    tab: Option<&mut Tab>,
) -> Result<(Reply, String)> {
    let tab = tab.filter(|t| a[1] == t.id).ok_or("请重新选择环境。")?;
    let url = tab.view.url().unwrap_or_default();
    if a[0] == "authorize" {
        if checks::panel_open() || checks::active() {
            return Err("请先关闭模型检测面板。".into());
        }
        if tab.authorization.is_some()
            || tab.loading.get()
            || !matches!(
                host(&url).as_deref(),
                Some("chatgpt.com" | "auth.openai.com")
            )
        {
            return Err("请先在当前环境登录 ChatGPT。".into());
        }
        let engine = w.state::<crate::engine::Engine>().inner().clone();
        let owner = uuid::Uuid::new_v4().to_string();
        let reply = engine.request("workspace-oauth-start", json!([owner]));
        tab.authorization = Some(Authorization {
            owner: owner.clone(),
            engine,
            opened: false,
        });
        return Ok((reply, owner));
    }
    let device = tab.authorization.as_ref().ok_or("授权已结束。")?;
    let owner = device.owner.clone();
    if a[0] == "cancel-auth" {
        let reply = device
            .engine
            .request("workspace-oauth-cancel", json!([device.owner]));
        tab.authorization = None;
        tab.callback.replace(None);
        // Releasing the OAuth owner must not navigate away from a form.
        // The user can still return to ChatGPT with the Home button.
        return Ok((reply, owner));
    }
    Ok((
        device
            .engine
            .request("workspace-oauth-status", json!([device.owner])),
        owner,
    ))
}

pub async fn action(w: &WebviewWindow, a: V) -> Result<V> {
    match a[0].as_str() {
        Some("check-account" | "check-cancel" | "check-panel" | "modeltool") => {
            return checks::action(w, &a).await
        }
        Some("recipe-start") => return recipe_start(w, a[1].as_str().unwrap(), &a[2]).await,
        Some("recipe-status") => return recipe_status(w).await,
        Some("recipe-stop") => return recipe_stop(),
        Some("profile-avatar") => {
            let result = recipe_eval(w, a[1].as_str().unwrap(), &json!({"mode":"avatar"})).await;
            return Ok(
                json!({"avatar":result["avatar"],"email":result["email"],"name":result["name"]}),
            );
        }
        Some("external-login") => {
            let reply = main_result(w, move |_| -> Result<Reply> {
                let guard = recipe_lock();
                TABS.with(|tabs| {
                    let tabs = tabs.try_borrow().map_err(failed)?;
                    let tab = tabs.last().ok_or("没有打开的环境。")?;
                    let expected = if let Some(run) = guard.as_ref().filter(|r| r.active()) {
                        if run.tab_id.as_deref() != Some(tab.id.as_str())
                            || !run.manual_authorization().is_some_and(|id| a[1] == id)
                        {
                            return Err("当前任务不在手动授权阶段。".into());
                        }
                        Some(
                            run.current
                                .as_ref()
                                .ok_or("当前任务已结束。")?
                                .email
                                .clone(),
                        )
                    } else {
                        if a[1] != tab.id {
                            return Err("浏览器环境已改变。".into());
                        }
                        None
                    };
                    let auth = tab.authorization.as_ref().ok_or("本次授权已结束。")?;
                    Ok(auth
                        .engine
                        .request("workspace-oauth-browser", json!([auth.owner, expected])))
                })
            })
            .await??;
            return reply
                .await
                .map_err(failed)?
                .map_err(|e| Fail::from(e.as_str()));
        }
        Some("recipe-reopen") => {
            // Reuse the live request only. The renderer never supplies a login URL.
            return main_result(w, move |_| -> Result<V> {
                let guard = recipe_lock();
                let run = guard
                    .as_ref()
                    .filter(|r| r.manual_authorization().is_some_and(|id| a[1] == id))
                    .ok_or("本次授权已结束。")?;
                TABS.with(|tabs| {
                    let mut tabs = tabs.try_borrow_mut().map_err(failed)?;
                    let auth = tabs
                        .last_mut()
                        .filter(|tab| run.tab_id.as_deref() == Some(tab.id.as_str()))
                        .and_then(|tab| tab.authorization.as_mut())
                        .ok_or("授权页不可用。")?;
                    // The next status poll revalidates the owner, deadline and callback.
                    auth.opened = false;
                    Ok(V::Null)
                })
            })
            .await?;
        }
        Some("phone-choice") => {
            let mut guard = recipe_lock();
            if let Some(run) = guard.as_mut() {
                if run.active()
                    && !run.stop_requested
                    && run.phase == RecipePhase::PhoneChoice
                    && run.config_nonce.as_deref() == a[1].as_str()
                {
                    apply_phone_choice(run, a[2].as_str().unwrap(), Instant::now());
                }
            }
            return Ok(recipe_view(guard.as_ref()));
        }
        Some("profile-summary") => {
            let engine = w.state::<crate::engine::Engine>().inner().clone();
            let saved = engine
                .call("state:get", json!([true]))
                .await
                .map_err(|_| Fail::from("无法读取账号"))?;
            return Ok(V::Array(saved["accounts"].as_array().into_iter().flatten().map(|a| json!({
                "displayName":a["displayName"],"email":a["email"],"plan":a["planType"].as_str().or_else(||a["quotaSnapshot"]["planType"].as_str()),
                "until":a["subscription"]["activeUntil"],"disabled":a["disabled"],"reauth":a["needsReauth"]
            })).collect()));
        }
        Some("credential-code") => {
            let email = a[1].as_str().unwrap();
            let rows = load_credentials_file(&credential_file_path(w))?;
            let now = unix_now();
            let code = rows
                .iter()
                .find(|row| {
                    row["email"]
                        .as_str()
                        .is_some_and(|e| e.eq_ignore_ascii_case(email))
                })
                .and_then(|row| row["totpSecret"].as_str())
                .and_then(|key| crate::workspace_recipe::totp_at(key, now).ok());
            return Ok(json!({"code":code,"remaining":30-now%30}));
        }
        Some("credentials-list") => {
            return Ok(json!({
                "credentials": load_credentials_file(&credential_file_path(w))?,
            }));
        }
        _ => {}
    }
    if matches!(
        a[0].as_str(),
        Some("authorize" | "auth-status" | "cancel-auth")
    ) {
        let a_id = a[1].as_str().unwrap().to_owned();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let window = w.clone();
        w.run_on_main_thread(move || {
            let result = TABS.with(|t| {
                authorization_command(&window, &a, t.try_borrow_mut().map_err(failed)?.last_mut())
            });
            let _ = tx.send(result);
        })?;
        let (response, owner) = rx.await.map_err(failed)??;
        let mut progress = response
            .await
            .map_err(failed)?
            .map_err(|e| Fail::from(e.as_str()))?;
        if let Some(url) = progress
            .as_object_mut()
            .and_then(|obj| obj.remove("url"))
            .and_then(|v| v.as_str().map(str::to_owned))
        {
            let callback = Callback::from_login(&url)?;
            let target = a_id;
            let (tx, rx) = tokio::sync::oneshot::channel();
            w.run_on_main_thread(move || {
                let result: Result<()> = TABS.with(|tabs| {
                    let mut tabs = tabs.try_borrow_mut().map_err(failed)?;
                    let tab = tabs
                        .last_mut()
                        .filter(|t| t.id == target)
                        .ok_or("授权已结束。")?;
                    let authorization = tab
                        .authorization
                        .as_mut()
                        .filter(|attempt| attempt.owner == owner)
                        .ok_or("授权已结束。")?;
                    if !authorization.opened {
                        tab.callback.replace(Some(callback));
                        tab.view.load_url(&url).map_err(failed)?;
                        authorization.opened = true;
                    }
                    Ok(())
                });
                let _ = tx.send(result);
            })?;
            rx.await.map_err(failed)??;
        }
        return Ok(progress);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    let window = w.clone();
    w.run_on_main_thread(move || {
        let result = TABS.with(|state| {
            let mut tabs = state.try_borrow_mut().map_err(failed)?;
            let generation = GENERATION.with(Cell::get);
            let r = run(&window, a, &mut tabs);
            if generation != GENERATION.with(Cell::get) {
                tabs.clear();
            }
            r
        });
        let _ = tx.send(result);
    })?;
    rx.await.map_err(failed)?
}

fn boxed_action<'a>(
    w: &'a WebviewWindow,
    a: V,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<V>> + Send + 'a>> {
    Box::pin(action(w, a))
}

async fn main_result<T: Send + 'static>(
    w: &WebviewWindow,
    f: impl FnOnce(&WebviewWindow) -> T + Send + 'static,
) -> Result<T> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let window = w.clone();
    w.run_on_main_thread(move || {
        let _ = tx.send(f(&window));
    })?;
    rx.await.map_err(failed)
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

fn recipe_reset_account(run: &mut RecipeRun) {
    run.manual_phone = false;
    run.avatar = None;
    run.email_submits = 0;
    run.password_submits = 0;
    run.password_sent = false;
    run.totp_submits = 0;
    run.last_totp_step = None;
    run.config_nonce = None;
    run.config_result = None;
    run.authorize_started = false;
    run.last_action = None;
    run.challenge_since = None;
    run.last_authorize_click = None;
    run.last_account_click = None;
}

fn recipe_after_account(run: &mut RecipeRun, now: Instant) {
    run.tab_id = None;
    run.current_profile_id = None;
    run.config_nonce = None;
    run.config_result = None;
    run.last_action = None;
    run.challenge_since = None;
    if run.stop_requested {
        run.outcome = "stopped";
        run.message = "已停止自动登录。".into();
        run.queue.clear();
        run.profile_ids.clear();
        run.current = None;
        run.password_sent = false;
        run.last_totp_step = None;
        return;
    }
    if run.queue.is_empty() {
        run.profile_ids.clear();
        run.outcome = "completed";
        let success = run.results.iter().filter(|row| row["ok"] == true).count();
        let failed = run.results.len().saturating_sub(success);
        run.message = format!("自动登录完成：成功 {success} 个，失败 {failed} 个。");
        return;
    }
    run.phase = RecipePhase::Launch;
    run.message = "继续下一个账号…".into();
    run.deadline = now;
    recipe_reset_account(run);
}

fn recipe_record_current(run: &mut RecipeRun, ok: bool, error: String, now: Instant) {
    let Some(account) = run.current.take() else {
        return;
    };
    let mut row = json!({"email":account.email,"ok":ok,"error":error});
    if let Some(config) = run.config_result.take() {
        row["config"] = config;
    }
    run.results.push(row);
    recipe_after_account(run, now);
}

async fn recipe_drop_tab_async(w: &WebviewWindow, id: &str) -> Result<()> {
    let id = id.to_owned();
    let result: Result<()> =
        main_result(w, move |window| recipe_drop_tab_sync(window, &id)).await?;
    result
}

fn recipe_drop_tab_sync(w: &WebviewWindow, id: &str) -> Result<()> {
    let _ = w;
    TABS.with(|state| -> Result<()> {
        let mut tabs = state.try_borrow_mut().map_err(failed)?;
        if let Some(index) = tabs.iter().position(|tab| tab.id == id) {
            let removed = tabs.remove(index);
            let _ = removed.view.set_visible(false);
            drop(removed);
        }
        Ok(())
    })
}

async fn recipe_fail_current(w: &WebviewWindow, reason: String) {
    let id = {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return;
        };
        if !run.active() {
            return;
        }
        run.tab_id.take()
    };
    if let Some(id) = id {
        let _ = recipe_drop_tab_async(w, &id).await;
    }
    let mut guard = recipe_lock();
    if let Some(run) = guard.as_mut() {
        if run.active() {
            recipe_record_current(run, false, reason, Instant::now());
        }
    }
}

async fn recipe_abort(w: &WebviewWindow, reason: String) {
    let (id, authorizing) = {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return;
        };
        if !run.active() {
            return;
        }
        (run.tab_id.take(), run.authorize_started)
    };
    if let Some(id) = id {
        if authorizing {
            let _ = boxed_action(w, json!(["cancel-auth", id])).await;
        }
        let _ = recipe_drop_tab_async(w, &id).await;
    }
    let mut guard = recipe_lock();
    if let Some(run) = guard.as_mut() {
        if run.active() {
            run.outcome = "failed";
            run.message = format!("自动任务已中止：{reason}");
            run.queue.clear();
            run.profile_ids.clear();
            run.current = None;
            run.current_profile_id = None;
            run.config_nonce = None;
            run.config_result = None;
            run.tab_id = None;
            run.password_sent = false;
        }
    }
}

async fn recipe_eval(w: &WebviewWindow, tab_id: &str, payload: &V) -> V {
    let script = zeroize::Zeroizing::new(format!("({})({})", RECIPE_AGENT, payload));
    let (tx, mut rx) = tokio::sync::mpsc::channel::<std::result::Result<String, String>>(1);
    let tx_err = tx.clone();
    let id = tab_id.to_owned();
    let scheduled = w.run_on_main_thread(move || {
        let result = TABS.with(|state| -> Result<()> {
            let tabs = state.try_borrow().map_err(failed)?;
            let tab = tabs
                .iter()
                .find(|tab| tab.id == id)
                .ok_or("自动任务页面已关闭。")?;
            if tab.loading.get() {
                let _ = tx.try_send(Ok(json!({"event":"wait","reason":"loading"}).to_string()));
                return Ok(());
            }
            tab.view
                .evaluate_script_with_callback(&script, move |raw| {
                    let _ = tx.try_send(Ok(raw));
                })
                .map_err(failed)?;
            Ok(())
        });
        if let Err(error) = result {
            let _ = tx_err.try_send(Err(error.message));
        }
    });
    if scheduled.is_err() {
        return json!({"event":"script_error","detail":"main_thread"});
    }
    let received = tokio::time::timeout(Duration::from_secs(2), rx.recv()).await;
    let Ok(Some(Ok(raw))) = received else {
        return json!({"event":"script_error","detail":"timeout"});
    };
    if raw.trim().is_empty() {
        return json!({"event":"script_error","detail":"empty"});
    }
    serde_json::from_str::<V>(&raw)
        .unwrap_or_else(|_| json!({"event":"script_error","detail":"invalid"}))
}

fn saved_account_emails(state: &V) -> HashSet<String> {
    state["accounts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|row| row["email"].as_str())
        .map(|email| email.trim().to_ascii_lowercase())
        .filter(|email| !email.is_empty())
        .collect()
}

fn credential_file_path(w: &WebviewWindow) -> std::path::PathBuf {
    w.state::<crate::desktop::Shell>()
        .root
        .join("workspace-credentials.dpapi")
}

fn load_credentials_file(path: &Path) -> Result<Vec<V>> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text = std::fs::read_to_string(path)?;
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    let vault = crate::crypto::Vault::open(false)?;
    let raw = vault.unprotect(&text)?;
    serde_json::from_str(&raw).map_err(|_| Fail::from("本机登录凭据文件格式无效。"))
}

fn save_credentials_file(path: &Path, rows: &[V]) -> Result<()> {
    let vault = crate::crypto::Vault::open(false)?;
    let sealed = vault.protect(&serde_json::to_string(rows)?)?;
    let temp = path.with_extension("dpapi.tmp");
    std::fs::write(&temp, sealed)?;
    std::fs::rename(&temp, path)?;
    Ok(())
}

fn merge_credentials(rows: &mut Vec<V>, accounts: &[crate::workspace_recipe::Account], now: u64) {
    for account in accounts {
        let mut entry = json!({
            "email": account.email.as_str(),
            "password": account.password.as_str(),
            "totpSecret": account.totp_secret.as_str(),
            "updatedAt": now,
        });
        if let Some(existing) = rows.iter_mut().find(|row| {
            row["email"]
                .as_str()
                .is_some_and(|email| email.eq_ignore_ascii_case(&account.email))
        }) {
            if let Some(created) = existing.get("createdAt").cloned() {
                entry["createdAt"] = created;
            }
            *existing = entry;
        } else {
            entry["createdAt"] = json!(now);
            rows.push(entry);
        }
    }
    rows.sort_by(|a, b| {
        a["email"]
            .as_str()
            .unwrap_or("")
            .cmp(b["email"].as_str().unwrap_or(""))
    });
}

fn remember_credentials(
    w: &WebviewWindow,
    accounts: &[crate::workspace_recipe::Account],
) -> Result<()> {
    let path = credential_file_path(w);
    let mut rows = load_credentials_file(&path)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    merge_credentials(&mut rows, accounts, now);
    save_credentials_file(&path, &rows)
}

async fn recipe_start(w: &WebviewWindow, input: &str, profiles: &V) -> Result<V> {
    if checks::active() {
        return Err("请先停止模型检测。".into());
    }
    let accounts = crate::workspace_recipe::parse_accounts(input)
        .map_err(|error| Fail::from(error.as_str()))?;
    let rows = profiles
        .as_array()
        .ok_or_else(|| Fail::from("浏览器环境列表无效。"))?;
    if rows.len() != accounts.len() {
        return Err("浏览器环境数量与账号数量不一致。".into());
    }
    let mut profile_ids = VecDeque::new();
    let mut seen_profiles = HashSet::new();
    for (index, (account, row)) in accounts.iter().zip(rows).enumerate() {
        let email = row["email"].as_str().unwrap_or("").trim();
        let id = row["id"].as_str().unwrap_or("");
        if !email.eq_ignore_ascii_case(&account.email) {
            return Err(Fail::from(
                format!("第 {} 个浏览器环境与账号不匹配。", index + 1).as_str(),
            ));
        }
        if !valid_profile_id(id) {
            return Err("浏览器环境 ID 无效。".into());
        }
        if !seen_profiles.insert(id.to_owned()) {
            return Err("不同账号不能共用同一个浏览器环境。".into());
        }
        profile_ids.push_back(id.to_owned());
    }
    if recipe_lock().as_ref().is_some_and(RecipeRun::active) {
        return Err("已有自动登录任务在运行。请等待完成或先停止。".into());
    }
    let engine = w.state::<crate::engine::Engine>().inner().clone();
    let saved = engine
        .call("state:get", json!([true]))
        .await
        .map_err(|_| Fail::from("无法读取已保存的账号列表，请稍后重试。"))?;
    let existing_accounts = saved_account_emails(&saved);
    remember_credentials(w, &accounts)?;
    let home = w.state::<crate::desktop::Shell>().home.clone();
    let desktop =
        match crate::workspace_recipe::ensure_desktop_preferences(&home.join("config.toml")) {
            Ok(prefs) => json!({"ok":true,"changed":prefs.changed,"efforts":prefs.efforts}),
            Err(error) => json!({"ok":false,"changed":false,"efforts":[],"error":error}),
        };
    let cleared = main_result(w, |window| -> Result<()> {
        TABS.with(|state| -> Result<()> {
            let mut tabs = state.try_borrow_mut().map_err(failed)?;
            if tabs.last().is_some_and(|tab| tab.authorization.is_some()) {
                return Err("请先完成或取消当前授权。".into());
            }
            tabs.clear();
            if let Ok(base) = browser_base(window) {
                if let Ok(entries) = std::fs::read_dir(base) {
                    for entry in entries.flatten() {
                        if entry.file_name().to_string_lossy().starts_with("auto-") {
                            let _ = std::fs::remove_dir_all(entry.path());
                        }
                    }
                }
            }
            Ok(())
        })
    })
    .await?;
    cleared?;
    let mut recipe = recipe_lock();
    if checks::active() || recipe.as_ref().is_some_and(RecipeRun::active) {
        return Err("已有浏览器任务正在运行。".into());
    }
    *recipe = Some(new_recipe(
        accounts,
        profile_ids,
        existing_accounts,
        desktop,
    ));
    Ok(recipe_view(recipe.as_ref()))
}

fn new_recipe(
    accounts: Vec<crate::workspace_recipe::Account>,
    profile_ids: VecDeque<String>,
    existing_accounts: HashSet<String>,
    desktop: V,
) -> RecipeRun {
    let total = accounts.len();
    let now = Instant::now();
    RecipeRun {
        queue: accounts.into(),
        total,
        existing_accounts,
        results: Vec::new(),
        current: None,
        profile_ids,
        current_profile_id: None,
        tab_id: None,
        phase: RecipePhase::Launch,
        outcome: "running",
        message: "准备自动登录…".into(),
        stop_requested: false,
        polling: false,
        desktop,
        deadline: now,
        last_action: None,
        challenge_since: None,
        email_submits: 0,
        password_submits: 0,
        password_sent: false,
        totp_submits: 0,
        last_totp_step: None,
        config_nonce: None,
        config_result: None,
        manual_phone: false,
        avatar: None,
        authorize_started: false,
        last_authorize_click: None,
        last_account_click: None,
    }
}

fn recipe_stop() -> Result<V> {
    let mut guard = recipe_lock();
    if let Some(run) = guard.as_mut() {
        if run.active() {
            run.stop_requested = true;
            run.message = "正在停止自动登录…".into();
        }
    }
    Ok(recipe_view(guard.as_ref()))
}

async fn recipe_status(w: &WebviewWindow) -> Result<V> {
    {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return Ok(recipe_view(None));
        };
        if !run.active() || run.polling {
            return Ok(recipe_view(Some(run)));
        }
        run.polling = true;
    }
    let result = recipe_advance(w).await;
    let failed = {
        let mut guard = recipe_lock();
        if let Some(run) = guard.as_mut() {
            run.polling = false;
        }
        result.err().map(|error| error.message)
    };
    if let Some(message) = failed {
        recipe_abort(w, message).await;
        return Ok(recipe_state());
    }
    Ok(recipe_state())
}

async fn recipe_advance(w: &WebviewWindow) -> Result<()> {
    let stop = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if run.active() && run.stop_requested {
            Some((run.tab_id.clone(), run.authorize_started))
        } else {
            None
        }
    };
    if let Some((id, authorizing)) = stop {
        if let Some(id) = id {
            if authorizing {
                let _ = boxed_action(w, json!(["cancel-auth", id])).await;
            }
            let _ = recipe_drop_tab_async(w, &id).await;
        }
        let mut guard = recipe_lock();
        if let Some(run) = guard.as_mut() {
            if run.active() {
                run.outcome = "stopped";
                run.message = "已停止自动登录。".into();
                run.queue.clear();
                run.profile_ids.clear();
                run.current = None;
                run.current_profile_id = None;
                run.config_nonce = None;
                run.config_result = None;
                run.tab_id = None;
                run.password_sent = false;
            }
        }
        return Ok(());
    }
    let phase = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if !run.active() {
            return Ok(());
        }
        run.phase
    };
    match phase {
        RecipePhase::Launch => recipe_launch(w).await,
        RecipePhase::Login => recipe_login(w).await,
        RecipePhase::LoginOnly => recipe_finish_login_only(w).await,
        RecipePhase::Configure => recipe_configure(w).await,
        RecipePhase::PhoneChoice => {
            if let Some(run) = recipe_lock().as_mut() {
                if run.phase == RecipePhase::PhoneChoice && Instant::now() >= run.deadline {
                    run.phase = RecipePhase::PhoneSkip;
                }
            }
            Ok(())
        }
        RecipePhase::PhoneSkip => {
            recipe_fail_current(w, "已跳过手机号确认，环境登录已保留，未导入。".into()).await;
            Ok(())
        }
        RecipePhase::Authorize => recipe_authorize(w).await,
    }
}

async fn recipe_launch(w: &WebviewWindow) -> Result<()> {
    let id = {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return Ok(());
        };
        if !run.active() {
            return Ok(());
        }
        if run.current.is_none() {
            if let Some(account) = run.queue.pop_front() {
                let Some(profile_id) = run.profile_ids.pop_front() else {
                    return Err("缺少对应的浏览器环境。".into());
                };
                run.current = Some(account);
                run.current_profile_id = Some(profile_id);
                recipe_reset_account(run);
            } else {
                run.outcome = "completed";
                run.message = "没有待执行的账号。".into();
                return Ok(());
            }
        }
        let Some(id) = run.current_profile_id.clone() else {
            return Err("缺少对应的浏览器环境。".into());
        };
        let email = run.current.as_ref().unwrap().email.clone();
        run.phase = RecipePhase::Launch;
        run.message = format!("正在为 {email} 打开专属浏览器环境…");
        run.last_action = None;
        run.challenge_since = None;
        id
    };
    let created = main_result(w, {
        let id = id.clone();
        move |window| -> Result<()> {
            let tab = create(window, &id)?;
            let setup = (|| -> Result<()> {
                tab.view.set_bounds(bounds(window)?).map_err(failed)?;
                tab.view.set_visible(true).map_err(failed)?;
                Ok(())
            })();
            if let Err(error) = setup {
                drop(tab);
                return Err(error);
            }
            TABS.with(|state| -> Result<()> {
                let mut tabs = state.try_borrow_mut().map_err(failed)?;
                tabs.push(tab);
                Ok(())
            })?;
            Ok(())
        }
    })
    .await;
    match created {
        Ok(Ok(())) => {
            let mut guard = recipe_lock();
            if let Some(run) = guard.as_mut() {
                if run.active() {
                    run.tab_id = Some(id);
                    run.phase = RecipePhase::Login;
                    run.last_action = None;
                    run.deadline = Instant::now() + Duration::from_secs(180);
                    run.message = "正在打开登录页面…".into();
                }
            }
        }
        Ok(Err(error)) => {
            recipe_fail_current(w, format!("无法打开专属浏览器环境：{}", error.message)).await;
        }
        Err(error) => return Err(error),
    }
    Ok(())
}

async fn recipe_login(w: &WebviewWindow) -> Result<()> {
    let snapshot = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Login {
            return Ok(());
        }
        let Some(account) = run.current.as_ref() else {
            return Ok(());
        };
        (
            run.tab_id.clone(),
            run.deadline,
            run.last_action,
            run.last_totp_step,
            run.totp_submits,
            account.email.clone(),
            account.password.clone(),
            account.totp_secret.clone(),
            run.password_sent,
            run.email_submits > 0 || run.password_submits > 0,
        )
    };
    let Some(tab_id) = snapshot.0 else {
        recipe_fail_current(w, "自动任务页面已关闭，未导入。".into()).await;
        return Ok(());
    };
    let now = Instant::now();
    if now >= snapshot.1 {
        recipe_fail_current(w, "登录超时，未导入该账号。".into()).await;
        return Ok(());
    }
    if snapshot
        .2
        .is_some_and(|last| now.duration_since(last) < RECIPE_COOLDOWN)
    {
        return Ok(());
    }
    let step = unix_now() / 30;
    let totp = if snapshot.3 != Some(step) && snapshot.4 < 3 {
        crate::workspace_recipe::totp_at(&snapshot.7, unix_now()).unwrap_or_default()
    } else {
        String::new()
    };
    let payload = json!({
        "mode": "login",
        "email": &snapshot.5,
        "password": snapshot.6.as_str(),
        "totp": totp,
        "afterPassword": snapshot.8,
        "attempted": snapshot.9,
    });
    let result = recipe_eval(w, &tab_id, &payload).await;
    let event = result["event"].as_str().unwrap_or("script_error");
    let mut fail_reason: Option<String> = None;
    {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Login {
            return Ok(());
        }
        match event {
            "logged_in" => {
                run.avatar = result["avatar"]
                    .as_str()
                    .filter(|v| v.len() <= 16384 && v.starts_with("data:image/png;base64,"))
                    .map(str::to_owned);
                let already_saved = run
                    .current
                    .as_ref()
                    .is_some_and(|account| run.existing_accounts.contains(&account.email));
                run.last_action = None;
                run.challenge_since = None;
                if already_saved {
                    run.phase = RecipePhase::LoginOnly;
                    run.message = "登录成功，账号已在 CapySwitch，仅保留环境登录。".into();
                    run.deadline = now + Duration::from_secs(30);
                } else {
                    run.phase = RecipePhase::Configure;
                    run.config_nonce = Some(uuid::Uuid::new_v4().to_string());
                    run.config_result = None;
                    run.deadline = now + Duration::from_secs(35);
                    run.message = "登录成功，正在检查并配置账户…".into();
                }
            }
            "wrong_account" => {
                fail_reason = Some("登录后的账号与输入邮箱不一致，未继续。".into());
            }
            "email_otp" => {
                fail_reason = Some("该账号要求邮箱验证码；固定流程只支持密码 + TOTP。".into());
            }
            "signup_required" => {
                fail_reason = Some("页面要求创建密码或注册，未继续。".into());
            }
            "rejected" => {
                let detail = result["detail"].as_str().unwrap_or("").trim();
                fail_reason = Some(if detail.is_empty() {
                    "登录被网站拒绝。".into()
                } else {
                    format!("登录被网站拒绝：{detail}")
                });
            }
            "challenge" => {
                run.challenge_since = Some(now);
                run.deadline = now + Duration::from_secs(180);
                run.message = "请在右侧页面完成人机验证；完成后会自动继续。".into();
            }
            "email_submitted" => {
                run.email_submits += 1;
                run.last_action = Some(now);
                run.message = "已提交邮箱，正在等待密码登录…".into();
                run.deadline = now + Duration::from_secs(90);
                if run.email_submits >= 6 {
                    fail_reason =
                        Some("多次提交邮箱仍未进入密码登录页，账号可能不支持密码登录。".into());
                }
            }
            "password_choice" => {
                run.last_action = Some(now);
                run.message = "已选择密码登录，正在等待密码输入…".into();
                run.deadline = now + Duration::from_secs(60);
            }
            "password_submitted" => {
                run.password_submits += 1;
                run.password_sent = true;
                run.last_action = Some(now);
                run.message = "已提交密码，正在等待动态验证码…".into();
                run.deadline = now + Duration::from_secs(90);
                if run.password_submits >= 6 {
                    fail_reason = Some("多次提交密码仍未通过，请检查密码或账号的登录方式。".into());
                }
            }
            "totp_submitted" => {
                run.totp_submits += 1;
                run.last_totp_step = Some(step);
                run.last_action = Some(now);
                run.message = "已提交动态验证码，等待登录完成…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "totp_wait" => {
                if run.totp_submits >= 3 {
                    fail_reason =
                        Some("TOTP 验证码多次未通过或已过期，请检查 TOTP 密钥与系统时间。".into());
                } else {
                    run.message = "已提交动态验证码，等待验证结果…".into();
                }
            }
            "verification_choice" => {
                run.last_action = Some(now);
                run.message = "已选择验证器应用，等待输入动态验证码…".into();
            }
            "help_dismissed" => {
                run.last_action = Some(now);
                run.message = "已关闭验证码帮助，继续登录…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "login_clicked" => {
                run.last_action = Some(now);
                run.message = "正在打开登录页面…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "wait" => {
                if run.last_action.is_none() {
                    let message = match result["reason"].as_str().unwrap_or("") {
                        "checking_session" => "正在确认登录状态…",
                        "loading" => "正在加载登录页面…",
                        _ => "正在识别登录页面…",
                    };
                    run.message = message.into();
                } else if run.challenge_since.is_some() {
                    run.message = "验证已通过，继续登录…".into();
                }
            }
            _ => {}
        }
        if event != "challenge" {
            run.challenge_since = None;
        }
    }
    if let Some(reason) = fail_reason {
        recipe_fail_current(w, reason).await;
    }
    Ok(())
}

async fn recipe_finish_login_only(w: &WebviewWindow) -> Result<()> {
    let tab_id = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::LoginOnly {
            return Ok(());
        }
        run.tab_id.clone()
    };
    if let Some(tab_id) = tab_id {
        let _ = recipe_drop_tab_async(w, &tab_id).await;
    }
    let mut guard = recipe_lock();
    if let Some(run) = guard.as_mut() {
        if run.active() && run.phase == RecipePhase::LoginOnly {
            if let Some(account) = run.current.take() {
                run.results.push(json!({
                    "email": account.email,
                    "ok": true,
                    "error": "",
                    "loginOnly": true,
                }));
                recipe_after_account(run, Instant::now());
            }
        }
    }
    Ok(())
}

fn start_authorization(run: &mut RecipeRun, now: Instant, manual: bool) {
    run.phase = RecipePhase::Authorize;
    run.manual_phone = manual;
    run.authorize_started = false;
    run.last_action = None;
    run.last_authorize_click = None;
    run.last_account_click = None;
    run.last_totp_step = None;
    run.totp_submits = 0;
    run.deadline = now + Duration::from_secs(180);
    run.message = "正在打开官方授权页面…".into();
}

fn apply_phone_choice(run: &mut RecipeRun, choice: &str, now: Instant) {
    if now >= run.deadline {
        run.phase = RecipePhase::PhoneSkip;
        return;
    }
    match choice {
        "continue" => start_authorization(run, now, true),
        "retry" => {
            run.config_nonce = Some(uuid::Uuid::new_v4().to_string());
            run.phase = RecipePhase::Configure;
            run.message = "正在重新检查手机号…".into();
            run.deadline = now + Duration::from_secs(35);
        }
        _ => run.phase = RecipePhase::PhoneSkip,
    }
}

async fn recipe_configure(w: &WebviewWindow) -> Result<()> {
    let snapshot = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Configure {
            return Ok(());
        }
        let Some(account) = run.current.as_ref() else {
            return Ok(());
        };
        let Some(nonce) = run.config_nonce.clone() else {
            return Ok(());
        };
        (
            run.tab_id.clone(),
            run.deadline,
            account.email.clone(),
            nonce,
            run.config_result.is_some(),
        )
    };
    let Some(tab_id) = snapshot.0 else {
        recipe_fail_current(w, "自动任务页面已关闭，未导入。".into()).await;
        return Ok(());
    };
    let now = Instant::now();
    if now >= snapshot.1 {
        recipe_fail_current(w, "账户核验超时，未导入。".into()).await;
        return Ok(());
    }
    let payload = json!({
        "mode": if snapshot.4 { "phone" } else { "configure" },
        "email": &snapshot.2,
        "nonce": &snapshot.3,
    });
    let result = recipe_eval(w, &tab_id, &payload).await;
    let event = result["event"].as_str().unwrap_or("script_error");
    let mut fail_reason: Option<String> = None;
    {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Configure {
            return Ok(());
        }
        if event == "config_done" {
            let config = result["result"].clone();
            let email_matches = config["email"]
                .as_str()
                .is_some_and(|value| value.eq_ignore_ascii_case(&snapshot.2));
            if config["ok"].as_bool() == Some(true) && email_matches {
                if let Some(previous) = run.config_result.as_mut() {
                    previous["phone"] = config["phone"].clone();
                } else {
                    run.config_result = Some(config);
                }
                let phone_ok = run
                    .config_result
                    .as_ref()
                    .is_some_and(|config| config["phone"]["ok"].as_bool() == Some(true));
                let phone_bound = run
                    .config_result
                    .as_ref()
                    .is_some_and(|config| config["phone"]["bound"].as_bool() == Some(true));
                if phone_ok && phone_bound {
                    start_authorization(run, now, false);
                } else {
                    run.phase = RecipePhase::PhoneChoice;
                    run.deadline = now + Duration::from_secs(15);
                    run.message = if phone_ok {
                        "未检测到绑定的手机号。继续登录 Codex 吗？"
                    } else {
                        "手机号状态未知。继续登录 Codex 吗？"
                    }
                    .into();
                }
            } else {
                let code = config["error"].as_str().unwrap_or("invalid_result");
                fail_reason = Some(format!("无法核验登录账号（{code}），未导入。"));
            }
        } else if event == "script_error" && run.message.starts_with("登录成功") {
            run.message = "正在检查账户设置…".into();
        }
    }
    if let Some(reason) = fail_reason {
        recipe_fail_current(w, reason).await;
    }
    Ok(())
}

async fn recipe_authorize(w: &WebviewWindow) -> Result<()> {
    let snapshot = {
        let guard = recipe_lock();
        let Some(run) = guard.as_ref() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Authorize {
            return Ok(());
        }
        let Some(account) = run.current.as_ref() else {
            return Ok(());
        };
        (
            run.tab_id.clone(),
            run.authorize_started,
            run.deadline,
            run.last_action,
            run.last_totp_step,
            run.totp_submits,
            account.email.clone(),
            account.password.clone(),
            account.totp_secret.clone(),
            run.password_sent,
            run.email_submits > 0 || run.password_submits > 0 || run.totp_submits > 0,
            run.last_account_click,
            run.manual_phone,
        )
    };
    let Some(tab_id) = snapshot.0 else {
        recipe_fail_current(w, "自动任务页面已关闭，未导入。".into()).await;
        return Ok(());
    };
    let now = Instant::now();
    if now >= snapshot.2 {
        if snapshot.1 {
            let _ = boxed_action(w, json!(["cancel-auth", tab_id])).await;
        }
        recipe_fail_current(w, "官方授权超时，未导入。".into()).await;
        return Ok(());
    }
    if !snapshot.1 {
        match boxed_action(w, json!(["authorize", tab_id])).await {
            Ok(_) => {
                let mut guard = recipe_lock();
                if let Some(run) = guard.as_mut() {
                    if run.active() && run.phase == RecipePhase::Authorize {
                        run.authorize_started = true;
                        run.last_action = None;
                        run.deadline = Instant::now()
                            + Duration::from_secs(if run.manual_phone { 300 } else { 180 });
                        run.message = if run.manual_phone {
                            "请在右侧登录 Codex。如需手机验证，请手动输入验证码。"
                        } else {
                            "正在等待官方授权确认…"
                        }
                        .into();
                    }
                }
            }
            Err(error) => {
                recipe_fail_current(w, format!("无法开始官方授权：{}", error.message)).await;
            }
        }
        return Ok(());
    }
    let progress = match boxed_action(w, json!(["auth-status", tab_id])).await {
        Ok(progress) => progress,
        Err(_) if snapshot.12 => {
            // A temporary status failure must not close manual verification.
            // Keep the existing deadline and continue polling without touching the page.
            if let Some(run) = recipe_lock().as_mut() {
                if run.active() && run.phase == RecipePhase::Authorize && run.manual_phone {
                    run.message = "暂时无法读取授权状态，正在重试。请保留右侧页面。".into();
                }
            }
            return Ok(());
        }
        Err(error) => {
            recipe_fail_current(w, format!("官方授权状态读取失败：{}", error.message)).await;
            return Ok(());
        }
    };
    let state = progress["state"].as_str().unwrap_or("");
    if state == "done" {
        let _ = boxed_action(w, json!(["cancel-auth", tab_id])).await;
        let _ = recipe_drop_tab_async(w, &tab_id).await;
        let mut guard = recipe_lock();
        if let Some(run) = guard.as_mut() {
            if run.active() && run.phase == RecipePhase::Authorize {
                recipe_record_current(run, true, String::new(), Instant::now());
            }
        }
        return Ok(());
    }
    if state != "waiting" && state != "starting" {
        let _ = boxed_action(w, json!(["cancel-auth", tab_id])).await;
        let reason = if state == "cancelled" {
            "官方授权已取消，未导入。".to_owned()
        } else {
            format!("官方授权未完成（{state}），未导入。")
        };
        recipe_fail_current(w, reason).await;
        return Ok(());
    }
    // The official page owns every input and click during manual verification.
    if snapshot.12
        || snapshot
            .3
            .is_some_and(|last| now.duration_since(last) < RECIPE_COOLDOWN)
    {
        return Ok(());
    }
    let account_cooldown = snapshot
        .11
        .is_some_and(|last| now.duration_since(last) < ACCOUNT_CHOICE_COOLDOWN);
    let step = unix_now() / 30;
    let totp = if snapshot.4 != Some(step) && snapshot.5 < 3 {
        crate::workspace_recipe::totp_at(&snapshot.8, unix_now()).unwrap_or_default()
    } else {
        String::new()
    };
    let payload = json!({
        "mode": "authorize",
        "email": &snapshot.6,
        "password": snapshot.7.as_str(),
        "totp": totp,
        "afterPassword": snapshot.9,
        "attempted": snapshot.10,
        "accountCooldown": account_cooldown,
    });
    let result = recipe_eval(w, &tab_id, &payload).await;
    let event = result["event"].as_str().unwrap_or("script_error");
    let mut fail_reason: Option<String> = None;
    {
        let mut guard = recipe_lock();
        let Some(run) = guard.as_mut() else {
            return Ok(());
        };
        if !run.active() || run.phase != RecipePhase::Authorize {
            return Ok(());
        }
        match event {
            "authorize_clicked" => {
                run.last_action = Some(now);
                run.last_authorize_click = Some(now);
                run.message = "已确认授权，等待导入完成…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "email_submitted" => {
                run.email_submits += 1;
                run.last_action = Some(now);
                run.message = "官方授权要求重新验证邮箱…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "password_choice" => {
                run.last_action = Some(now);
                run.message = "官方授权要求重新输入密码…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "password_submitted" => {
                run.password_submits += 1;
                run.password_sent = true;
                run.last_action = Some(now);
                run.message = "官方授权正在验证密码…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "totp_submitted" => {
                run.totp_submits += 1;
                run.last_totp_step = Some(step);
                run.last_action = Some(now);
                run.message = "官方授权正在验证动态验证码…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "totp_wait" => {
                if run.totp_submits >= 3 {
                    fail_reason = Some("官方授权阶段的 TOTP 验证码多次未通过。".into());
                }
            }
            "verification_choice" | "login_clicked" => {
                run.last_action = Some(now);
                run.message = "正在完成官方授权验证…".into();
            }
            "account_chosen" => {
                run.last_action = Some(now);
                run.last_account_click = Some(now);
                run.message = "已选择登录账号，等待授权确认…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "help_dismissed" => {
                run.last_action = Some(now);
                run.message = "已关闭验证码帮助，继续授权验证…".into();
                run.deadline = now + Duration::from_secs(90);
            }
            "challenge" => {
                run.challenge_since = Some(now);
                run.deadline = now + Duration::from_secs(180);
                run.message = "请在右侧页面完成人机验证；完成后会继续授权。".into();
            }
            "email_otp" => {
                fail_reason = Some("官方授权要求邮箱验证码，未继续。".into());
            }
            "signup_required" => {
                fail_reason = Some("官方授权页面要求创建密码或注册，未继续。".into());
            }
            "wrong_account" => {
                fail_reason = Some("官方授权页面的账号与输入邮箱不一致，未继续。".into());
            }
            "rejected" => {
                let detail = result["detail"].as_str().unwrap_or("").trim();
                fail_reason = Some(if detail.is_empty() {
                    "官方授权验证被网站拒绝。".into()
                } else {
                    format!("官方授权验证被网站拒绝：{detail}")
                });
            }
            _ => {}
        }
        if event != "challenge" {
            run.challenge_since = None;
        }
    }
    if let Some(reason) = fail_reason {
        let _ = boxed_action(w, json!(["cancel-auth", tab_id])).await;
        recipe_fail_current(w, reason).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phone_choice_retry_manual_and_expiry() {
        let now = Instant::now();
        let pending = || {
            let mut run = new_recipe(vec![], VecDeque::new(), HashSet::new(), V::Null);
            run.phase = RecipePhase::PhoneChoice;
            run.config_nonce = Some("original".into());
            run.deadline = now + Duration::from_secs(15);
            run
        };
        let mut run = pending();
        apply_phone_choice(&mut run, "retry", now);
        assert!(run.phase == RecipePhase::Configure);
        assert_ne!(run.config_nonce.as_deref(), Some("original"));
        let mut run = pending();
        apply_phone_choice(&mut run, "continue", now);
        assert!(run.phase == RecipePhase::Authorize && run.manual_phone);
        assert!(run.manual_authorization().is_none());
        run.authorize_started = true;
        assert_eq!(run.manual_authorization(), Some("original"));
        run.stop_requested = true;
        assert!(run.manual_authorization().is_none());
        let mut run = pending();
        apply_phone_choice(&mut run, "skip", now);
        assert!(run.phase == RecipePhase::PhoneSkip);
        let mut run = pending();
        apply_phone_choice(&mut run, "continue", now + Duration::from_secs(15));
        assert!(run.phase == RecipePhase::PhoneSkip && !run.manual_phone);
    }

    #[test]
    fn workspace_address_and_oauth() {
        assert!(browser_page("blob:https://example.org/abc"));
        assert!(browser_page("https://example.org/image.png"));
        for url in [
            "file:///x",
            "javascript:alert(1)",
            "blob:file:///x",
            "http://localhost",
            "blob:https://127.0.0.1/x",
        ] {
            assert!(!browser_page(url));
        }
        assert!(site("https://example.com/docs").is_some());
        for url in [
            "http://example.com",
            "https://tauri.localhost",
            "https://127.0.0.1",
            "file:///x",
            "https://user@example.com",
        ] {
            assert!(site(url).is_none());
        }
        let target = "http://127.0.0.1:1455/auth/callback";
        let mut direct = tauri::Url::parse("https://auth.openai.com/oauth/authorize").unwrap();
        direct
            .query_pairs_mut()
            .append_pair("state", "demo")
            .append_pair("redirect_uri", target);
        let mut outer = tauri::Url::parse("https://chatgpt.com/codex/desktop-auth").unwrap();
        outer
            .query_pairs_mut()
            .append_pair("authorize_url", direct.as_str());
        for url in [direct, outer] {
            let c = Callback::from_login(url.as_str()).unwrap();
            let ok = format!("{target}?code=sample&state=demo");
            assert!(c.accepts(&ok));
            for bad in [
                ok.replace("demo", "wrong"),
                ok.replace("1455", "1456"),
                ok.replace("127.0.0.1", "localhost"),
                format!("{ok}&state=demo"),
            ] {
                assert!(!c.accepts(&bad));
            }
        }
    }
    #[test]
    fn credentials_are_encrypted_and_merged_locally() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workspace-credentials.dpapi");
        let original = vec![json!({
            "email": "keep@example.com",
            "password": "keep-password",
            "totpSecret": "KEEPSECRET",
            "createdAt": 1,
            "updatedAt": 1,
        })];
        save_credentials_file(&path, &original).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("keep-password"));
        assert!(!raw.contains("KEEPSECRET"));
        let mut rows = load_credentials_file(&path).unwrap();
        let accounts = vec![crate::workspace_recipe::Account {
            email: "keep@example.com".into(),
            password: zeroize::Zeroizing::new("new-password".into()),
            totp_secret: zeroize::Zeroizing::new("NEWSECRET".into()),
        }];
        merge_credentials(&mut rows, &accounts, 99);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["password"], "new-password");
        assert_eq!(rows[0]["totpSecret"], "NEWSECRET");
        assert_eq!(rows[0]["createdAt"], 1);
        assert_eq!(rows[0]["updatedAt"], 99);
        save_credentials_file(&path, &rows).unwrap();
        assert_eq!(
            load_credentials_file(&path).unwrap()[0]["totpSecret"],
            "NEWSECRET"
        );
    }

    #[test]
    fn saved_account_emails_matches_existing_accounts() {
        let state = json!({
            "accounts": [
                {"email": " One@Example.com "},
                {"email": "two@example.com"},
                {"displayName": "no email"},
                {"email": ""}
            ]
        });
        let emails = saved_account_emails(&state);
        assert_eq!(emails.len(), 2);
        assert!(emails.contains("one@example.com"));
        assert!(emails.contains("two@example.com"));
        assert!(saved_account_emails(&json!({})).is_empty());
    }
    #[test]
    fn fixed_destinations_and_local_ids() {
        assert_eq!(host(HOME).as_deref(), Some("chatgpt.com"));
        for s in [
            "https://chatgpt.com.evil.invalid/",
            "https://user@chatgpt.com/",
            "http://chatgpt.com",
            "file:///x",
            "https://chatgpt.com:444/",
            "http://tauri.localhost/",
        ] {
            assert!(host(s).is_none());
        }
        let profile_id = uuid::Uuid::new_v4().to_string();
        assert!(valid(&json!(["open", profile_id])));
        assert!(valid(&json!(["profile-avatar", profile_id])));
        assert!(valid(&json!(["recipe-reopen", profile_id])));
        assert!(valid(&json!(["external-login", profile_id])));
        assert!(!valid(&json!(["external-login", HOME])));
        assert!(!valid(&json!(["external-login", profile_id, HOME])));
        assert!(!valid(&json!(["recipe-reopen", HOME])));
        for choice in ["skip", "retry", "continue"] {
            assert!(valid(&json!(["phone-choice", profile_id, choice])));
        }
        assert!(!valid(&json!(["phone-choice", profile_id, "unknown"])));
        assert!(!valid(&json!(["phone-choice", "bad", "continue"])));
        let delete_id = uuid::Uuid::new_v4().to_string();
        assert!(valid(&json!(["delete", delete_id])));
        assert!(valid(&json!([
            "recipe-start",
            "a@example.com----pw----JBSWY3DPEHPK3PXP",
            [{"email":"a@example.com","id":uuid::Uuid::new_v4().to_string()}]
        ])));
        assert!(valid(&json!(["recipe-status"])));
        assert!(valid(&json!(["recipe-stop"])));
        assert!(valid(&json!(["credentials-list"])));
        assert!(valid(&json!(["profile-summary"])));
        assert!(valid(&json!(["credential-code", "sample@example.com"])));
        assert!(!valid(&json!(["credential-code", ""])));
        assert!(!valid(&json!([
            "credential-code",
            "sample@example.com",
            "extra"
        ])));
        for a in [
            json!(["open", "../other"]),
            json!(["open", HOME]),
            json!(["delete", "not-a-uuid"]),
            json!(["status", 1]),
            json!(["login"]),
            json!(["authorize", HOME]),
            json!(["auth-status"]),
            json!(["cancel-auth", "123"]),
            json!(["recipe-start"]),
            json!(["recipe-start", ""]),
            json!(["recipe-start", 7]),
            json!(["recipe-start", "a@example.com----pw----JBSWY3DPEHPK3PXP"]),
            json!(["recipe-start", "a@example.com----pw----JBSWY3DPEHPK3PXP", [{"email":"a@example.com","id":"bad"}]]),
            json!(["recipe-status", 1]),
            json!(["recipe-stop", "now"]),
            json!(["credentials-list", "extra"]),
            json!([]),
        ] {
            assert!(!valid(&a));
        }
    }
}
