// Public, anonymous, read-only feeds. Never use the account HTTP client or send local state.
use crate::{data::limited, Result};
use serde_json::{json, Value as V};
use std::time::Duration;

const SITE: &str = "https://codexradar.com/";
const MODELS: &str =
    "https://speed-api.codexradar.com/api/agent-speed/public/models?window=5m&source=all";
const HISTORY: &str = "https://speed-api.codexradar.com/api/agent-speed/public/curves?window=24h";

pub fn fetch(feed: &str) -> Result<V> {
    let url = match feed {
        "speed" => MODELS,
        "history" => HISTORY,
        "bulletin" => SITE,
        _ => return Err("Invalid feed".into()),
    };
    let bytes = reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(7))
        .timeout(Duration::from_secs(22))
        .user_agent(concat!("CapySwitch/", env!("CARGO_PKG_VERSION")))
        .build()
        .and_then(|client| client.get(url).send())
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Radar unavailable")?;
    if bytes.status() != reqwest::StatusCode::OK {
        return Err("Radar unavailable".into());
    }
    let body = limited(
        bytes,
        if feed == "bulletin" {
            6 * 1024 * 1024
        } else {
            2 * 1024 * 1024
        },
    )?;
    parse(feed, &body)
}

fn parse(feed: &str, body: &[u8]) -> Result<V> {
    if feed == "bulletin" {
        return bulletin(std::str::from_utf8(body).map_err(|_| "Invalid page")?);
    }
    let data: V = serde_json::from_slice(body)?;
    let history = feed == "history";
    let (kind, window, key) = if history {
        ("curves", "24h", "models")
    } else {
        ("models", "5m", "items")
    };
    if data["ok"] != true
        || data["demo"] != false
        || data["kind"] != kind
        || data["window"] != window
        || data["contract"] != "deng-speed-public/1"
        || data["unit"] != "tok/s"
        || data["filter"]["source"] != "all"
        || !data["asOf"].is_string()
        || !data[key].is_array()
    {
        return Err("Unsupported radar response".into());
    }
    let items:Vec<V>=data[key].as_array().unwrap().iter().filter_map(|v|{
        let model=v["model"].as_str().filter(|s|!s.is_empty() && s.len()<=120)?;
        if history{
            let points:Vec<V>=v["points"].as_array()?.iter().take(300).map(|p|json!([p[0].as_i64(),p[1].as_f64()])).collect();
            Some(json!({"model":model,"points":points}))
        }else{
            Some(json!({"model":model,"rate":v["outputTokS"].as_f64(),"requests":v["requests"].as_u64(),"devices":v["devices"].as_u64(),"low":v["lowSample"]==true,"codex":v["sources"].as_array().is_some_and(|s|s.iter().any(|x|x=="codex"))}))
        }
    }).take(200).collect();
    Ok(
        json!({"asOf":data["asOf"],"complete":data["complete"]==true,"status":data["status"].as_str(),"items":items}),
    )
}

fn between<'a>(s: &'a str, start: &str, end: &str) -> Option<&'a str> {
    Some(s.split_once(start)?.1.split_once(end)?.0)
}

fn plain(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .chars()
        .take(150)
        .collect()
}

// Only import titles and source timestamps. No external markup, scripts or links enter the renderer.
fn bulletin(s: &str) -> Result<V> {
    let section = between(s, "id=\"quota-reset-status\"", "</section>").unwrap_or("");
    let updated = between(section, "datetime=\"", "\"");
    let resets:Vec<V>=section.split("<article ").skip(1).take(2).filter_map(|a|{
        let kind=between(a,"data-qr-track=\"","\"")?;
        if !matches!(kind,"hard_reset"|"banked_reset"){return None;}
        Some(json!({"kind":kind,"state":between(a,"data-qr-state=\"","\""),"headline":plain(between(a,"class=\"qr-track-headline\">","<")?)}))
    }).collect();
    let news: Vec<V> = s
        .split("class=\"news-title\">")
        .skip(1)
        .take(8)
        .filter_map(|entry| {
            let title = plain(entry.split_once('<')?.0);
            let item = entry.split("</li>").next()?;
            let time = between(item, "class=\"news-time\" datetime=\"", "\"");
            let origin = between(item, "class=\"news-origin\">", "<").map(plain);
            (!title.is_empty()).then(|| json!({"title":title,"time":time,"origin":origin}))
        })
        .collect();
    if resets.is_empty() && news.is_empty() {
        return Err("No radar headlines".into());
    }
    Ok(json!({"updated":updated,"resets":resets,"news":news}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bulletin_is_text_only() {
        let page = r#"<section id="quota-reset-status"><article data-qr-track="hard_reset" data-qr-state="completed"><strong class="qr-track-headline">Reset &amp; check</strong></article></section><h4 class="news-title">Release</h4><a href="https://example.invalid">Ignore</a></li>"#;
        let v = bulletin(page).unwrap();
        assert_eq!(v["resets"][0]["headline"], "Reset & check");
        assert_eq!(v["news"][0]["title"], "Release");
        assert!(!v.to_string().contains("example.invalid"));
        assert!(bulletin("<html></html>").is_err());
    }
    #[test]
    fn contract_and_null_values() {
        let mut v = json!({"ok":true,"demo":false,"kind":"models","contract":"deng-speed-public/1","window":"5m","unit":"tok/s","filter":{"source":"all"},"asOf":"2026-01-01T00:00:00Z","items":[{"model":"a","outputTokS":null},{"model":"b","outputTokS":0}]});
        let r = parse("speed", v.to_string().as_bytes()).unwrap();
        assert!(r["items"][0]["rate"].is_null());
        assert_eq!(r["items"][1]["rate"].as_f64(), Some(0.0));
        v["demo"] = json!(true);
        assert!(parse("speed", v.to_string().as_bytes()).is_err());
    }
    #[test]
    #[ignore = "explicit public network smoke test"]
    fn public_sources() {
        for key in ["speed", "history", "bulletin"] {
            let result = fetch(key).unwrap();
            println!(
                "{} items={} resets={} news={}",
                key,
                result["items"].as_array().map_or(0, Vec::len),
                result["resets"].as_array().map_or(0, Vec::len),
                result["news"].as_array().map_or(0, Vec::len)
            );
            if key == "bulletin" {
                assert!(!result["resets"].as_array().unwrap().is_empty())
            } else {
                assert!(!result["items"].as_array().unwrap().is_empty())
            }
        }
    }
}
