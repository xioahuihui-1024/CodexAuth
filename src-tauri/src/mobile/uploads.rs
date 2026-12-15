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
