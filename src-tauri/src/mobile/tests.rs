use super::*;
use crate::engine::Profile;

fn core(profile: Profile) -> Core {
    Core::new(None, profile, mpsc::channel().0, Arc::default())
}
fn packet(k: &str, v: V) -> String {
    let mut iv = [0; 12];
    OsRng.fill_bytes(&mut iv);
    let mut b = iv.to_vec();
    b.extend(
        cipher(k)
            .unwrap()
            .encrypt(
                (&iv).into(),
                Payload {
                    msg: &serde_json::to_vec(&v).unwrap(),
                    aad: b"capy-in-v1",
                },
            )
            .unwrap(),
    );
    B.encode(b)
}
#[test]
fn phone_is_bound_to_device_not_account() {
    let temp = tempfile::tempdir().unwrap();
    let mut c = core(Profile {
        app_data: temp.path().into(),
        home: temp.path().into(),
        isolated: true,
        verify: false,
        vault: None,
    });
    let k = random();
    c.mobile.device = json!({"key":k});
    let p = packet(&k, json!({"op":"ping","at":ms()}));
    let answer = c.mobile_packet(&p).unwrap();
    assert!(c.mobile_packet(&p).is_err());
    assert!(open(&k, &answer).is_err());
    c.store.index["activeAccountId"] = json!("changed");
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"ping","at":ms()})))
        .is_ok());
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"ping","at":ms()-62000})))
        .is_err());
    assert!(c
        .mobile_packet(&packet(&random(), json!({"op":"ping","at":ms()})))
        .is_err());
    assert!(c
        .mobile_request(&json!({"op":"account:switch"}), "invalid")
        .is_err());
    c.mobile = Mobile::default();
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"ping","at":ms()})))
        .is_err());
}
#[test]
fn pair_does_not_grant_access_before_approval() {
    let temp = tempfile::tempdir().unwrap();
    let mut c = core(Profile {
        app_data: temp.path().into(),
        home: temp.path().into(),
        isolated: true,
        verify: false,
        vault: None,
    });
    let k = random();
    let phone = random();
    c.mobile.pair = k.clone();
    c.mobile.until = ms() + 10000;
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"list","at":ms()})))
        .is_err());
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"pair","device":phone,"at":ms()})))
        .is_ok());
    assert!(c
        .mobile_packet(&packet(
            &k,
            json!({"op":"pair","device":random(),"at":ms()})
        ))
        .is_err());
    assert!(c
        .mobile_packet(&packet(&phone, json!({"op":"ping","at":ms()})))
        .is_err());
    c.mobile.until = 0;
    assert!(c
        .mobile_packet(&packet(&k, json!({"op":"pair","device":phone,"at":ms()})))
        .is_err());
}
#[test]
#[ignore = "requires an existing local Codex desktop conversation"]
fn desktop_read_only() {
    let tmp = tempfile::tempdir().unwrap();
    let home = std::path::PathBuf::from(std::env::var("USERPROFILE").unwrap()).join(".codex");
    let mut c = core(Profile {
        app_data: tmp.path().into(),
        home,
        isolated: false,
        verify: false,
        vault: None,
    });
    let id = std::env::var("CODEX_THREAD_ID").unwrap();
    let v = c.mobile_request(&json!({"op":"list"}), "").unwrap();
    println!(
        "projects={} threads={} found={}",
        v["projects"].as_array().unwrap().len(),
        v["items"].as_array().unwrap().len(),
        v["items"].as_array().unwrap().iter().any(|x| x["id"] == id)
    );
    let album = c
        .mobile_request(&json!({"op":"images","thread":id}), "")
        .unwrap();
    let images = album["images"].as_array().unwrap();
    println!("embedded images={}", images.len());
    for image in images.iter().take(3) {
        let mut req = image.clone();
        req["op"] = json!("images");
        req["thread"] = json!(id);
        assert!(c.mobile_request(&req, "").unwrap()["url"].is_string());
    }
    let page = c.mobile_read(&id, "").unwrap();
    println!(
        "visible messages={} active={} more={}",
        page["items"].as_array().unwrap().len(),
        page["active"],
        !text(&page["next"]).is_empty()
    );
    if !text(&page["next"]).is_empty() {
        let _ = c.mobile_read(&id, text(&page["next"])).unwrap();
    }
}
