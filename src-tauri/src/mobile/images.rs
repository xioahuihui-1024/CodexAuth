//! Only serve embedded transcript images. Never open paths or URLs from messages.
use super::*;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

const NO_IMAGE: &str = "原图未保存在会话中，或图片超过大小限制。";
fn missing() -> crate::Fail {
    crate::Fail::new("MOBILE", NO_IMAGE)
}
fn valid(s: &str) -> bool {
    let Some((h, data)) = s.split_once(',') else {
        return false;
    };
    matches!(
        h,
        "data:image/png;base64"
            | "data:image/jpeg;base64"
            | "data:image/webp;base64"
            | "data:image/gif;base64"
    ) && !data.is_empty()
        && data.len() <= 5_800_000
        && data
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
}

pub(super) fn read(home: &Path, db: &rusqlite::Connection, id: &str, r: &V) -> Result<V> {
    let raw: String = db.query_row("SELECT rollout_path FROM threads WHERE id=?", [id], |row| {
        row.get(0)
    })?;
    let path = PathBuf::from(&raw);
    if !["sessions", "archived_sessions"].iter().any(|d| {
        path.starts_with(home.join(d))
            || norm(&raw).starts_with(&(norm(&home.join(d).to_string_lossy()) + "\\"))
    }) {
        return Err(missing());
    }
    let path = path.canonicalize()?;
    if !["sessions", "archived_sessions"]
        .iter()
        .filter_map(|d| home.join(d).canonicalize().ok())
        .any(|d| path.starts_with(d))
    {
        return Err(missing());
    }
    let f = fs::File::open(&path)?;
    let reader: Box<dyn Read> = match path.extension().and_then(|e| e.to_str()) {
        Some("jsonl") => Box::new(f),
        Some("zst") => Box::new(zstd::Decoder::new(f)?),
        Some("gz") => Box::new(flate2::read::MultiGzDecoder::new(f)),
        _ => return Err(missing()),
    };
    extract(BufReader::new(reader.take(256 * 1024 * 1024)), id, r)
}
fn extract(mut reader: impl BufRead, id: &str, r: &V) -> Result<V> {
    let mut buf = Vec::new();
    let mut turn = String::new();
    let mut index = 0;
    let mut list = Vec::new();
    let mut verified = false;
    loop {
        buf.clear();
        if reader
            .by_ref()
            .take(10 * 1024 * 1024)
            .read_until(b'\n', &mut buf)?
            == 0
        {
            break;
        }
        if !buf.ends_with(b"\n") {
            reader.skip_until(b'\n')?;
            continue;
        }
        if verified
            && ![
                b"turn_context".as_slice(),
                b"input_image",
                b"image_generation_call",
            ]
            .iter()
            .any(|t| buf.windows(t.len()).any(|b| b == *t))
        {
            continue;
        }
        let Ok(v) = serde_json::from_slice::<V>(&buf) else {
            continue;
        };
        let p = &v["payload"];
        if !verified {
            if v["type"] != "session_meta" || p["id"] != id {
                return Err(missing());
            }
            verified = true;
            continue;
        }
        if v["type"] == "turn_context" {
            let next = text(&p["turn_id"]);
            if next != turn {
                turn = next.to_string();
                index = 0
            }
            continue;
        }
        if v["type"] != "response_item" {
            continue;
        }
        let mut add = |url: &str| -> Option<V> {
            let n = index;
            index += 1;
            if !valid(url) {
                return None;
            }
            if r["turn"] == turn && r["index"] == n {
                return Some(json!({"url":url}));
            }
            if list.len() < 1000 {
                list.push(json!({"turn":turn,"index":n,"time":v["timestamp"]}))
            }
            None
        };
        if p["type"] == "message" && p["role"] == "user" {
            for item in p["content"].as_array().into_iter().flatten() {
                if item["type"] == "input_image" {
                    if let Some(img) = add(text(&item["image_url"])) {
                        return Ok(img);
                    }
                }
            }
        } else if p["type"] == "image_generation_call" && p["result"].is_string() {
            let b = text(&p["result"]);
            if let Some(img) = add(&format!("data:image/png;base64,{b}")) {
                return Ok(img);
            }
        }
    }
    if r["index"].is_number() {
        return Err(missing());
    }
    Ok(json!({"images":list}))
}
#[test]
fn only_embedded_raster_images() {
    let mut s = String::new();
    for v in [
        json!({"type":"session_meta","payload":{"id":"thread"}}),
        json!({"type":"turn_context","payload":{"turn_id":"turn"}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_image","image_url":"data:image/png;base64,QUJD"},{"type":"input_image","image_url":"file:///private"},{"type":"input_image","image_url":"data:image/svg+xml;base64,QUJD"}]}}),
    ] {
        s += &(v.to_string() + "\n")
    }
    let read = |r: V| extract(s.as_bytes(), "thread", &r);
    assert_eq!(
        read(json!({})).unwrap()["images"].as_array().unwrap().len(),
        1
    );
    assert!(read(json!({"turn":"turn","index":0})).unwrap()["url"].is_string());
    assert!(read(json!({"turn":"turn","index":1})).is_err());
    assert!(extract(s.as_bytes(), "wrong", &V::Null).is_err());
}
