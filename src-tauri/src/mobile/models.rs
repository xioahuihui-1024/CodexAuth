use super::*;
use std::path::Path;

pub fn options(home: &Path) -> V {
    for file in ["models_cache.codex_work_desktop.json", "models_cache.json"] {
        let Ok(f) = fs::File::open(home.join(file)) else {
            continue;
        };
        let Ok(buf) = data::limited(f, 8 * 1024 * 1024) else {
            continue;
        };
        let Ok(raw) = serde_json::from_slice::<V>(&buf) else {
            continue;
        };
        let list: Vec<V> = raw["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["visibility"] == "list" && !text(&m["slug"]).is_empty())
            .map(|m| {
                let levels: Vec<&str> = m["supported_reasoning_levels"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|x| text(&x["effort"]))
                    .filter(|x| {
                        matches!(
                            *x,
                            "none"
                                | "minimal"
                                | "low"
                                | "medium"
                                | "high"
                                | "xhigh"
                                | "max"
                                | "ultra"
                        )
                    })
                    .collect();
                json!({"id":m["slug"],"efforts":levels})
            })
            .collect();
        if !list.is_empty() {
            return V::Array(list);
        }
    }
    json!([])
}
pub fn arguments(request: &V, current: &V, models: &V) -> Result<V> {
    let mut args = json!({"threadId":request["thread"],"hostId":"local","prompt":text(&request["text"]).trim()});
    let selected = text(&request["model"]);
    let effort = text(&request["thinking"]);
    if !selected.is_empty() || !effort.is_empty() {
        let actual = if selected.is_empty() {
            text(current)
        } else {
            selected
        };
        let model = models
            .as_array()
            .into_iter()
            .flatten()
            .find(|m| m["id"] == actual)
            .ok_or_else(|| crate::Fail::new("MOBILE", "模型列表已更新，请重新选择。"))?;
        if !selected.is_empty() {
            args["model"] = json!(selected)
        }
        if !effort.is_empty() {
            if !model["efforts"]
                .as_array()
                .is_some_and(|levels| levels.iter().any(|e| e == effort))
            {
                return Err(crate::Fail::new(
                    "MOBILE",
                    "当前模型不支持该推理强度，请重新选择。",
                ));
            }
            args["thinking"] = json!(effort);
        }
    }
    Ok(args)
}
#[test]
fn validate_options() {
    let list = json!([{"id":"one","efforts":["medium","high"]},{"id":"two","efforts":["low"]}]);
    let v = arguments(
        &json!({"model":"one","thinking":"high","text":" test "}),
        &json!("two"),
        &list,
    )
    .unwrap();
    assert_eq!(v["model"], "one");
    assert_eq!(v["thinking"], "high");
    assert_eq!(v["prompt"], "test");
    assert!(arguments(&json!({"thinking":"high"}), &json!("two"), &list).is_err());
    assert!(arguments(&json!({"model":"fake"}), &V::Null, &list).is_err());
    let v = arguments(&json!({}), &V::Null, &list).unwrap();
    assert!(v.get("model").is_none() && v.get("thinking").is_none());
}
