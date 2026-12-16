//! Mint per-thread handles for media links present in desktop replies.
//! The browser never supplies a filesystem path.
use super::*;
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::LazyLock,
};
const CHUNK: u64 = 1536 * 1024;
const MAX: u64 = 128 * 1024 * 1024;
static LINKS: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"!?\[[^\]\r\n]{0,512}\]\(([^)\r\n]{1,2048})\)").unwrap());
#[derive(Clone)]
pub(super) struct Attachment {
    thread: String,
    root: PathBuf,
    path: PathBuf,
    size: u64,
    modified: std::time::SystemTime,
}
fn mime(path: &Path) -> Option<&'static str> {
    Some(
        match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "gif" => "image/gif",
            "avif" => "image/avif",
            "mp4" | "m4v" => "video/mp4",
            "webm" => "video/webm",
            "mov" => "video/quicktime",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "m4a" => "audio/mp4",
            "ogg" => "audio/ogg",
            "pdf" => "application/pdf",
            "txt" | "md" | "csv" | "docx" | "xlsx" | "pptx" | "zip" => "application/octet-stream",
            _ => return None,
        },
    )
}
fn within(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .is_ok_and(|rel| rel.iter().all(|s| !s.to_string_lossy().starts_with('.')))
}
fn resolve(root: &Path, href: &str) -> Option<PathBuf> {
    let s = href
        .trim()
        .trim_matches(['<', '>'])
        .replace("%20", " ")
        .replace('\\', "/");
    let s = s.strip_prefix("file:///").unwrap_or(&s);
    let s = if s.as_bytes().get(2) == Some(&b':') && s.starts_with('/') {
        &s[1..]
    } else {
        s
    };
    if s.starts_with('/')
        || s.contains("://")
        || s.split('/').any(|v| v == "..")
        || s.get(2..).is_some_and(|rest| rest.contains(':'))
    {
        return None;
    }
    let candidate = if Path::new(s).is_absolute() {
        let prefix = norm(&root.to_string_lossy()) + "\\";
        let lowered = norm(s);
        if !lowered.starts_with(&prefix) {
            return None;
        }
        root.join(lowered.strip_prefix(&prefix)?)
    } else {
        root.join(s.replace('/', "\\"))
    };
    if !within(root, &candidate) || !candidate.is_absolute() {
        return None;
    }
    mime(&candidate)?;
    let real = candidate.canonicalize().ok()?;
    if !within(root, &real) || !real.is_file() {
        return None;
    }
    Some(real)
}
impl Mobile {
    pub(super) fn attachments(&mut self, thread: &str, cwd: &str, items: &mut V) {
        let Some(messages) = items.as_array_mut() else {
            return;
        };
        if !messages
            .iter()
            .any(|i| i["me"] == false && text(&i["text"]).contains("]("))
        {
            return;
        }
        let cwd = cwd.strip_prefix(r"\\?\").unwrap_or(cwd);
        if cwd.starts_with(['\\', '/']) || !Path::new(cwd).is_absolute() {
            return;
        }
        let Ok(root) = Path::new(cwd).canonicalize() else {
            return;
        };
        if root.parent().is_none() {
            return;
        }
        for item in messages.iter_mut().filter(|m| m["me"] == false) {
            let mut links = Vec::new();
            for cap in LINKS.captures_iter(text(&item["text"])).take(24) {
                let Some(path) = resolve(&root, &cap[1]) else {
                    continue;
                };
                let Some(kind) = mime(&path) else { continue };
                let Ok(meta) = path.metadata() else { continue };
                let Ok(modified) = meta.modified() else {
                    continue;
                };
                let size = meta.len();
                if size == 0 || size > MAX {
                    continue;
                }
                let handle = hash(&format!(
                    "{}:{thread}:{}:{modified:?}:{size}",
                    self.secret(),
                    path.display()
                ));
                if self.files.len() >= 2048 && !self.files.contains_key(&handle) {
                    self.files.clear()
                }
                links.push(json!({"id":handle,"name":path.file_name().unwrap().to_string_lossy(),"type":kind,"size":size,"link":&cap[0]}));
                self.files.insert(
                    handle,
                    Attachment {
                        thread: thread.into(),
                        root: root.clone(),
                        path,
                        size,
                        modified,
                    },
                );
            }
            if !links.is_empty() {
                item["files"] = V::Array(links)
            }
        }
    }
    pub(super) fn chunk(&self, thread: &str, r: &V) -> Result<V> {
        let f = self
            .files
            .get(text(&r["handle"]))
            .filter(|f| f.thread == thread)
            .ok_or(BAD)?;
        let offset = r["offset"]
            .as_u64()
            .filter(|n| *n < f.size && n % CHUNK == 0)
            .ok_or(BAD)?;
        if f.path.canonicalize()? != f.path || !within(&f.root, &f.path) {
            return Err(BAD.into());
        }
        let mut file = fs::File::open(&f.path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.len() != f.size || meta.modified()? != f.modified {
            return Err(BAD.into());
        }
        file.seek(SeekFrom::Start(offset))?;
        let mut bytes = vec![0; CHUNK.min(f.size - offset) as usize];
        file.read_exact(&mut bytes)?;
        Ok(json!({"data":B.encode(bytes)}))
    }
}
#[test]
fn only_linked_files_in_this_workspace() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("project");
    fs::create_dir(&root).unwrap();
    fs::write(root.join("clip.mp4"), vec![1; CHUNK as usize + 5]).unwrap();
    fs::write(tmp.path().join("outside.pdf"), "private").unwrap();
    fs::write(root.join("other.pdf"), "private").unwrap();
    let mut m = Mobile::default();
    let mut items = json!([{"me":false,"text":"[clip](clip.mp4) [other](../outside.pdf) [secret](auth.json)"},{"me":true,"text":"[x](other.pdf)"}]);
    m.attachments("a", root.to_str().unwrap(), &mut items);
    assert_eq!(m.files.len(), 1);
    assert!(resolve(
        &root.canonicalize().unwrap(),
        root.canonicalize()
            .unwrap()
            .join("clip.mp4")
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
    )
    .is_some());
    let mut req = json!({"handle":items[0]["files"][0]["id"],"offset":CHUNK});
    assert_eq!(m.chunk("a", &req).unwrap()["data"], B.encode([1; 5]));
    assert!(m.chunk("b", &req).is_err());
    req["handle"] = json!("other.pdf");
    assert!(m.chunk("a", &req).is_err());
}
