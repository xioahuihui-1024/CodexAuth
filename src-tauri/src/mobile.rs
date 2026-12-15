//! One paired browser per Windows installation. No Codex credentials cross this boundary.
use crate::{
    auth::{hash, ms, text},
    data,
    engine::{Core, Event},
    Result,
};
use aes_gcm::{
    aead::{rand_core::RngCore, Aead, OsRng, Payload},
    Aes256Gcm, KeyInit,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B, Engine};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::Duration,
};

const BAD: &str = "手机请求无效或已过期";
const UNAVAILABLE: &str = "请确认 Codex 桌面端已打开且会话可用";
const FILE: &str = "mobile-device.dpapi";

fn random() -> String {
    let mut buf = [0; 32];
    OsRng.fill_bytes(&mut buf);
    B.encode(buf)
}
fn cipher(k: &str) -> Result<Aes256Gcm> {
    let raw = B.decode(k).map_err(|_| BAD)?;
    Aes256Gcm::new_from_slice(&raw).map_err(|_| BAD.into())
}
fn open(k: &str, packet: &str) -> Result<(V, String)> {
    let bytes = B.decode(packet).map_err(|_| BAD)?;
    if bytes.len() < 29 || bytes.len() > 3_000_000 {
        return Err(BAD.into());
    }
    let (iv, body) = bytes.split_at(12);
    let plain = cipher(k)?
        .decrypt(
            iv.into(),
            Payload {
                msg: body,
                aad: b"capy-in-v1",
            },
        )
        .map_err(|_| BAD)?;
    let req: V = serde_json::from_slice(&plain)?;
    if req["at"].as_i64().ok_or(BAD)?.abs_diff(ms()) > 60000 {
        return Err(BAD.into());
    }
    Ok((req, B.encode(iv)))
}
fn seal(k: &str, id: &str, v: &V) -> Result<String> {
    let mut iv = [0; 12];
    OsRng.fill_bytes(&mut iv);
    let bytes = serde_json::to_vec(v)?;
    let body = cipher(k)?
        .encrypt(
            (&iv).into(),
            Payload {
                msg: &bytes,
                aad: format!("capy-out-v1:{id}").as_bytes(),
            },
        )
        .map_err(|_| BAD)?;
    let mut out = iv.to_vec();
    out.extend(body);
    Ok(B.encode(out))
}

#[derive(Default)]
pub struct Mobile {
    url: String,
    device: V,
    pair: String,
    until: i64,
    pending: String,
    seen: HashMap<String, i64>,
    online: Arc<AtomicBool>,
    running: Option<Arc<AtomicBool>>,
    last: i64,
    pub pages: HashMap<String, (String, V)>,
    files: HashMap<String, files::Attachment>,
}
impl Drop for Mobile {
    fn drop(&mut self) {
        self.stop()
    }
}
impl Mobile {
    fn stop(&mut self) {
        if let Some(r) = self.running.take() {
            r.store(false, Ordering::Release)
        }
        self.online = Arc::default();
    }
    fn secret(&self) -> &str {
        if !self.pair.is_empty() && self.until > ms() {
            &self.pair
        } else {
            text(&self.device["key"])
        }
    }
}
impl Core {
    pub fn mobile_start(&mut self) -> Result<()> {
        self.mobile.stop();
        if self.store.profile.isolated || self.store.profile.verify {
            return Err(BAD.into());
        }
        let config = self.store.root.join("mobile-relay.dpapi");
        let cfg: V = serde_json::from_str(&self.store.unseal(fs::read_to_string(config)?.trim())?)?;
        let url = reqwest::Url::parse(text(&cfg["url"])).map_err(|_| BAD)?;
        if url.scheme() != "https"
            || url.cannot_be_a_base()
            || url.path() != "/"
            || url.query().is_some()
            || url.fragment().is_some()
            || url.password().is_some()
            || !url.username().is_empty()
        {
            return Err(BAD.into());
        }
        let auth = text(&cfg["auth"]).to_owned();
        cipher(&auth)?;
        self.mobile.url = url.to_string();
        let path = self.store.root.join(FILE);
        if path.try_exists()? {
            self.mobile.device =
                serde_json::from_str(&self.store.unseal(fs::read_to_string(path)?.trim())?)?;
        }
        if self.mobile.secret().is_empty() {
            return Ok(());
        }
        let route = hash(self.mobile.secret());
        let stop_at = if self.mobile.pair.is_empty() {
            i64::MAX
        } else {
            self.mobile.until
        };
        let tx = self.tx.clone();
        let running = Arc::new(AtomicBool::new(true));
        self.mobile.running = Some(running.clone());
        let online = self.mobile.online.clone();
        thread::Builder::new()
            .name("mobile-relay".into())
            .spawn(move || {
                let Ok(client) = reqwest::blocking::Client::builder()
                    .timeout(Duration::from_secs(27))
                    .connect_timeout(Duration::from_secs(6))
                    .redirect(reqwest::redirect::Policy::none())
                    .build()
                else {
                    return;
                };
                let post = |path: &str, v: V| {
                    client
                        .post(format!("{url}{path}"))
                        .bearer_auth(&auth)
                        .json(&v)
                        .send()
                        .and_then(|r| r.error_for_status())
                };
                while running.load(Ordering::Acquire) && ms() < stop_at {
                    let Ok(res) = post("host/poll", json!({"route":route})) else {
                        online.store(false, Ordering::Release);
                        thread::sleep(Duration::from_secs(3));
                        continue;
                    };
                    online.store(true, Ordering::Release);
                    if res.status() == 204 {
                        continue;
                    }
                    let Some(v) = data::limited(res, 4_100_000)
                        .ok()
                        .and_then(|b| serde_json::from_slice::<V>(&b).ok())
                    else {
                        continue;
                    };
                    if !running.load(Ordering::Acquire) {
                        break;
                    }
                    let (reply, rx) = mpsc::channel();
                    if tx
                        .send(Event::Mobile(text(&v["box"]).to_owned(), reply))
                        .is_err()
                    {
                        break;
                    }
                    if let Ok(answer) = rx.recv_timeout(Duration::from_secs(35)) {
                        let _ = post("host/answer", json!({"id":v["id"],"box":answer}));
                    }
                }
                online.store(false, Ordering::Release);
            })?;
        Ok(())
    }
    fn mobile_save(&mut self, v: V) -> Result<()> {
        let enc = self.store.seal(&v.to_string())?;
        let mut file = tempfile::NamedTempFile::new_in(&self.store.root)?;
        file.write_all(enc.as_bytes())?;
        file.as_file().sync_all()?;
        file.persist(self.store.root.join(FILE)).map_err(|_| BAD)?;
        self.mobile.device = v;
        Ok(())
    }
    pub fn mobile_control(&mut self, op: &str) -> Result<V> {
        if self.store.profile.isolated {
            return Err(BAD.into());
        }
        if self.mobile.until <= ms() {
            self.mobile.pending.clear();
            self.mobile.pair.clear()
        }
        match op {
            "pair" if self.mobile.device["key"].is_null() => {
                self.mobile.pair = random();
                self.mobile.pending.clear();
                self.mobile.until = ms() + 180000;
                if self.mobile_start().is_err() {
                    self.mobile.pair.clear();
                    return Err("尚未配置手机中继，请检查本机配置。".into());
                }
            }
            "approve" if !self.mobile.pending.is_empty() && self.mobile.until > ms() => {
                let k = self.mobile.pending.clone();
                self.mobile_save(json!({"key":k,"since":ms()}))?;
                self.mobile.pending.clear();
                self.mobile.pair.clear();
                self.mobile_start()?;
            }
            "revoke" => {
                let path = self.store.root.join(FILE);
                if path.try_exists()? {
                    fs::remove_file(path)?
                }
                self.mobile = Mobile::default();
                let _ = self.mobile_start();
            }
            "status" => {}
            _ => return Err(BAD.into()),
        }
        let m = &self.mobile;
        let mut qr = V::Null;
        if !m.pair.is_empty() && m.pending.is_empty() && op == "pair" {
            let code = qrcode::QrCode::new(format!("{}#{}", m.url, m.pair)).map_err(|_| BAD)?;
            qr = json!({"size":code.width(),"bits":code.to_colors().into_iter().map(|x|if x==qrcode::Color::Dark{'1'}else{'0'}).collect::<String>()});
        }
        Ok(
            json!({"configured":!m.url.is_empty(),"online":m.online.load(Ordering::Acquire),"paired":m.device["since"],"last":m.last,
    "expires":if !m.pair.is_empty(){m.until}else{0},"verify":if m.pending.is_empty(){String::new()}else{hash(&m.pending)[..6].to_uppercase()},"qr":qr}),
        )
    }
    pub fn mobile_packet(&mut self, packet: &str) -> Result<String> {
        let k = self.mobile.secret().to_owned();
        let (req, id) = open(&k, packet)?;
        self.mobile.seen.retain(|_, v| *v > ms());
        if self.mobile.seen.insert(id.clone(), ms() + 125000).is_some() {
            return Err(BAD.into());
        }
        let result = if !self.mobile.pair.is_empty() {
            let key = text(&req["device"]);
            if req["op"] != "pair"
                || key.len() != 43
                || cipher(key).is_err()
                || (!self.mobile.pending.is_empty() && self.mobile.pending != key)
            {
                return Err(BAD.into());
            }
            self.mobile.pending = key.into();
            json!({"waiting":true})
        } else {
            self.mobile.last = ms();
            match self.mobile_request(&req, &id) {
                Ok(v) => v,
                Err(e) => json!({"error":if e.code=="MOBILE"{e.message}else{UNAVAILABLE.into()}}),
            }
        };
        seal(&k, &id, &result)
    }
    fn mobile_request(&mut self, r: &V, nonce: &str) -> Result<V> {
        let id = text(&r["thread"]);
        let op = text(&r["op"]);
        if op == "list" {
            return catalog(
                &self.store.home,
                r["offset"].as_u64().unwrap_or(0).min(1000000),
            );
        }
        if op == "ping" {
            return Ok(json!({"ok":true}));
        }
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(BAD.into());
        }
        let db = data::readonly(&data::database(&self.store.home, "state")?)?;
        let archived: bool = db.query_row(
            "SELECT archived FROM threads WHERE id=? AND source NOT LIKE '{%'",
            [id],
            |row| row.get(0),
        )?;
        if op == "images" {
            return images::read(&self.store.home, &db, id, r);
        }
        if op == "file" {
            return self.mobile.chunk(id, r);
        }
        if op == "photo" {
            return uploads::read(id, text(&r["photo"]));
        }
        let cwd: String =
            db.query_row("SELECT cwd FROM threads WHERE id=?", [id], |row| row.get(0))?;
        drop(db);
        let account = text(&self.store.index["activeAccountId"]).to_owned();
        let epoch = hash(&format!("{}:{account}", self.mobile.secret()));
        if op == "read" {
            let mut v = self.mobile_read(id, text(&r["page"]))?;
            self.mobile.attachments(id, &cwd, &mut v["items"]);
            if text(&r["page"]).is_empty() {
                v["models"] = models::options(&self.store.home);
            }
            v["epoch"] = json!(epoch);
            v["archived"] = json!(archived);
            return Ok(v);
        }
        if op != "send" || archived || r["epoch"] != epoch || account.is_empty() {
            return Err(crate::Fail::new(
                "MOBILE",
                "会话已归档或账号有变动，请刷新后再发送。",
            ));
        }
        let prompt = text(&r["text"]).trim();
        if prompt.is_empty() || prompt.len() > 24000 || prompt.contains('\0') {
            return Err(BAD.into());
        }
        // Reserve before dispatch. An ambiguous desktop timeout must never cause an automatic retry.
        let mut device = self.mobile.device.clone();
        let mut sent = device["sent"].as_object().cloned().unwrap_or_default();
        sent.retain(|_, v| v.as_i64().unwrap_or(0) > ms());
        if sent.insert(nonce.into(), json!(ms() + 125000)).is_some() {
            return Err(BAD.into());
        }
        device["sent"] = V::Object(sent);
        self.mobile_save(device)?;
        let mut request = r.clone();
        if let Some(photo) = r["photo"].as_str() {
            let path = uploads::save(id, photo)?;
            request["text"] = json!(format!(
                "{prompt}\n\n[手机图片] 请先用图片查看工具读取附件：{}",
                path.display()
            ));
        }
        self.mobile_send(id, &request, &account)
    }
}
fn norm(s: &str) -> String {
    s.trim_start_matches(r"\\?\")
        .trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_lowercase()
}
fn catalog(home: &std::path::Path, offset: u64) -> Result<V> {
    let db = data::readonly(&data::database(home, "state")?)?;
    let mut projects = Vec::new();
    let mut roots = Vec::new();
    let mut q=db.prepare("SELECT p.id,p.name,r.path FROM projects p LEFT JOIN project_roots r ON r.project_id=p.id ORDER BY p.position,r.position")?;
    let mut rows = q.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let name: String = row.get(1)?;
        if !projects.iter().any(|p: &V| p["id"] == id) {
            projects.push(json!({"id":id,"name":name}))
        }
        if let Ok(path) = row.get::<_, String>(2) {
            roots.push((norm(&path), id))
        }
    }
    let g = fs::read(home.join(".codex-global-state.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<V>(&b).ok())
        .unwrap_or_default();
    let mut ids = HashMap::new();
    if let Some(local) = g["local-projects"].as_object() {
        for (id, p) in local {
            if !p["connectionId"].is_null()
                || !p["remoteConnectionId"].is_null()
                || (!p["hostId"].is_null() && p["hostId"] != "local")
            {
                continue;
            }
            let path = norm(text(&p["rootPaths"][0]));
            let actual = roots
                .iter()
                .find(|(root, _)| *root == path)
                .map(|x| x.1.clone())
                .unwrap_or_else(|| id.to_owned());
            ids.insert(id.clone(), actual.clone());
            if !projects.iter().any(|p| p["id"] == actual) {
                projects.push(json!({"id":actual,"name":p["name"]}))
            }
            if !path.is_empty() {
                roots.push((path, actual))
            }
        }
    }
    roots.sort_by_key(|x| std::cmp::Reverse(x.0.len()));
    let mut q=db.prepare("SELECT id,substr(coalesce(nullif(name,''),title,''),1,140),cwd,updated_at,archived,project_id FROM threads WHERE source NOT LIKE '{%' ORDER BY updated_at DESC,id LIMIT 101 OFFSET ?")?;
    let mut rows = q.query([offset])?;
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        let path = norm(&row.get::<_, String>(2)?);
        let p = text(&g["thread-project-assignments"][&id]["projectId"]);
        let project = row
            .get::<_, Option<String>>(5)?
            .or_else(|| ids.get(p).cloned())
            .or_else(|| {
                roots
                    .iter()
                    .find(|(r, _)| path == *r || path.starts_with(&format!("{r}\\")))
                    .map(|x| x.1.clone())
            });
        items.push(json!({"id":id,"title":row.get::<_,String>(1)?,"project":project,"updated":row.get::<_,i64>(3)?,"archived":row.get::<_,bool>(4)?}));
    }
    let more = items.len() > 100;
    items.truncate(100);
    Ok(json!({"projects":projects,"items":items,"more":more}))
}

mod files;
mod images;
pub(crate) mod models;
#[cfg(test)]
mod tests;
pub(crate) mod uploads;
