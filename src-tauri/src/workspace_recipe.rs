//! Pure helpers for the built-in ChatGPT account recipe.
//!
//! The browser state machine lives in `workspace.rs`. This module only keeps
//! the sensitive input parsing, RFC 6238 code generation and the small,
//! reversible change to Codex desktop preferences unit-testable without a UI.
use std::{collections::HashSet, fs, path::Path};
use zeroize::Zeroizing;

pub const MAX_ACCOUNTS: usize = 50;
pub const MAX_INPUT: usize = 32768;
pub const EFFORTS_KEY: &str = "enabled-reasoning-efforts";
/// The reasoning levels exposed by the installed ChatGPT/Codex desktop build.
/// `persistent` is also the value the "Persistent mode" switch toggles.
pub const REQUIRED_EFFORTS: [&str; 7] = [
    "low",
    "medium",
    "high",
    "xhigh",
    "persistent",
    "max",
    "ultra",
];

pub struct Account {
    pub email: String,
    pub password: Zeroizing<String>,
    pub totp_secret: Zeroizing<String>,
}

impl std::fmt::Debug for Account {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Account")
            .field("email", &self.email)
            .finish_non_exhaustive()
    }
}

pub fn valid_email(value: &str) -> bool {
    if value.is_empty() || value.len() > 254 || !value.is_ascii() {
        return false;
    }
    let Some((local, domain)) = value.rsplit_once('@') else {
        return false;
    };
    if local.is_empty()
        || local.len() > 64
        || domain.is_empty()
        || domain.len() > 253
        || !domain.contains('.')
        || local.starts_with('.')
        || local.ends_with('.')
        || local.contains("..")
    {
        return false;
    }
    if !local
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~.".contains(&b))
    {
        return false;
    }
    domain.split('.').all(|label| {
        !label.is_empty()
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

pub fn decode_base32(value: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0u32;
    for byte in value.bytes() {
        if byte == b'=' {
            break;
        }
        let digit = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'2'..=b'7' => byte - b'2' + 26,
            _ => return None,
        };
        buffer = (buffer << 5) | u32::from(digit);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1u32 << bits).wrapping_sub(1);
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

pub fn normalize_totp_secret(value: &str) -> Option<Zeroizing<String>> {
    let cleaned: String = value
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .collect::<String>()
        .trim_end_matches('=')
        .to_ascii_uppercase();
    if cleaned.len() < 16
        || cleaned.len() > 128
        || !cleaned
            .bytes()
            .all(|b| matches!(b, b'A'..=b'Z' | b'2'..=b'7'))
        || decode_base32(&cleaned).is_none()
    {
        return None;
    }
    Some(Zeroizing::new(cleaned))
}

/// Parse the shared `email----password----totp_secret` line format. Error text
/// includes only the line number and field name, never a credential value.
pub fn parse_accounts(input: &str) -> Result<Vec<Account>, String> {
    if input.len() > MAX_INPUT {
        return Err("账号内容过长，请分批执行。".into());
    }
    let mut accounts = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for (index, raw) in input.lines().enumerate() {
        if raw.trim().is_empty() {
            continue;
        }
        let line_no = index + 1;
        let parts = raw.split("----").collect::<Vec<_>>();
        if parts.len() != 3 {
            return Err(format!(
                "第 {line_no} 行格式错误：应为 email----password----totp_secret。"
            ));
        }
        let email = parts[0].trim().to_ascii_lowercase();
        let password = parts[1];
        if email.is_empty() || !valid_email(&email) {
            return Err(format!("第 {line_no} 行：邮箱格式无效。"));
        }
        if password.is_empty() || password.chars().count() > 256 {
            return Err(format!("第 {line_no} 行：密码为空或过长。"));
        }
        let Some(secret) = normalize_totp_secret(parts[2]) else {
            return Err(format!("第 {line_no} 行：TOTP 密钥格式无效。"));
        };
        if !seen.insert(email.clone()) {
            return Err(format!("第 {line_no} 行：邮箱重复。"));
        }
        if accounts.len() >= MAX_ACCOUNTS {
            return Err(format!("一次最多执行 {MAX_ACCOUNTS} 个账号。"));
        }
        accounts.push(Account {
            email,
            password: Zeroizing::new(password.to_owned()),
            totp_secret: secret,
        });
    }
    if accounts.is_empty() {
        return Err("没有可执行的账号。".into());
    }
    Ok(accounts)
}

/// RFC 6238, HMAC-SHA1, six digits, 30 seconds (the authenticator default).
pub fn totp_at(secret: &str, unix_seconds: u64) -> Result<String, String> {
    let normalized =
        normalize_totp_secret(secret).ok_or_else(|| "TOTP 密钥格式无效。".to_owned())?;
    let key = decode_base32(&normalized).ok_or_else(|| "TOTP 密钥格式无效。".to_owned())?;
    let counter = (unix_seconds / 30).to_be_bytes();
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, &key);
    let tag = ring::hmac::sign(&key, &counter);
    let digest = tag.as_ref();
    let offset = usize::from(digest[digest.len() - 1] & 0x0f);
    let binary = (u32::from(digest[offset] & 0x7f) << 24)
        | (u32::from(digest[offset + 1]) << 16)
        | (u32::from(digest[offset + 2]) << 8)
        | u32::from(digest[offset + 3]);
    Ok(format!("{:06}", binary % 1_000_000))
}

#[derive(Debug, PartialEq, Eq)]
pub struct DesktopPreferences {
    pub efforts: Vec<String>,
    pub changed: bool,
}

/// Ensure every known reasoning level (including Persistent) is enabled in
/// `[desktop] enabled-reasoning-efforts`. These are machine-global desktop
/// preferences, so they only need to be applied once rather than per account.
pub fn ensure_desktop_preferences(path: &Path) -> Result<DesktopPreferences, String> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => Some(raw),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => return Err("无法读取 Codex 配置。".into()),
    };
    let original = raw.as_deref().unwrap_or("").trim_start_matches('\u{feff}');
    let mut doc: toml_edit::DocumentMut = if original.trim().is_empty() {
        toml_edit::DocumentMut::new()
    } else {
        original
            .parse()
            .map_err(|_| "Codex 配置不是有效 TOML，未修改。".to_owned())?
    };
    if doc.get("desktop").is_none() {
        doc["desktop"] = toml_edit::table();
    }
    let desktop = doc
        .get_mut("desktop")
        .and_then(toml_edit::Item::as_table_mut)
        .ok_or_else(|| "Codex 配置中的 desktop 不是表，未修改。".to_owned())?;
    let existing = desktop.get(EFFORTS_KEY);
    let mut array = match existing {
        Some(item) => item
            .as_array()
            .cloned()
            .ok_or_else(|| "enabled-reasoning-efforts 不是数组，未修改。".to_owned())?,
        None => toml_edit::Array::new(),
    };
    let mut efforts: Vec<String> = Vec::new();
    for item in array.iter() {
        let effort = item
            .as_str()
            .ok_or_else(|| "enabled-reasoning-efforts 包含非字符串项，未修改。".to_owned())?;
        efforts.push(effort.to_owned());
    }
    let mut changed = existing.is_none();
    for required in REQUIRED_EFFORTS {
        if !efforts.iter().any(|value| value == required) {
            array.push(required);
            efforts.push(required.to_owned());
            changed = true;
        }
    }
    if !changed {
        return Ok(DesktopPreferences {
            efforts,
            changed: false,
        });
    }
    desktop.insert(EFFORTS_KEY, toml_edit::value(array));
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| "无法创建 Codex 配置目录。".to_owned())?;
    }
    crate::store::atomic(path, &doc.to_string())
        .map_err(|_| "无法保存 Codex 桌面配置。".to_owned())?;
    Ok(DesktopPreferences {
        efforts,
        changed: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const RFC_SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn parses_shared_account_lines_without_trimming_passwords() {
        let accounts = parse_accounts(
            "\nFirst@Example.com---- p@ss word ----JBSWY3DPEHPK3PXP\n\nlast@example.com----code----GEZDGNBVGY3TQOJQ\n",
        )
        .unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].email, "first@example.com");
        assert_eq!(accounts[0].password.as_str(), " p@ss word ");
        assert_eq!(accounts[0].totp_secret.as_str(), "JBSWY3DPEHPK3PXP");
        assert_eq!(accounts[1].email, "last@example.com");
        assert_eq!(accounts[1].password.as_str(), "code");
    }

    #[test]
    fn rejects_bad_or_duplicate_rows_without_echoing_secrets() {
        let secret = "SENTINEL-PASSWORD-987";
        for input in [
            "only@example.com",
            "bad-email----x----JBSWY3DPEHPK3PXP",
            "a@example.com--------JBSWY3DPEHPK3PXP",
            "a@example.com----x----not-base32",
            "a@example.com----x----JBSWY3DPEHPK3PXP\na@example.com----y----JBSWY3DPEHPK3PXP",
        ] {
            assert!(parse_accounts(input).is_err());
        }
        let wrong = format!("a@example.com----{secret}----not-base32");
        let message = parse_accounts(&wrong).unwrap_err();
        assert!(!message.contains(secret));
        let extra = format!("a@example.com----{secret}----JBSWY3DPEHPK3PXP----extra");
        assert!(!parse_accounts(&extra).unwrap_err().contains(secret));
        assert!(parse_accounts("not an account").is_err());
    }

    #[test]
    fn totp_matches_rfc_6238_sha1_vectors() {
        for (time, expected) in [
            (59u64, "287082"),
            (1_111_111_109, "081804"),
            (1_234_567_890, "005924"),
            (2_000_000_000, "279037"),
            (20_000_000_000, "353130"),
        ] {
            assert_eq!(totp_at(RFC_SECRET, time).unwrap(), expected);
        }
        // Most sites hand out grouping with spaces and mixed case.
        assert_eq!(
            totp_at("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59).unwrap(),
            "287082"
        );
        assert!(totp_at("not-base32", 59).is_err());
    }

    #[test]
    fn desktop_preferences_are_enabled_once_and_preserve_other_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        let first = ensure_desktop_preferences(&path).unwrap();
        assert!(first.changed);
        assert_eq!(first.efforts, REQUIRED_EFFORTS);
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.contains("enabled-reasoning-efforts"));
        assert!(saved.contains("\"persistent\""));
        let second = ensure_desktop_preferences(&path).unwrap();
        assert!(!second.changed);
        assert_eq!(fs::read_to_string(&path).unwrap(), saved);

        let mixed = "[desktop]\nenabled-reasoning-efforts = [\"low\"]\nother = 1\n\n[features]\nkeep = true\n";
        fs::write(&path, mixed).unwrap();
        let fixed = ensure_desktop_preferences(&path).unwrap();
        assert!(fixed.changed);
        assert!(fixed.efforts.contains(&"persistent".to_owned()));
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.contains("other = 1"));
        assert!(saved.contains("[features]"));
        assert!(saved.contains("keep = true"));
    }

    #[test]
    fn desktop_preferences_do_not_overwrite_invalid_or_unexpected_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        for text in [
            "[desktop\nbroken",
            "[desktop]\nenabled-reasoning-efforts = \"low\"\n",
            "desktop = 1\n",
        ] {
            fs::write(&path, text).unwrap();
            assert!(ensure_desktop_preferences(&path).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
        }
    }
}
