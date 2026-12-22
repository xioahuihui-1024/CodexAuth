use super::{browser_base, create_view, failed, main_result, recipe_lock, site, valid_profile_id};
use super::{RecipeRun, Tab, TABS};
use crate::{Fail, Result};
use serde_json::{json, Value as V};
use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::WebviewWindow;
use tauri_plugin_opener::OpenerExt;

const MODELTOOL: &str = "https://www.modeltool.cn/trace.html?mode=manual";
const AGENT: &str = include_str!("check_agent.js");
const MAX_REPLY: usize = 256 * 1024;
static ACTIVE: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);
thread_local! {
    static PAGE: RefCell<Option<Tab>> = const { RefCell::new(None) };
}

pub(super) fn active() -> bool {
    ACTIVE.lock().unwrap().is_some()
}

fn cancel() {
    if let Some(flag) = ACTIVE.lock().unwrap().as_ref() {
        flag.store(true, Ordering::SeqCst);
    }
}

pub(super) fn close() {
    cancel();
    PAGE.with(|page| page.borrow_mut().take());
}

pub(super) fn chat_url(url: &str) -> bool {
    site(url).is_some_and(|url| url.host_str() == Some("chatgpt.com"))
}

pub(crate) fn valid(args: &[V]) -> bool {
    match args.first().and_then(V::as_str) {
        Some("check-catalog") => {
            (args.len() == 2 || args.len() == 3)
                && args[1].as_str().is_some_and(valid_profile_id)
                && (args.len() == 2
                    || args[2]
                        .as_str()
                        .is_some_and(|model| !model.is_empty() && model.len() <= 200))
        }
        Some("check-cancel" | "modeltool") => args.len() == 1,
        Some("check-account") => {
            args.len() == 3
                && args[1].as_str().is_some_and(valid_profile_id)
                && args[2].as_object().is_some_and(|fields| {
                    fields.len() == 3
                        && args[2]["effort"]
                            .as_str()
                            .is_some_and(|effort| effort.len() <= 120)
                        && args[2]["model"]
                            .as_str()
                            .is_some_and(|model| !model.trim().is_empty() && model.len() <= 200)
                        && args[2]["prompt"].as_str().is_some_and(|prompt| {
                            !prompt.trim().is_empty() && prompt.len() <= 32 * 1024
                        })
                })
        }
        _ => false,
    }
}

struct Run {
    window: WebviewWindow,
    cancelled: Arc<AtomicBool>,
}

impl Drop for Run {
    fn drop(&mut self) {
        let flag = self.cancelled.clone();
        if self
            .window
            .run_on_main_thread(move || clear_if_owner(&flag))
            .is_err()
        {
            ACTIVE.lock().unwrap().take();
        }
    }
}

fn clear_if_owner(flag: &Arc<AtomicBool>) {
    let mut active = ACTIVE.lock().unwrap();
    if active
        .as_ref()
        .is_some_and(|current| Arc::ptr_eq(current, flag))
    {
        PAGE.with(|page| page.borrow_mut().take());
        *active = None;
    }
}

pub(crate) async fn action(w: &WebviewWindow, args: &V) -> Result<V> {
    match args[0].as_str() {
        Some("modeltool") => {
            w.opener()
                .open_url(MODELTOOL, None::<&str>)
                .map_err(failed)?;
            Ok(V::Null)
        }
        Some("check-cancel") => {
            cancel();
            Ok(V::Null)
        }
        _ => run(w, args).await,
    }
}

async fn run(w: &WebviewWindow, args: &V) -> Result<V> {
    let id = args[1].as_str().unwrap().to_owned();
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let recipe = recipe_lock();
        let mut active = ACTIVE.lock().unwrap();
        if active.is_some() || recipe.as_ref().is_some_and(RecipeRun::active) {
            return Err("已有浏览器任务正在运行。".into());
        }
        *active = Some(cancelled.clone());
    }
    let run = Run {
        window: w.clone(),
        cancelled,
    };
    let catalog = args[0] == "check-catalog";
    let config = if catalog {
        json!({"model":args[2],"catalog":true})
    } else {
        args[2].clone()
    };
    let result = run_account(&run, id, &config).await;
    let flag = run.cancelled.clone();
    main_result(w, move |_| clear_if_owner(&flag)).await?;
    result
}

async fn run_account(run: &Run, id: String, config: &V) -> Result<V> {
    let w = &run.window;
    let flag = run.cancelled.clone();
    main_result(w, move |window| -> Result<()> {
        if flag.load(Ordering::SeqCst) {
            return Err("检测已停止。".into());
        }
        let authorizing =
            TABS.with(|tabs| tabs.borrow().iter().any(|tab| tab.authorization.is_some()));
        if authorizing {
            return Err("请先完成或取消浏览器授权。".into());
        }
        if !browser_base(window)?.join(&id).is_dir() {
            return Err("该环境还未登录。请先在此环境打开 ChatGPT。".into());
        }
        let view = create_view(window, &id, true)?;
        PAGE.with(|page| page.replace(Some(view)));
        Ok(())
    })
    .await??;

    let mut sent = false;
    let mut deadline = tokio::time::Instant::now() + Duration::from_secs(35);
    loop {
        if run.cancelled.load(Ordering::SeqCst) {
            return Err("检测已停止。已发送的请求可在 ChatGPT 会话中查看。".into());
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(if sent {
                "等待模型回答超时。"
            } else {
                "未能确认登录状态、指定模型或发送按钮。请检查对应浏览器环境。"
            }
            .into());
        }
        let payload = json!({"model":config["model"],"effort":config["effort"],"prompt":config["prompt"],"catalog":config["catalog"],"pollOnly":sent});
        let reply = evaluate(w, payload, run.cancelled.clone()).await?;
        match reply["state"].as_str() {
            Some("catalog") if config["catalog"] == true => {
                let choices = reply["choices"].as_array().ok_or("无法读取网页选项。")?;
                return Ok(json!(choices
                    .iter()
                    .filter_map(V::as_str)
                    .filter(|choice| !choice.is_empty() && choice.len() <= 120)
                    .take(40)
                    .collect::<Vec<_>>()));
            }
            Some("effort-missing") => return Err("无法确认所选强度，题目未发送。".into()),
            Some("sent") if !sent => {
                sent = true;
                deadline = tokio::time::Instant::now() + Duration::from_secs(240);
            }
            Some("done") if sent => {
                let answer = reply["answer"]
                    .as_str()
                    .filter(|text| !text.is_empty() && text.len() <= MAX_REPLY)
                    .ok_or("模型回答为空或超过大小限制。")?;
                let model = reply["model"].as_str().filter(|model| model.len() <= 128);
                return Ok(json!({"answer":answer,"observedModel":model}));
            }
            Some("sign-in") => return Err("该环境需要登录 ChatGPT。".into()),
            Some("model-missing") => return Err("该环境的模型菜单中找不到指定名称。".into()),
            Some("challenge") => return Err("网页需要手动验证，请在对应环境完成。".into()),
            Some("draft") => return Err("新对话有未发送的内容，请检查后再试。".into()),
            Some("page-error") => return Err("ChatGPT 页面未能完成回答，请检查该环境。".into()),
            _ => {}
        }
        tokio::time::sleep(Duration::from_millis(if sent { 1200 } else { 700 })).await;
    }
}

async fn evaluate(w: &WebviewWindow, payload: V, cancelled: Arc<AtomicBool>) -> Result<V> {
    let mut reply = main_result(w, move |_| -> Result<_> {
        let (tx, rx) = tokio::sync::mpsc::channel(1);
        if cancelled.load(Ordering::SeqCst) {
            return Err("检测已停止。".into());
        }
        PAGE.with(|page| {
            let guard = page.borrow();
            let tab = guard.as_ref().ok_or("检测页面已关闭。")?;
            let url = tab.view.url().map_err(failed)?;
            if tab.blocked.get() {
                let _ = tx.try_send(json!({"state":"sign-in"}));
            } else if tab.loading.get() || !chat_url(&url) {
                let _ = tx.try_send(json!({"state":"wait"}));
            } else {
                let script = format!("({AGENT})({payload})");
                tab.view
                    .evaluate_script_with_callback(&script, move |raw| {
                        let value = if raw.len() <= MAX_REPLY * 6 {
                            serde_json::from_str(&raw).unwrap_or(V::Null)
                        } else {
                            json!({"state":"page-error"})
                        };
                        let _ = tx.try_send(value);
                    })
                    .map_err(failed)?;
            }
            Ok::<(), Fail>(())
        })?;
        Ok(rx)
    })
    .await??;
    Ok(tokio::time::timeout(Duration::from_secs(4), reply.recv())
        .await
        .ok()
        .flatten()
        .unwrap_or(V::Null))
}
