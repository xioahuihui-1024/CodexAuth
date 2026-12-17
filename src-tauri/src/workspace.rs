//! The shell is local Tauri UI. Remote pages are plain WebView2 children, with
//! no Tauri initialization scripts, commands, custom protocols, or IPC handlers.
use crate::{Fail, Result};
use serde_json::{json, Value as V};
use std::{
    cell::{Cell, RefCell},
    path::Path,
    rc::Rc,
};
use tauri::{Manager, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment7, ICoreWebView2Settings4,
};
use windows::core::{Interface, PWSTR};
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows, WebViewExtWindows};

const HOME: &str = "https://chatgpt.com/";
const MAX_LIVE: usize = 2;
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
    GENERATION.with(|g| g.set(g.get().wrapping_add(1)));
    TABS.with(|t| {
        if let Ok(mut tabs) = t.try_borrow_mut() {
            tabs.clear()
        }
    });
}

pub fn valid(a: &V) -> bool {
    let Some(args) = a.as_array() else {
        return false;
    };
    match a[0].as_str() {
        Some("navigate") => {
            args.len() == 2
                && a[1]
                    .as_str()
                    .is_some_and(|url| url.len() <= 8192 && site(url).is_some())
        }
        Some("open" | "authorize" | "cancel-auth" | "auth-status") => {
            args.len() == 2
                && a[1].as_str().is_some_and(|id| {
                    uuid::Uuid::parse_str(id)
                        .is_ok_and(|u| u.get_version_num() == 4 && u.to_string() == id)
                })
        }
        Some(
            "cover" | "uncover" | "home" | "back" | "forward" | "reload" | "resize" | "status"
            | "pause",
        ) => args.len() == 1,
        _ => false,
    }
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

fn create(w: &WebviewWindow, id: &str) -> Result<Tab> {
    let shell = w.state::<crate::desktop::Shell>();
    let root = if shell.smoke || cfg!(debug_assertions) {
        shell.root.clone()
    } else {
        w.path().app_local_data_dir()?
    };
    let base = root.join("BrowserWorkspaces");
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
        .with_browser_accelerator_keys(false)
        .with_general_autofill_enabled(false)
        .with_default_context_menus(false)
        .with_navigation_handler(move |url| {
            let ok = url == "about:blank"
                || site(&url).is_some()
                || allowed_callback
                    .borrow()
                    .as_ref()
                    .is_some_and(|callback| callback.accepts(&url));
            denied.set(!ok);
            ok
        })
        .with_new_window_req_handler(move |_, _| {
            popup.set(true);
            wry::NewWindowResponse::Deny
        })
        .with_permission_handler(|_| wry::PermissionResponse::Deny)
        .with_download_started_handler(|_, _| false)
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
    if tabs.last().is_some_and(|t| t.authorization.is_some())
        && !matches!(op, "status" | "resize" | "reload")
    {
        return Err("请先完成或取消授权。".into());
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
    Ok(
        json!({"address":address,"id":t.id,"live":tabs.iter().map(|t|&t.id).collect::<Vec<_>>(),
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
        let _ = tab.view.load_url(HOME);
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workspace_address_and_oauth() {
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
        assert!(valid(&json!(["open", uuid::Uuid::new_v4().to_string()])));
        for a in [
            json!(["open", "../other"]),
            json!(["open", HOME]),
            json!(["status", 1]),
            json!(["login"]),
            json!(["authorize", HOME]),
            json!(["auth-status"]),
            json!(["cancel-auth", "123"]),
            json!([]),
        ] {
            assert!(!valid(&a));
        }
    }
}
