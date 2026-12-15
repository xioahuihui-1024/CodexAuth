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

#[derive(Default)]
pub struct Ledger {
    cache: Arc<Mutex<V>>,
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
    c.execute_batch("PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS switches(at INTEGER PRIMARY KEY, owner TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS usage(at INTEGER, cumulative INTEGER, input INTEGER, cached INTEGER, output INTEGER, reasoning INTEGER, PRIMARY KEY(at,cumulative,input,cached,output,reasoning)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, size INTEGER, modified INTEGER, offset INTEGER, previous INTEGER);")?;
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
        let cache = self.ledger.cache.clone();
        self.ledger.tx = Some(tx);
        self.record_ledger();
        let _ = std::thread::Builder::new()
            .name("token-ledger".into())
            .spawn(move || loop {
                let data = scan(&root, &home).unwrap_or_else(|_| json!({"error":true}));
                if let Ok(mut c) = cache.lock() {
                    *c = data
                }
                if matches!(
                    rx.recv_timeout(Duration::from_secs(30)),
                    Err(mpsc::RecvTimeoutError::Disconnected)
                ) {
                    break;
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
    pub fn ledger_data(&self, refresh: bool) -> V {
        if refresh {
            if let Some(tx) = &self.ledger.tx {
                let _ = tx.try_send(());
            }
        }
        let mut v = self
            .ledger
            .cache
            .lock()
            .map(|v| v.clone())
            .unwrap_or_default();
        if v.is_null() {
            return json!({"loading":true});
        }
        v["accounts"] = V::Array(
            self.rows()
                .iter()
                .map(|r| json!([account(r), r["id"]]))
                .collect(),
        );
        v["trackingError"] = json!(self.ledger.last.is_none());
        v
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
    let old: Option<(u64, i64, u64, u64)> = c
        .query_row(
            "SELECT size,modified,offset,previous FROM files WHERE id=?",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    if old.is_some_and(|x| x.0 == size && x.1 == stamp) {
        return Ok(());
    }
    let compressed = p.extension().is_some_and(|s| s == "zst");
    let (mut offset, mut previous) = old
        .filter(|x| !compressed && x.0 < size)
        .map_or((0, 0), |x| (x.2, x.3));
    f.seek(SeekFrom::Start(offset))?;
    let limited = f.take(size - offset);
    let input: Box<dyn Read> = if compressed {
        Box::new(zstd::stream::read::Decoder::new(limited)?)
    } else {
        Box::new(limited)
    };
    let mut reader = BufReader::new(input);
    let mut line = Vec::new();
    let mut batch = Vec::new();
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
            at,
            total,
            i,
            u["cached_input_tokens"].as_i64().unwrap_or(0).clamp(0, i),
            o,
            u["reasoning_output_tokens"]
                .as_i64()
                .unwrap_or(0)
                .clamp(0, o),
        ));
    }
    let tx = c.transaction()?;
    {
        let mut stmt = tx.prepare("INSERT OR IGNORE INTO usage VALUES(?,?,?,?,?,?)")?;
        for row in batch {
            stmt.execute(row)?;
        }
    }
    tx.execute(
        "INSERT OR REPLACE INTO files VALUES(?,?,?,?,?)",
        params![id, size, stamp, offset, previous],
    )?;
    tx.commit()?;
    Ok(())
}
fn scan(root: &Path, home: &Path) -> Result<V> {
    let mut c = open(root)?;
    let mut errors = 0;
    for name in ["sessions", "archived_sessions"] {
        visit(&mut c, &home.join(name), &mut errors)?;
    }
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
    Ok(json!({"rows":rows,"updated":ms(),"errors":errors}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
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
