use super::*;
use std::path::{Path, PathBuf};
const MARK: &str = "\n\n[手机图片] 请先用图片查看工具读取附件：";
fn folder(thread: &str) -> Result<PathBuf> {
    let tid = uuid::Uuid::parse_str(thread).map_err(|_| BAD)?;
    Ok(PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or(BAD)?)
        .join("CapySwitchMobile")
        .join("Photos")
        .join(tid.to_string()))
}
fn jpeg(bytes: &[u8]) -> bool {
    bytes.len() <= 2_100_000 && bytes.starts_with(&[255, 216, 255]) && bytes.ends_with(&[255, 217])
}
pub fn save(thread: &str, photo: &str) -> Result<PathBuf> {
    let raw = B.decode(photo).map_err(|_| BAD)?;
    if !jpeg(&raw) {
        return Err(BAD.into());
    }
    let dir = folder(thread)?;
    fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{}.jpg", uuid::Uuid::new_v4()));
    data::write(&path, &raw, true)?;
    Ok(path)
}
pub const MAX_PHOTOS: usize = 6;
pub fn attach(thread: &str, prompt: &str, r: &V) -> Result<String> {
    let photos: Vec<&str> = if let Some(values) = r.get("photos") {
        let list = values.as_array().ok_or(BAD)?;
        if r["photo"].is_string() || list.is_empty() || list.len() > MAX_PHOTOS {
            return Err(BAD.into());
        }
        list.iter()
            .map(|v| v.as_str().ok_or(BAD))
            .collect::<std::result::Result<_, _>>()?
    } else {
        r["photo"].as_str().into_iter().collect()
    };
    if photos.iter().map(|s| s.len()).sum::<usize>() > 2_800_016 {
        return Err(BAD.into());
    }
    let mut msg = prompt.to_owned();
    let mut paths = Vec::new();
    for photo in photos {
        match save(thread, photo) {
            Ok(path) => {
                msg.push_str(MARK);
                msg.push_str(&path.to_string_lossy());
                paths.push(path);
            }
            Err(e) => {
                for p in paths {
                    let _ = fs::remove_file(p);
                }
                return Err(e);
            }
        }
    }
    Ok(msg)
}
pub fn split_all<'a>(thread: &str, mut body: &'a str) -> (&'a str, Vec<String>) {
    let mut ids = Vec::new();
    for _ in 0..MAX_PHOTOS {
        let (left, photo) = split(thread, body);
        let Some(id) = photo else { break };
        ids.push(id);
        body = left;
    }
    ids.reverse();
    (body, ids)
}
pub fn split<'a>(thread: &str, body: &'a str) -> (&'a str, Option<String>) {
    if let Some((msg, path)) = body.rsplit_once(MARK) {
        let path = Path::new(path);
        if path.parent() == folder(thread).ok().as_deref()
            && path.extension().is_some_and(|e| e == "jpg")
        {
            let id = path
                .file_stem()
                .and_then(|s| s.to_str())
                .and_then(|s| uuid::Uuid::parse_str(s).ok());
            return (msg, id.map(|i| i.to_string()));
        }
    }
    (body, None)
}
pub fn read(thread: &str, photo: &str) -> Result<V> {
    let id = uuid::Uuid::parse_str(photo).map_err(|_| BAD)?;
    let path = folder(thread)?.join(format!("{id}.jpg"));
    let raw = data::limited(fs::File::open(path)?, 2_100_000)?;
    if !jpeg(&raw) {
        return Err(BAD.into());
    }
    Ok(
        json!({"url":format!("data:image/jpeg;base64,{}",base64::engine::general_purpose::STANDARD.encode(raw))}),
    )
}
#[test]
fn scoped_upload() {
    let tid = uuid::Uuid::new_v4().to_string();
    assert!(save(&tid, "invalid").is_err());
    assert!(read(&tid, "../../other").is_err());
    assert!(folder("../").is_err());
    assert!(!jpeg(b"<html>"));
}

#[test]
fn multi_photos_round_trip() {
    let t = uuid::Uuid::new_v4().to_string();
    let photo = B.encode([255, 216, 255, 1, 255, 217]);
    assert!(attach(&t, "hi", &json!({"photos":vec![photo.clone();7]})).is_err());
    assert!(attach(&t, "hi", &json!({"photos":[photo],"photo":photo})).is_err());
    let text = attach(&t, "hi", &json!({"photos":[photo,photo]})).unwrap();
    let (prompt, ids) = split_all(&t, &text);
    assert_eq!(prompt, "hi");
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
    for id in ids {
        assert!(read(&t, &id).is_ok());
        fs::remove_file(folder(&t).unwrap().join(format!("{id}.jpg"))).unwrap();
    }
    fs::remove_dir(folder(&t).unwrap()).unwrap();
}
