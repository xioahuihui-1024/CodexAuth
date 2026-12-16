use super::*;
fn display_message(raw: &str) -> String {
    let raw = raw.trim();
    if let Some(reply) = raw.strip_prefix("<send_user_message_question_reply>") {
        let Some(s) = reply.strip_suffix("</send_user_message_question_reply>") else {
            return "已回复问题".into();
        };
        let answers = serde_json::from_str::<Vec<V>>(s.trim())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|v| v["answer"].as_str().map(str::to_owned))
            .collect::<Vec<_>>();
        return if answers.is_empty() {
            "已回复问题".into()
        } else {
            answers.join("\n")
        };
    }
    let raw = if raw.starts_with("# Files mentioned by the user:") {
        raw.split_once("## My request:")
            .map_or(raw, |(_, body)| body.trim())
    } else {
        raw
    };
    raw.lines()
        .map(|s| {
            if s.contains("chatgpt.com/codex/desktop-auth?")
                || s.contains("auth.openai.com/oauth/authorize?")
            {
                "[已隐藏登录授权链接]"
            } else {
                s
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}
fn phone_message(item: &V, id: &str) -> Option<String> {
    if item["namespace"] != "codex_app" || item["name"] != "send_message_to_thread" {
        return None;
    }
    let raw = text(&item["output"]["text"])
        .trim()
        .strip_prefix("<codex_delegation>")?
        .trim()
        .strip_prefix(&format!("<source_thread_id>{id}</source_thread_id>"))?
        .trim()
        .strip_suffix("</codex_delegation>")?
        .trim()
        .strip_prefix("<input>")?
        .strip_suffix("</input>")?;
    let decoded = raw
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    Some(display_message(&decoded))
}
impl Core {
    pub fn mobile_read(&mut self, id: &str, page: &str) -> Result<V> {
        let mut args = json!({"threadId":id,"hostId":"local","turnLimit":1,"itemLimit":100,"includeOutputs":true,"maxOutputCharsPerItem":8000});
        if !page.is_empty() {
            let (_, next) = self
                .mobile
                .pages
                .get(page)
                .filter(|v| v.0 == id)
                .ok_or(BUSY)?;
            args = next.clone();
        }
        let previous = args.as_object_mut().unwrap().remove("olderTurn");
        let result = Bridge::connect(self)?.call("read_thread", args.clone(), id, None)?;
        let t = &result["thread"];
        let flat = args["itemCursor"].is_string();
        if flat && (result["threadId"] != id || !result["items"].is_array()) {
            return Err(BUSY.into());
        }
        if !flat && (t["id"] != id || t["hostId"] != "local" || t["kind"] != "codex") {
            return Err(BUSY.into());
        }
        let turn = if flat { &result } else { &result["turns"][0] };
        let turn_id = if flat { &result["turnId"] } else { &turn["id"] };
        let mut items = Vec::new();
        let mut image_index = 0usize;
        if let Some(messages) = turn["items"].as_array() {
            for item in messages {
                let start = image_index;
                if item["type"] == "userMessage" {
                    image_index += item["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|i| matches!(text(&i["type"]), "image" | "localImage"))
                        .count();
                }
                let body = match text(&item["type"]) {
                    "userMessage" => item["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter(|x| x["type"] == "text")
                        .map(|x| text(&x["text"]))
                        .collect::<Vec<_>>()
                        .join("\n"),
                    "agentMessage" => text(&item["text"]).to_owned(),
                    "functionCallOutput" => match phone_message(item, id) {
                        Some(s) => s,
                        None => continue,
                    },
                    _ => continue,
                };
                let body = if item["type"] == "userMessage" {
                    display_message(&body)
                } else {
                    body
                };
                let (body, photos) = crate::mobile::uploads::split_all(id, &body);
                if !body.is_empty() || start != image_index {
                    items
                        .push(json!({"id":item["id"],"me":item["type"]!="agentMessage","text":body,"images":(start..image_index).collect::<Vec<_>>(),"turn":turn_id,"photo":photos.first(),"photos":photos}))
                }
            }
        }
        let mut next = String::new();
        let mut cursor = args.clone();
        cursor.as_object_mut().unwrap().remove("itemCursor");
        cursor.as_object_mut().unwrap().remove("cursor");
        let older = previous.unwrap_or_else(|| result["page"]["nextCursor"].clone());
        if turn["nextItemCursor"].is_string() {
            cursor["olderTurn"] = older;
            cursor["itemCursor"] = turn["nextItemCursor"].clone();
        } else if older.is_string() {
            cursor["cursor"] = older;
        } else {
            cursor = V::Null
        }
        if !cursor.is_null() {
            if self.mobile.pages.len() >= 2048 {
                self.mobile.pages.clear()
            }
            next = hash(&cursor.to_string());
            self.mobile.pages.insert(next.clone(), (id.into(), cursor));
        }
        Ok(
            json!({"items":items,"turn":turn_id,"next":next,"active":t["status"]["type"]=="active","model":t["model"],"thinking":t["reasoningEffort"]}),
        )
    }
    pub fn mobile_send(&self, id: &str, request: &V, account: &str) -> Result<V> {
        self.store.writable()?;
        let bridge = Bridge::connect(self)?;
        let t = bridge.call(
            "read_thread",
            json!({"threadId":id,"hostId":"local","includeTurns":false}),
            id,
            None,
        )?;
        if t["thread"]["id"] != id
            || t["thread"]["hostId"] != "local"
            || t["thread"]["kind"] != "codex"
            || self.store.index["activeAccountId"] != account
            || self.store.current()?.key()
                != key(&self.store.rows()[self.store.pos(account)?]["identity"])
        {
            return Err(BUSY.into());
        }
        let args = crate::mobile::models::arguments(
            request,
            &t["thread"]["model"],
            &crate::mobile::models::options(&self.store.home),
        )?;
        let res = bridge.call("send_message_to_thread", args, id, None)?;
        if res["threadId"] != id || !res["turnId"].is_string() {
            return Err(BUSY.into());
        }
        Ok(json!({"sent":true,"turn":res["turnId"]}))
    }
}
#[test]
fn strips_transport_metadata() {
    assert_eq!(
        display_message(
            r#"<send_user_message_question_reply>[{"questionItemId":"secret","answer":"先不换号"}]</send_user_message_question_reply>"#
        ),
        "先不换号"
    );
    assert_eq!(
        display_message("# Files mentioned by the user:\nprivate\n## My request:\n看图"),
        "看图"
    );
    let item = json!({"namespace":"codex_app","name":"send_message_to_thread","output":{"text":"<codex_delegation><source_thread_id>a</source_thread_id><input>hello &amp; test</input></codex_delegation>"}});
    assert_eq!(phone_message(&item, "a").unwrap(), "hello & test");
    assert!(phone_message(&item, "b").is_none());
}
