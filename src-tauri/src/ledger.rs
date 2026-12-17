// Local only. Keep numeric usage, opaque keys and time boundaries, never prompts or credentials.
use crate::{
    auth::{hash, key, ms, time},
    store::Store,
    Result,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value as V};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::Path,
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};

// Only a fixed-size status survives a scan. Daily rows are queried when a visible
// dashboard needs them and are never cached in the background worker.
#[derive(Default, Clone, Copy)]
struct ScanStatus {
    version: i64,
    checked: i64,
    errors: usize,
    failed: bool,
}

#[derive(Default)]
pub struct Ledger {
    status: Arc<Mutex<ScanStatus>>,
    tx: Option<mpsc::SyncSender<()>>,
    last: Option<String>,
}
fn account(row: &V) -> String {
    let k = key(&row["identity"]);
    if k.is_empty() {
        return String::new();
    }
    hash(&k)
}
fn open(root: &Path) -> Result<Connection> {
    let c = Connection::open(root.join("token-ledger.sqlite3"))?;
    c.busy_timeout(Duration::from_secs(2))?;
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA cache_size=-1024;
 CREATE TABLE IF NOT EXISTS switches(at INTEGER PRIMARY KEY, owner TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS usage(at INTEGER, cumulative INTEGER, input INTEGER, cached INTEGER, output INTEGER, reasoning INTEGER, PRIMARY KEY(at,cumulative,input,cached,output,reasoning)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS index_v2(id TEXT PRIMARY KEY, size INTEGER, modified INTEGER, offset INTEGER, previous INTEGER, thread TEXT, model TEXT);
 CREATE TABLE IF NOT EXISTS dimensions(at INTEGER,cumulative INTEGER,input INTEGER,cached INTEGER,output INTEGER,reasoning INTEGER, thread TEXT, model TEXT, PRIMARY KEY(at,cumulative,input,cached,output,reasoning)) WITHOUT ROWID;")?;
    Ok(c)
}
impl Store {
    pub fn start_ledger(&mut self) {
        if self.profile.isolated || self.profile.verify || self.ledger.tx.is_some() {
            return;
        }
        let (tx, rx) = mpsc::sync_channel(1);
        let home = self.home.clone();
        let root = self.root.clone();
        let status = self.ledger.status.clone();
        self.ledger.tx = Some(tx);
        self.record_ledger();
        let _ = std::thread::Builder::new()
            .name("token-ledger".into())
            .spawn(move || {
                let mut requested = true;
                loop {
                    let result = index_files(&root, &home);
                    if let Ok(mut status) = status.lock() {
                        match result {
                            Ok((errors, changed)) => {
                                let checked = ms();
                                if changed
                                    || requested
                                    || status.failed
                                    || status.errors != errors
                                    || status.version == 0
                                {
                                    status.version = checked.max(status.version + 1);
                                }
                                status.checked = checked;
                                status.failed = false;
                                status.errors = errors;
                            }
                            Err(_) => status.failed = true,
                        }
                    }
                    requested = match rx.recv_timeout(Duration::from_secs(30)) {
                        Ok(()) => true,
                        Err(mpsc::RecvTimeoutError::Timeout) => false,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    };
                }
            });
    }
    pub fn record_ledger(&mut self) {
        if self.ledger.tx.is_none() {
            return;
        }
        let active = self
            .rows()
            .iter()
            .find(|r| r["id"] == self.index["activeAccountId"]);
        let owner = active.map(account).unwrap_or_default();
        if self.ledger.last.as_ref() == Some(&owner) {
            return;
        }
        let result = (|| -> Result<()> {
            let mut c = open(&self.root)?;
            let tx = c.transaction()?;
            for row in self.rows() {
                let at = time(&row["lastSwitchedAt"]);
                if at > 0 {
                    tx.execute(
                        "INSERT OR IGNORE INTO switches VALUES(?,?)",
                        params![at, account(row)],
                    )?;
                }
            }
            let last: Option<String> = tx
                .query_row(
                    "SELECT owner FROM switches ORDER BY at DESC LIMIT 1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            if last.as_deref() != Some(&owner) {
                tx.execute(
                    "INSERT OR REPLACE INTO switches VALUES(?,?)",
                    params![ms(), owner],
                )?;
            }
            tx.commit()?;
            Ok(())
        })();
        if result.is_err() {
            self.ledger.last = None;
        } else {
            self.ledger.last = Some(owner);
        }
        if let Some(tx) = &self.ledger.tx {
            let _ = tx.try_send(());
        }
    }
    pub fn ledger_data(&self, refresh: bool, known: i64) -> Result<V> {
        if refresh {
            if let Some(tx) = &self.ledger.tx {
                let _ = tx.try_send(());
            }
        }
        let status = *self
            .ledger
            .status
            .lock()
            .map_err(|_| "用量统计暂时不可用")?;
        if status.failed {
            return Err("无法读取本地用量".into());
        }
        if status.version == 0 {
            return Ok(json!({"loading":true}));
        }
        if !refresh && known == status.version {
            return Ok(json!({"unchanged":true,"updated":status.checked}));
        }
        let mut v = report(&self.root)?;
        // Resolve titles at display time, never save conversation text in the ledger.
        if let Ok(db) =
            crate::data::database(&self.home, "state").and_then(|path| crate::data::readonly(&path))
        {
            if let Ok(mut stmt) = db.prepare(
                "SELECT substr(coalesce(nullif(name,''),title,''),1,100) FROM threads WHERE id=?",
            ) {
                let mut names = serde_json::Map::new();
                for row in v["breakdown"].as_array().into_iter().flatten() {
                    let id = row[2].as_str().unwrap_or_default();
                    if !id.is_empty() && !names.contains_key(id) {
                        let title = stmt
                            .query_row([id], |r| r.get::<_, String>(0))
                            .unwrap_or_default();
                        names.insert(id.to_owned(), json!(title));
                    }
                }
                v["titles"] = V::Object(names);
            }
        }
        v["version"] = json!(status.version);
        v["updated"] = json!(status.checked);
        v["errors"] = json!(status.errors);
        v["accounts"] = V::Array(
            self.rows()
                .iter()
                .map(|r| json!([account(r), r["id"]]))
                .collect(),
        );
        v["trackingError"] = json!(self.ledger.last.is_none());
        Ok(v)
    }
}

fn visit(c: &mut Connection, path: &Path, errors: &mut usize) -> Result<()> {
    if !path.try_exists()? {
        return Ok(());
    }
    for item in fs::read_dir(path)? {
        let entry = item?;
        let ty = entry.file_type()?;
        if ty.is_symlink() {
            continue;
        }
        let p = entry.path();
        if ty.is_dir() {
            visit(c, &p, errors)?;
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if ty.is_file()
            && name.starts_with("rollout-")
            && (name.ends_with(".jsonl") || name.ends_with(".jsonl.zst"))
            && ingest(c, &p).is_err()
        {
            *errors += 1;
        }
    }
    Ok(())
}
fn ingest(c: &mut Connection, p: &Path) -> Result<()> {
    let mut f = fs::File::open(p)?;
    let meta = f.metadata()?;
    let size = meta.len();
    let stamp = meta
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as i64;
    let id = hash(&p.to_string_lossy());
    let old: Option<(u64, i64, u64, u64, String, String)> = c
        .query_row(
            "SELECT size,modified,offset,previous,thread,model FROM index_v2 WHERE id=?",
            [&id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            },
        )
        .optional()?;
    if old.as_ref().is_some_and(|x| x.0 == size && x.1 == stamp) {
        return Ok(());
    }
    let compressed = p.extension().is_some_and(|s| s == "zst");
    let (mut offset, mut previous, mut thread, mut model) = old
        .filter(|x| !compressed && x.0 < size)
        .map(|x| (x.2, x.3, x.4, x.5))
        .unwrap_or_default();
    f.seek(SeekFrom::Start(offset))?;
    let limited = f.take(size - offset);
    let input: Box<dyn Read> = if compressed {
        Box::new(zstd::stream::read::Decoder::new(limited)?)
    } else {
        Box::new(limited)
    };
    let mut reader = BufReader::new(input);
    let mut line = Vec::new();
    let mut batch = Vec::with_capacity(256);
    loop {
        line.clear();
        let n = reader
            .by_ref()
            .take(16 * 1024 * 1024)
            .read_until(b'\n', &mut line)?;
        if n == 0 {
            break;
        }
        if !line.ends_with(b"\n") {
            if n == 16 * 1024 * 1024 {
                offset += (n + reader.skip_until(b'\n')?) as u64;
                continue;
            }
            break;
        }
        offset += n as u64;
        let header = &line[..line.len().min(256)];
        if header
            .windows(14)
            .any(|s| s == b"\"session_meta\"" || s == b"\"turn_context\"")
        {
            if let Ok(v) = serde_json::from_slice::<V>(&line) {
                let field = |key: &str| {
                    v["payload"][key]
                        .as_str()
                        .unwrap_or_default()
                        .chars()
                        .take(96)
                        .collect::<String>()
                };
                if v["type"] == "session_meta" {
                    thread = field("id");
                    model.clear();
                    continue;
                }
                if v["type"] == "turn_context" {
                    model = field("model");
                    continue;
                }
            }
        }
        if !line.windows(13).any(|s| s == b"\"token_count\"") {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<V>(&line) else {
            continue;
        };
        if v["type"] != "event_msg" || v["payload"]["type"] != "token_count" {
            continue;
        }
        let info = &v["payload"]["info"];
        let total = info["total_token_usage"]["total_tokens"]
            .as_u64()
            .unwrap_or(0);
        if total == 0 || total == previous {
            continue;
        }
        previous = total;
        let u = &info["last_token_usage"];
        let at = time(&v["timestamp"]);
        let (Some(i), Some(o)) = (u["input_tokens"].as_i64(), u["output_tokens"].as_i64()) else {
            continue;
        };
        if at <= 0 || i < 0 || o < 0 || (i == 0 && o == 0) {
            continue;
        }
        batch.push((
            (
                at,
                total,
                i,
                u["cached_input_tokens"].as_i64().unwrap_or(0).clamp(0, i),
                o,
                u["reasoning_output_tokens"]
                    .as_i64()
                    .unwrap_or(0)
                    .clamp(0, o),
            ),
            thread.clone(),
            model.clone(),
        ));
        // Bounded batches also limit time holding SQLite's write lock. Replaying a
        // batch after an interrupted scan is safe because event keys are unique.
        if batch.len() == 256 {
            let tx = c.transaction()?;
            append_events(&tx, &mut batch)?;
            tx.commit()?;
        }
    }
    let tx = c.transaction()?;
    append_events(&tx, &mut batch)?;
    tx.execute(
        "INSERT OR REPLACE INTO index_v2 VALUES(?,?,?,?,?,?,?)",
        params![id, size, stamp, offset, previous, thread, model],
    )?;
    tx.commit()?;
    Ok(())
}
type EventRow = (i64, u64, i64, i64, i64, i64);
fn append_events(
    tx: &rusqlite::Transaction<'_>,
    batch: &mut Vec<(EventRow, String, String)>,
) -> Result<()> {
    if !batch.is_empty() {
        let mut stmt = tx.prepare_cached("INSERT OR IGNORE INTO usage VALUES(?,?,?,?,?,?)")?;
        let mut dims =
            tx.prepare_cached("INSERT OR IGNORE INTO dimensions VALUES(?,?,?,?,?,?,?,?)")?;
        for (row, thread, model) in batch.drain(..) {
            stmt.execute(row)?;
            dims.execute(params![
                row.0, row.1, row.2, row.3, row.4, row.5, thread, model
            ])?;
        }
    }
    Ok(())
}
fn index_files(root: &Path, home: &Path) -> Result<(usize, bool)> {
    let mut c = open(root)?;
    let mut errors = 0;
    for name in ["sessions", "archived_sessions"] {
        visit(&mut c, &home.join(name), &mut errors)?;
    }
    Ok((errors, c.total_changes() > 0))
}
fn report(root: &Path) -> Result<V> {
    let c = crate::data::readonly(&root.join("token-ledger.sqlite3"))?;
    c.execute_batch("PRAGMA cache_size=-1024; PRAGMA temp_store=FILE;")?;
    let mut stmt=c.prepare("SELECT date(at/1000,'unixepoch','localtime') AS day,
 coalesce((SELECT owner FROM switches WHERE switches.at<=u.at ORDER BY switches.at DESC LIMIT 1),'') AS who,
 sum(input),sum(cached),sum(output),sum(reasoning),count(*) FROM usage u GROUP BY day,who ORDER BY day")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(json!([
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, i64>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?
            ]))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut stmt=c.prepare("SELECT date(u.at/1000,'unixepoch','localtime') AS day,
 coalesce((SELECT owner FROM switches WHERE switches.at<=u.at ORDER BY switches.at DESC LIMIT 1),'') AS who,
 coalesce(thread,''),coalesce(model,''),sum(u.input),sum(u.output),count(*)
 FROM usage u LEFT JOIN dimensions USING(at,cumulative,input,cached,output,reasoning)
 GROUP BY day,who,thread,model ORDER BY day")?;
    let breakdown = stmt
        .query_map([], |r| {
            Ok(json!([
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, i64>(5)?,
                r.get::<_, i64>(6)?
            ]))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"rows":rows,"breakdown":breakdown}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn scan(root: &Path, home: &Path) -> Result<V> {
        index_files(root, home)?;
        report(root)
    }
    #[test]
    fn attribution_survives_incremental_reads() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let folder = dir.join("sessions");
        fs::create_dir(&folder).unwrap();
        let path = folder.join("rollout-abc.jsonl");
        let mut log="{\"type\":\"session_meta\",\"payload\":{\"id\":\"abc\"}}\n{\"type\":\"turn_context\",\"payload\":{\"model\":\"test\"}}\n".to_owned();
        log += &line(1760000000000, 100);
        fs::write(&path, &log).unwrap();
        scan(dir, dir).unwrap();
        log += &line(1760000000001, 200);
        fs::write(&path, &log).unwrap();
        let r = scan(dir, dir).unwrap();
        assert_eq!(r["breakdown"][0][2], "abc");
        assert_eq!(r["breakdown"][0][3], "test");
        assert_eq!(r["breakdown"][0][6], 2);
    }
    #[test]
    fn bounded_import_and_idle_scan_preserve_history() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let folder = dir.join("sessions");
        fs::create_dir(&folder).unwrap();
        let log = (1..=600)
            .map(|n| line(1760000000000 + n, n * 100))
            .collect::<String>();
        fs::write(folder.join("rollout-batch.jsonl"), log).unwrap();
        assert_eq!(index_files(dir, dir).unwrap(), (0, true));
        assert_eq!(index_files(dir, dir).unwrap(), (0, false));
        assert_eq!(report(dir).unwrap()["rows"][0][6], 600);
    }
    fn line(t: i64, n: i64) -> String {
        format!(
            "{}\n",
            json!({"timestamp":crate::auth::iso(t),"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":n},"last_token_usage":{"input_tokens":90,"cached_input_tokens":55,"output_tokens":10,"reasoning_output_tokens":4}}}})
        )
    }
    #[test]
    fn switch_return_and_reinstall_keep_totals() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let home = dir.join("home");
        let sessions = home.join("sessions");
        fs::create_dir_all(&sessions).unwrap();
        let f = sessions.join("rollout-test.jsonl");
        let t = 1760000000000;
        let mut store = Store::new(crate::engine::Profile {
            app_data: dir.into(),
            home: home.clone(),
            isolated: true,
            verify: false,
            vault: None,
        });
        store.root = dir.into();
        store.ledger.tx = Some(mpsc::sync_channel(1).0);
        store.index = json!({"accounts":[{"id":"a","identity":{"subject":"a"}},{"id":"b","identity":{"subject":"b"}}]});
        for (i, id) in ["a", "b", "a"].iter().enumerate() {
            store.index["activeAccountId"] = json!(id);
            store.index["accounts"][i % 2]["lastSwitchedAt"] =
                crate::auth::iso(t + i as i64 * 1000);
            store.record_ledger();
        }
        let log = line(t - 1, 100)
            + &line(t, 200)
            + &line(t + 1000, 300)
            + &line(t + 2000, 400)
            + &line(t + 2500, 400);
        fs::write(&f, &log).unwrap();
        let data = scan(dir, &home).unwrap();
        store.ledger.status.lock().unwrap().version = 7;
        assert_eq!(store.ledger_data(false, 7).unwrap()["unchanged"], true);
        assert!(store.ledger_data(false, 7).unwrap().get("rows").is_none());
        assert_eq!(store.ledger_data(false, 0).unwrap()["rows"], data["rows"]);
        let rows = data["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 3);
        for (owner, count) in [("", 1), (&hash("a"), 2), (&hash("b"), 1)] {
            let r = rows.iter().find(|r| r[1] == owner).unwrap();
            assert_eq!(r[2], 90 * count);
            assert_eq!(r[4], 10 * count);
        }
        let archive = home.join("archived_sessions");
        fs::create_dir_all(&archive).unwrap();
        fs::write(
            archive.join("rollout-copy.jsonl.zst"),
            zstd::encode_all(log.as_bytes(), 1).unwrap(),
        )
        .unwrap();
        assert_eq!(scan(dir, &home).unwrap()["rows"], data["rows"]);
        fs::remove_dir_all(&home).unwrap();
        assert_eq!(scan(dir, &home).unwrap()["rows"], data["rows"]);
    }
    #[test]
    fn accepts_complete_appends_after_partial_and_truncate() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let folder = dir.join("sessions");
        fs::create_dir(&folder).unwrap();
        let p = folder.join("rollout-example.jsonl");
        let a = line(1760000000000, 100);
        let b = line(1760000001000, 200);
        fs::write(&p, a + &b[..40]).unwrap();
        assert_eq!(scan(dir, dir).unwrap()["rows"][0][6], 1);
        fs::OpenOptions::new()
            .append(true)
            .open(&p)
            .unwrap()
            .write_all(&b.as_bytes()[40..])
            .unwrap();
        assert_eq!(scan(dir, dir).unwrap()["rows"][0][6], 2);
        fs::write(&p, b).unwrap();
        assert_eq!(scan(dir, dir).unwrap()["rows"][0][6], 2);
    }
}
