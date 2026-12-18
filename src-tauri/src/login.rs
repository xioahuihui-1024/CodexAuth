use crate::{auth::*, engine::Core, services, store::read, Result};
use serde_json::{json, Value as V};
use std::{fs, path::PathBuf};
pub fn executable() -> Result<PathBuf> {
    #[cfg(target_os = "macos")]
    for root in [
        PathBuf::from("/Applications"),
        std::env::home_dir()
            .ok_or("用户目录不可用")?
            .join("Applications"),
    ] {
        for app in ["Codex.app", "ChatGPT.app"] {
            for exe in [
                "codex-cli/CodexCLI.app/Contents/MacOS/codex",
                "codex-cli/bin/codex",
                "codex",
                "bin/codex",
            ] {
                let p = root.join(app).join("Contents/Resources").join(exe);
                if p.is_file() && services::executable(&p) {
                    return Ok(p);
                }
            }
        }
    }
    #[cfg(windows)]
    {
        let root = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("用户目录不可用")?)
            .join("OpenAI/Codex/bin");
        if let Some((_, path)) = fs::read_dir(root)?
            .flatten()
            .filter_map(|f| {
                let p = f.path().join("codex.exe");
                if !services::executable(&p) || !p.is_file() {
                    return None;
                }
                Some((p.metadata().ok()?.modified().ok()?, p))
            })
            .max()
        {
            return Ok(path);
        }
    }
    Err("未找到 Codex 登录程序，请先安装或更新 Codex 桌面版。".into())
}
pub fn official(raw: &str) -> Result<()> {
    let u = tauri::Url::parse(raw).map_err(|_| "登录地址无效。")?;
    if u.scheme() != "https"
        || !matches!(u.host_str(), Some("auth.openai.com" | "chatgpt.com"))
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
    {
        return Err("不兼容的官方登录地址。".into());
    }
    for (_, v) in u.query_pairs().filter(|(k, _)| k == "redirect_uri") {
        let local = tauri::Url::parse(&v).map_err(|_| "回调地址无效。")?;
        if local.scheme() != "http"
            || !matches!(local.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
            || local.path() != "/auth/callback"
            || !local.username().is_empty()
            || local.password().is_some()
        {
            return Err("不兼容的登录回调地址。".into());
        }
    }
    Ok(())
}
#[derive(Default)]
pub struct Login {
    pub status: V,
    pub id: u64,
    pub deadline: i64,
    dir: Option<tempfile::TempDir>,
    label: String,
    target: Option<String>,
    manual_browser: bool,
    pub(crate) workspace: Option<String>,
    pub(crate) expected_email: Option<String>,
    device: bool,
    user_code: String,
    url: String,
    login_id: String,
    early: Vec<V>,
    step: u8,
}
impl Login {
    pub fn link(&self) -> Result<V> {
        if !self.busy() || self.status["state"] != "waiting" || ms() >= self.deadline {
            return Err("登录链接已失效，请重新登录".into());
        }
        official(&self.url)?;
        Ok(V::String(self.url.clone()))
    }

    pub fn device_info(&self) -> Result<V> {
        if !self.device || self.user_code.is_empty() {
            return Err("设备码不可用".into());
        }
        Ok(json!({"url":self.link()?, "code":self.user_code}))
    }

    #[cfg(windows)]
    pub(crate) fn workspace_progress(&self) -> Result<V> {
        let mut progress = json!({"state":self.status["state"]});
        if self.status["state"] == "waiting" && self.workspace.is_some() && !self.device {
            let remaining = self.deadline.saturating_sub(ms());
            if remaining <= 0 {
                return Ok(json!({"state":"expired"}));
            }
            progress["url"] = self.link()?;
            progress["seconds"] = json!((remaining + 999) / 1000);
        } else if self.status["state"] == "error" && self.status["message"] == "登录超时，请重试。"
        {
            progress["state"] = json!("expired");
        }
        Ok(progress)
    }

    pub fn busy(&self) -> bool {
        self.dir.is_some()
    }
}
impl Core {
    fn login_write(&mut self, v: V) -> Result<()> {
        self.worker("rpcWrite", json!([self.login.id, format!("{v}\n")]))?;
        Ok(())
    }
    pub fn begin_login(
        &mut self,
        label: &str,
        target: Option<String>,
        manual_browser: bool,
        device: bool,
    ) -> Result<V> {
        if self.login.busy() || self.store.profile.isolated {
            return Err("已有正在进行的官方登录，或正在使用隔离环境。".into());
        }
        let exe = executable()?;
        let dir = crate::data::private_tempdir(&self.store.root.join("login-sessions"), "login-")?;
        crate::data::write(
            &dir.path().join("config.toml"),
            b"cli_auth_credentials_store = \"file\"\n[analytics]\nenabled = false\n",
            true,
        )?;
        let id = self.login.id + 1;
        self.worker("rpcStart", json!([id, exe, dir.path(), true]))?;
        self.login = Login {
            dir: Some(dir),
            target,
            manual_browser,
            device,
            id,
            deadline: ms() + 15000,
            label: label.trim().to_owned(),
            status: json!({"state":"starting","canCancel":true}),
            step: 1,
            ..Default::default()
        };
        if let Err(e)=self.login_write(json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"codexauth_account_login","version":"1"},"capabilities":{}}})){
        self.end_login("error",&e.message);return Err(e)
    }
        self.changed();
        Ok(self.login.status.clone())
    }
    pub fn end_login(&mut self, state: &str, message: &str) {
        if self.login.busy() {
            self.workers.reap(self.login.id)
        }
        self.login = Login {
            id: self.login.id,
            workspace: self.login.workspace.take(),
            status: json!({"state":state,"message":message}),
            ..Default::default()
        };
        self.changed()
    }
    pub fn reopen(&self) -> Result<V> {
        official(&self.login.url)?;
        self.dialog("open", json!([self.login.url]))?;
        Ok(self.login.status.clone())
    }
    pub fn login_line(&mut self, line: &str) -> Result<()> {
        let Ok(msg) = serde_json::from_str::<V>(line) else {
            return Ok(());
        };
        if msg["method"] == "account/login/completed" {
            if self.login.step < 3 {
                if self.login.early.len() < 8 {
                    self.login.early.push(msg["params"].clone())
                }
                return Ok(());
            }
            return self.completed(&msg["params"]);
        }
        if msg["id"] != self.login.step || self.login.step > 2 {
            return Ok(());
        }
        if !msg["error"].is_null() {
            return Err("官方登录请求失败。".into());
        }
        if self.login.step == 1 {
            self.login_write(json!({"method":"initialized"}))?;
            self.login.step = 2;
            self.login.deadline = ms() + 15000;
            let kind = if self.login.device {
                "chatgptDeviceCode"
            } else {
                "chatgpt"
            };
            return self.login_write(
                json!({"id":2,"method":"account/login/start","params":{"type":kind}}),
            );
        }
        let res = &msg["result"];
        let device = self.login.device;
        let kind = if device {
            "chatgptDeviceCode"
        } else {
            "chatgpt"
        };
        if res["type"] != kind || text(&res["loginId"]).is_empty() {
            return Err("Codex 登录接口不兼容，请更新 Codex。".into());
        }
        if device {
            let code = text(&res["userCode"]);
            if code.is_empty()
                || code.len() > 32
                || !code.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
            {
                return Err("设备码不可用".into());
            }
            self.login.user_code = code.to_owned();
        }
        self.login.url = text(&res[if device { "verificationUrl" } else { "authUrl" }]).to_owned();
        official(&self.login.url)?;
        self.login.login_id = text(&res["loginId"]).to_owned();
        self.login.step = 3;
        self.login.deadline = ms() + 300000;
        let label = self
            .login
            .target
            .as_ref()
            .and_then(|id| self.store.pos(id).ok())
            .map(|pos| self.store.rows()[pos]["displayName"].clone());
        self.login.status =
            json!({"state":"waiting","canCancel":true,"canOpen":true,"reauthLabel":label});
        if self.login.workspace.is_some() {
            self.login.status = json!({"state":"waiting","canCancel":true,"inWorkspace":true});
        } else if device {
            self.login.status =
                json!({"state":"waiting","canCancel":true,"deviceRequest":self.login.id});
        } else if !self.login.manual_browser {
            let _ = self.reopen();
        }
        self.changed();
        for p in std::mem::take(&mut self.login.early) {
            if p["loginId"] == self.login.login_id {
                return self.completed(&p);
            }
        }
        Ok(())
    }
    fn completed(&mut self, p: &V) -> Result<()> {
        if p["loginId"] != self.login.login_id {
            return Ok(());
        }
        if p["success"] != true {
            return Err("官方登录未完成，请重试。".into());
        }
        self.workers.reap(self.login.id);
        let file = self
            .login
            .dir
            .as_ref()
            .ok_or("登录已取消")?
            .path()
            .join("auth.json");
        if fs::symlink_metadata(&file)?.len() > 1024 * 1024
            || !fs::symlink_metadata(&file)?.is_file()
        {
            return Err("登录凭证格式异常。".into());
        }
        let incoming = Auth::parse(fs::read_to_string(file)?)?;
        if self.login.expected_email.as_ref().is_some_and(|expected| {
            !text(&incoming.identity["email"]).eq_ignore_ascii_case(expected)
        }) {
            return Err("系统浏览器登录的账号与当前任务不一致，未导入。".into());
        }
        let current = read(&self.store.home.join("auth.json"))?
            .map(Auth::parse)
            .transpose()?;
        let same = current.as_ref().is_some_and(|a| a.key() == incoming.key());
        let mismatch = self.login.target.as_ref().is_some_and(|id| {
            self.store
                .find(&incoming.key())
                .is_none_or(|i| self.store.rows()[i]["id"] != *id)
        });
        let auth = current.filter(|_| same).unwrap_or(incoming);
        self.store
            .save_batch(vec![(auth, self.login.label.clone(), !same, false)], false)?;
        self.login = Login {
            id: self.login.id,
            workspace: self.login.workspace.take(),
            status: json!({"state":"done","reauthMismatch":mismatch,"alreadyActive":same}),
            ..Default::default()
        };
        self.changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_details_are_only_available_for_active_device_login() {
        let mut l = Login {
            dir: Some(tempfile::tempdir().unwrap()),
            status: json!({"state":"waiting"}),
            deadline: ms() + 300000,
            url: "https://auth.openai.com/example".into(),
            user_code: "TEST-ONLY".into(),
            ..Default::default()
        };
        assert!(l.device_info().is_err());
        l.device = true;
        assert_eq!(l.device_info().unwrap()["code"], "TEST-ONLY");
        assert!(!l.status.to_string().contains("TEST-ONLY"));
        l.deadline = ms();
        assert!(l.device_info().is_err());
    }

    #[cfg(windows)]
    #[test]
    fn workspace_progress_contains_only_its_pending_browser_link() {
        let mut login = Login {
            dir: Some(tempfile::tempdir().unwrap()),
            status: json!({"state":"waiting"}),
            deadline: ms() + 300000,
            workspace: Some("test".into()),
            url: "https://auth.openai.com/oauth/authorize".into(),
            ..Default::default()
        };
        let progress = login.workspace_progress().unwrap();
        assert_eq!(progress["url"], login.url);
        assert!((1..=300).contains(&progress["seconds"].as_i64().unwrap()));
        login.deadline = ms();
        assert_eq!(
            login.workspace_progress().unwrap(),
            json!({"state":"expired"})
        );
        login.status = json!({"state":"error","message":"登录超时，请重试。"});
        assert_eq!(
            login.workspace_progress().unwrap(),
            json!({"state":"expired"})
        );
        login.status = json!({"state":"done"});
        assert_eq!(login.workspace_progress().unwrap(), json!({"state":"done"}));
    }

    #[test]
    fn login_link_requires_a_pending_unexpired_official_login() {
        let mut login = Login {
            dir: Some(tempfile::tempdir().unwrap()),
            status: json!({"state":"waiting"}),
            deadline: ms() + 300000,
            url: "https://auth.openai.com/example".into(),
            ..Default::default()
        };
        assert_eq!(login.link().unwrap(), login.url);
        login.status = json!({"state":"cancelled"});
        assert!(login.link().is_err());
        login.status = json!({"state":"waiting"});
        login.deadline = ms();
        assert!(login.link().is_err());
        login.deadline = ms() + 300000;
        login.url = "https://example.org/".into();
        assert!(login.link().is_err());
    }
}
