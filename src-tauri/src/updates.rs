use crate::{
    auth::text,
    services::{http, RELEASES, UPSTREAM},
    state::VERSION,
    Result,
};
use semver::Version;
use serde_json::{json, Value as V};
fn release(r: &V) -> Option<V> {
    if r["draft"] != false || r["prerelease"] != false {
        return None;
    }
    let tag = text(&r["tag_name"]);
    let number = if cfg!(windows) {
        tag.strip_prefix("capyswitch-v")
            .or_else(|| tag.strip_prefix('v'))
            .unwrap_or(tag)
    } else {
        tag.strip_prefix("macos-v")?
    };
    let version = Version::parse(number).ok()?;
    if !version.pre.is_empty() || !version.build.is_empty() {
        return None;
    }
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    let file = if cfg!(windows) {
        format!("CapySwitch-Setup-{version}.exe")
    } else {
        format!("CapySwitch-{version}-{arch}.dmg")
    };
    let base = "https://github.com/xioahuihui-1024/CodexAuth/releases";
    let url = format!("{base}/download/{tag}/{file}");
    r["assets"].as_array()?.iter().find(|a| {
        a["name"] == file
            && a["browser_download_url"] == url
            && a["state"] == "uploaded"
            && a["size"].as_u64().is_some_and(|v| v > 0)
    })?;
    let signature = text(&r["body"])
        .split_once("<!-- capyswitch-rsa:")
        .and_then(|(_, rest)| rest.split_once(" -->"))
        .map(|x| x.0)
        .unwrap_or_default();
    let cmp = version.cmp(&Version::parse(VERSION).ok()?) as i8;
    Some(
        json!({"ok":true,"latestVersion":number,"comparison":cmp,"release":format!("{base}/tag/{tag}"),"url":url,"signature":signature}),
    )
}
fn fork_release() -> Result<V> {
    for page in 1..=25 {
        let url = format!("{RELEASES}?per_page=10&page={page}");
        let res = http(
            &json!([url,"GET",{"User-Agent":"CapySwitch","Accept":"application/vnd.github+json"}]),
        )?;
        if res["status"] != 200 {
            return Err("GitHub 更新检查失败，请稍后重试。".into());
        }
        let data: V = serde_json::from_str(text(&res["text"]))?;
        let rows = data.as_array().ok_or("无效的更新信息。")?;
        if let Some(v) = rows.iter().find_map(release) {
            return Ok(v);
        }
        if rows.len() < 10 {
            break;
        }
    }
    Err("暂无适用于本机的安装包。".into())
}

// Advance only after merging and testing the corresponding upstream release.
// This independent baseline lets the fork ship its own patch versions.
const MERGED: &str = "0.3.2";
fn upstream_version(rows: &V) -> Option<Version> {
    rows.as_array()?
        .iter()
        .filter_map(|r| {
            if r["draft"] != false || r["prerelease"] != false {
                return None;
            }
            let tag = text(&r["tag_name"]);
            let num = tag
                .strip_prefix("capyswitch-v")
                .or_else(|| tag.strip_prefix('v'))
                .unwrap_or(tag);
            let v = Version::parse(num).ok()?;
            (v.pre.is_empty() && v.build.is_empty()).then_some(v)
        })
        .max()
}
fn upstream() -> Option<Version> {
    let res = http(
        &json!([UPSTREAM,"GET",{"User-Agent":"CapySwitch","Accept":"application/vnd.github+json"}]),
    )
    .ok()?;
    if res["status"] != 200 {
        return None;
    }
    upstream_version(&serde_json::from_str(text(&res["text"])).ok()?)
}
pub fn check() -> Result<V> {
    let mut data = fork_release().unwrap_or_else(|_| json!({"ok":false}));
    if let Some(v) = upstream() {
        data["upstreamNew"] = json!(v > Version::parse(MERGED).expect("upstream baseline"));
        data["upstreamVersion"] = json!(v.to_string());
    }
    Ok(data)
}

#[cfg(windows)]
pub fn download(data: &V) -> Result<tempfile::TempPath> {
    use std::io::{Read, Write};
    let version = text(&data["latestVersion"]);
    if Version::parse(version).map_err(|_| "Invalid version")?
        <= Version::parse(VERSION).map_err(|_| "Invalid version")?
        || text(&data["signature"]).is_empty()
    {
        return Err("Invalid update metadata".into());
    }
    let client = reqwest::blocking::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .map_err(|_| "HTTPS")?;
    let response = client
        .get(text(&data["url"]))
        .header("User-Agent", "CapySwitch")
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Download")?;
    let mut bytes = Vec::new();
    response.take(64 * 1024 * 1024).read_to_end(&mut bytes)?;
    if bytes.len() >= 64 * 1024 * 1024 || !verified(&bytes, version, text(&data["signature"])) {
        return Err("Invalid installer signature".into());
    }
    let mut f = tempfile::Builder::new()
        .prefix("CapySwitch-")
        .suffix(".exe")
        .tempfile()?;
    f.write_all(&bytes)?;
    f.as_file().sync_all()?;
    Ok(f.into_temp_path())
}

#[cfg(any(windows, test))]
fn verified(bytes: &[u8], version: &str, sig: &str) -> bool {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use sha2::{Digest, Sha256};
    let Ok(key) = STANDARD.decode(include_str!("update-public.txt").trim()) else {
        return false;
    };
    let Ok(signature) = STANDARD.decode(sig) else {
        return false;
    };
    let message = format!("CapySwitch-Setup-{version}.exe {:x}", Sha256::digest(bytes));
    ring::signature::UnparsedPublicKey::new(&ring::signature::RSA_PKCS1_2048_8192_SHA256, key)
        .verify(message.as_bytes(), &signature)
        .is_ok()
}

#[cfg(test)]
#[test]
fn rejects_unverified_installer() {
    let signature="peupggHKGO53it7wBbHt6wbyrf0srgTPmsfJ2XTzqA2VhayFRRdnueMtWQ+xNNcBiATRCDVZwO8TvmFdenyddXp71HiNkVzwpHroTWDCwwKRzBlkUisM6FBfjY+5P7Gbp9bab8NNwoI/W7RsItfp6S9Uj7bwxv4nYPbOJPAyE5e8xeKMXZy5hyehnO6n0C+Q/qPW35+AB5zqVNrl4+5HGdCDhjVsrNt2Dy1xkRxNgWJnVY4kF97YysWKDMQSPOXniFCMR4pX5/f04eiS3EVRzMtcql2Qm55aQaAHksEwI20NywbkYCCzEahrWchAJSEoVcMexrKt1nOrQb0RdfisP8H95pDCCAuTSc4/IQf6HTK4P4EGup08jI43E+91OHpBWvehBk5ZCaMvPy3PUMjyVfXP+ZXkiKAVSq67b+r+7ANSN8Xw3GcgkOkTUtK6yDOkIv/99NyKv32cYSL4GD8tu7n9sYqpchJE2PxYIqdpkVG7/cSlm03FM0Ajp6W+ibft";
    let fixture = b"CapySwitch update verification fixture";
    assert!(verified(fixture, "0.0.0", signature));
    assert!(!verified(fixture, "0.0.1", signature));
    assert!(!verified(b"changed", "0.0.0", signature));
    assert!(!verified(b"fake", "9.9.9", "YWJj"));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn upstream_is_information_only() {
        let rows = json!([
            {"tag_name":"macos-v7.1.0","draft":false,"prerelease":false},
            {"tag_name":"0.3.4","draft":false,"prerelease":true},
            {"tag_name":"0.3.3","draft":false,"prerelease":false},
            {"tag_name":"0.3.2","draft":false,"prerelease":false}
        ]);
        assert_eq!(upstream_version(&rows).unwrap().to_string(), "0.3.3");
        assert!(release(&rows[2]).is_none());
    }
    #[test]
    fn require_exact_platform_release_and_asset() {
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        let (tag, file) = if cfg!(windows) {
            ("v3.4.5", "CapySwitch-Setup-3.4.5.exe".to_owned())
        } else {
            ("macos-v3.4.5", format!("CapySwitch-3.4.5-{arch}.dmg"))
        };
        let mut r = json!({"draft":false,"prerelease":false,"tag_name":tag,"assets":[{"state":"uploaded","size":12,"name":file,"browser_download_url":format!("https://github.com/xioahuihui-1024/CodexAuth/releases/download/{tag}/{file}")}]});
        assert_eq!(release(&r).unwrap()["latestVersion"], "3.4.5");
        if cfg!(windows) {
            let scoped = json!({"draft":false,"prerelease":false,"tag_name":"capyswitch-v3.4.5","assets":[{"state":"uploaded","size":12,"name":file,"browser_download_url":format!("https://github.com/xioahuihui-1024/CodexAuth/releases/download/capyswitch-v3.4.5/{file}")}]});
            assert_eq!(release(&scoped).unwrap()["latestVersion"], "3.4.5");
        }
        let mut foreign = r.clone();
        foreign["assets"][0]["browser_download_url"] =
            json!(text(&r["assets"][0]["browser_download_url"])
                .replace("xioahuihui-1024", "GboyCode"));
        assert!(release(&foreign).is_none());
        r["prerelease"] = json!(true);
        assert!(release(&r).is_none());
        r["prerelease"] = json!(false);
        r["assets"][0]["browser_download_url"] = json!("https://example.test/file");
        assert!(release(&r).is_none());
    }
}
