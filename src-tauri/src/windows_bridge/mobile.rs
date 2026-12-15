use super::*;
impl Core {
    pub fn mobile_read(&mut self, id: &str, page: &str) -> Result<V> {
        let mut args = json!({"threadId":id,"hostId":"local","turnLimit":1,"itemLimit":100,"includeOutputs":false,"maxOutputCharsPerItem":0});
        if !page.is_empty() {
            let (_, next) = self
                .mobile
                .pages
                .get(page)
                .filter(|v| v.0 == id)
                .ok_or(BUSY)?;
            args = next.clone();
        }
        let result = Bridge::connect(self)?.call("read_thread", args.clone(), id, None)?;
        let t = &result["thread"];
        if t["id"] != id || t["hostId"] != "local" || t["kind"] != "codex" {
            return Err(BUSY.into());
        }
        let turn = &result["turns"][0];
        let mut items = Vec::new();
        if let Some(messages) = turn["items"].as_array() {
            for item in messages {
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
                    _ => continue,
                };
                if !body.is_empty() {
                    items
                        .push(json!({"id":item["id"],"me":item["type"]=="userMessage","text":body}))
                }
            }
        }
        let mut next = String::new();
        let mut cursor = args.clone();
        cursor.as_object_mut().unwrap().remove("itemCursor");
        if turn["nextItemCursor"].is_string() {
            cursor["itemCursor"] = turn["nextItemCursor"].clone();
        } else if result["page"]["nextCursor"].is_string() {
            cursor["cursor"] = result["page"]["nextCursor"].clone();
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
            json!({"items":items,"turn":turn["id"],"next":next,"active":t["status"]["type"]=="active"}),
        )
    }
    pub fn mobile_send(&self, id: &str, prompt: &str, account: &str) -> Result<V> {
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
        let res = bridge.call(
            "send_message_to_thread",
            json!({"threadId":id,"hostId":"local","prompt":prompt}),
            id,
            None,
        )?;
        if res["threadId"] != id || !res["turnId"].is_string() {
            return Err(BUSY.into());
        }
        Ok(json!({"sent":true,"turn":res["turnId"]}))
    }
}
