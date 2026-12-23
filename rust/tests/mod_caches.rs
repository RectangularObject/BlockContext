use blockcontext::{
    cache::Cache,
    client::Client,
    diagnostics::Diagnostics,
    mcp::Server,
    mod_caches::project_stack,
    service::Service,
    types::*,
    upstream::{DEMO_UUID, Upstream},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, LazyLock},
    time::{Duration, UNIX_EPOCH},
};
const UUID: &str = "11111111222243338444555555555555";
const DASHED: &str = "11111111-2222-4333-8444-555555555555";
const OTHER: &str = "99999999-8888-4777-8666-555555555555";
/// Invented caches and expected results, shared with the TypeScript tests.
static FIXTURE: LazyLock<Value> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../fixtures/contracts/mod-caches.json")).unwrap()
});
fn now() -> i64 {
    FIXTURE["now"].as_i64().unwrap()
}
fn touch(path: &Path, age: i64) {
    let time = UNIX_EPOCH + Duration::from_millis((now() - age) as u64);
    let file = std::fs::OpenOptions::new().write(true).open(path).unwrap();
    file.set_modified(time).unwrap();
}
fn put(root: &Path, path: &str, content: &str, age: i64) {
    let file = root.join(path);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, content).unwrap();
    touch(&file, age);
}
struct Caches {
    dir: tempfile::TempDir,
    client: Client,
}
impl Caches {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for f in FIXTURE["files"].as_array().unwrap() {
            put(
                dir.path(),
                f["path"].as_str().unwrap(),
                &f["content"].to_string(),
                f["ageMs"].as_i64().unwrap(),
            );
        }
        let client = Client {
            path: None,
            minecraft_config_dir: Some(dir.path().to_owned()),
        };
        Self { dir, client }
    }
    fn root(&self) -> &Path {
        self.dir.path()
    }
    fn ocean(&self) -> PathBuf {
        self.root().join("skyocean/data").join(DASHED).join("Apple")
    }
}
fn query(
    client: &Client,
    player: &str,
    profile: Option<&str>,
    section: Option<&str>,
    live: bool,
) -> Result<Value> {
    client.query(player, profile, section, live, 10, 0, 50, now())
}
fn compare(a: &Value, b: &Value, path: &str) {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (x.as_f64().unwrap(), y.as_f64().unwrap());
            assert!(
                (x - y).abs() <= 1e-10 * x.abs().max(1.),
                "{path}: {x} != {y}"
            );
        }
        (Value::Object(x), Value::Object(y)) => {
            assert_eq!(
                x.keys().collect::<std::collections::BTreeSet<_>>(),
                y.keys().collect(),
                "{path}"
            );
            for (k, v) in x {
                compare(v, &y[k], &format!("{path}.{k}"));
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            assert_eq!(x.len(), y.len(), "{path}");
            for (i, (x, y)) in x.iter().zip(y).enumerate() {
                compare(x, y, &format!("{path}[{i}]"));
            }
        }
        _ => assert_eq!(a, b, "{path}"),
    }
}
#[test]
fn shared_mod_cache_contract() {
    let caches = Caches::new();
    for (i, q) in FIXTURE["queries"].as_array().unwrap().iter().enumerate() {
        let result = caches
            .client
            .query(
                q["player"].as_str().unwrap(),
                q["profile"].as_str(),
                q["section"].as_str(),
                q["live"] == true,
                10,
                q["offset"].as_u64().unwrap_or(0) as usize,
                q["limit"].as_u64().unwrap_or(50) as usize,
                now(),
            )
            .unwrap();
        compare(&result, &q["result"], &format!("query {i}"));
        let text = result.to_string();
        let root = caches.root().to_string_lossy().into_owned();
        for secret in [
            "PRIVATE",
            "OtherPlayer",
            OTHER,
            &OTHER.replace('-', ""),
            DASHED,
            "abcdef01-",
            "textures",
            &root,
            json!(root).to_string().trim_matches('"'),
        ] {
            assert!(!text.contains(secret), "{secret} in query {i}");
        }
    }
}
#[test]
fn timers_are_relative_to_the_file_and_sentinels_are_inactive() {
    let caches = Caches::new();
    let r = query(
        &caches.client,
        "DemoPlayer",
        Some("Apple"),
        Some("stats"),
        false,
    )
    .unwrap();
    let row = &r["observations"]["skyblockapi:effects"];
    // Expires in one hour and was written one hour ago.
    assert_eq!(
        row["values"]["boosterCookieRemainingSecondsAtObservation"],
        7200
    );
    assert_eq!(
        row["values"]["godPotionRemainingSecondsAtObservation"],
        43200
    );
    assert_eq!(row["observedAt"], iso(now() - 3600000));
    assert_eq!(row["status"], "stale");
    assert_eq!(row["currentStateVerified"], false);
    let r = query(&caches.client, DASHED, Some("Pear"), Some("stats"), false).unwrap();
    let values = &r["observations"]["skyblockapi:effects"]["values"];
    assert_eq!(values["boosterCookieActiveAtObservation"], false);
    assert!(values["boosterCookieExpireTimeMs"].is_null());
    assert!(values["boosterCookieExpireAt"].is_null());
    assert!(values["boosterCookieRemainingSecondsAtObservation"].is_null());
}
#[test]
fn item_stacks_hash_identities_and_drop_everything_unlisted() {
    let raw = "ABCDEF01-0000-4000-8000-00000000000a";
    let item = project_stack(&json!({"id":"minecraft:paper","components":{"minecraft:custom_name":"{\"text\":\"§aNamed\",\"extra\":[\" Item\"]}","minecraft:lore":["§9RARE SWORD"],"minecraft:custom_data":{"id":"TEST","uuid":raw,"soulbound":1,"owner":"PRIVATE","petInfo":"PRIVATE","hot_potato_count":3}}})).unwrap();
    let hash = format!(
        "{:x}",
        Sha256::digest(raw.to_lowercase().replace('-', "").as_bytes())
    );
    assert_eq!(item["instanceId"], hash);
    assert_eq!(item["count"], 1);
    assert_eq!(item["name"], "Named Item");
    assert_eq!(item["rarity"], "RARE");
    assert_eq!(item["loreCategory"], "SWORD");
    assert_eq!(item["soulbound"], true);
    assert_eq!(item["upgrades"], json!({"hot_potato_count":3}));
    assert!(!item.to_string().contains("PRIVATE"));
    // Byte order marks around a line are trimmed as JavaScript trims them.
    let marked = project_stack(&json!({"id":"minecraft:paper","components":{"minecraft:lore":["\u{feff} §9RARE SWORD \u{feff}"]}})).unwrap();
    assert_eq!(marked["rarity"], "RARE");
    assert_eq!(marked["loreCategory"], "SWORD");
    for empty in [
        json!({}),
        Value::Null,
        json!({"count":3}),
        json!({"id":"minecraft:air"}),
        json!({"id":"minecraft:stone","count":0}),
    ] {
        assert!(project_stack(&empty).is_none(), "{empty}");
    }
}
#[test]
fn sections_read_only_their_files_and_live_reads_return_no_values() {
    let caches = Caches::new();
    // Any read of these invalid files would be reported as a rejection.
    for path in ["museum", "friends", "guild"] {
        put(
            caches.root(),
            &format!("skyblockapi/{path}.json"),
            "{invalid",
            60000,
        );
    }
    std::fs::write(caches.ocean().join("chests.json"), "{invalid").unwrap();
    touch(&caches.ocean().join("chests.json"), 60000);
    let get =
        |section, live| query(&caches.client, "DemoPlayer", Some("Apple"), section, live).unwrap();
    let mining = get(Some("mining"), false);
    assert_eq!(
        obj(&mining["observations"]).keys().collect::<Vec<_>>(),
        [
            "skyblockapi:hotm",
            "skyblockapi:powder",
            "skyblockapi:forge",
            "skyblockapi:crystals"
        ]
    );
    assert_eq!(mining["unavailableObservations"], json!({}));
    let all = get(None, false);
    assert!(!re("(?i)friend|guild", &all.to_string()));
    for key in ["skyblockapi:museum", "skyocean:chests"] {
        assert_eq!(
            all["unavailableObservations"][key]["reasonCode"],
            "local_mod_cache_unreadable_or_out_of_range"
        );
    }
    let live = get(Some("mining"), true);
    assert_eq!(live["observations"], json!({}));
    assert_eq!(live["reasonCode"], "local_mod_cache_not_live_verified");
    let row = &live["unavailableObservations"]["skyblockapi:hotm"];
    assert_eq!(row["reasonCode"], "local_mod_cache_not_live_verified");
    assert_eq!(row["cacheFile"], "skyblockapi/hotm.json");
    assert!(row.get("values").is_none());
}
#[test]
fn profiles_resolve_strictly() {
    let caches = Caches::new();
    let code = |profile| {
        query(&caches.client, "DemoPlayer", profile, None, false)
            .unwrap_err()
            .code
    };
    assert_eq!(code(None), "PROFILE_REQUIRED");
    for profile in ["../Apple", "..", "Apple/../Pear", "C:\\Apple", "Apple."] {
        assert_eq!(code(Some(profile)), "INVALID_PROFILE");
    }
    put(
        caches.root(),
        "skyblockapi/profiles.json",
        r#"{"@skyblockapi:data":{}}"#,
        60000,
    );
    // Only the SkyOcean directory names a profile now.
    let r = query(&caches.client, "DemoPlayer", None, Some("mining"), false).unwrap();
    assert_eq!(r["profile"], json!({"name":"Apple"}));
    // A profile known only from a cache file itself.
    let reason = |profile, section| {
        query(
            &caches.client,
            "DemoPlayer",
            Some(profile),
            Some(section),
            false,
        )
        .unwrap()["reasonCode"]
            .clone()
    };
    assert_eq!(reason("Pear", "mining"), "local_mod_cache_observations");
    assert_eq!(reason("Pear", "currencies"), "local_mod_cache_observations");
    assert_eq!(
        reason("Mango", "currencies"),
        "no_matching_player_and_profile"
    );
    let missing = Client {
        path: None,
        minecraft_config_dir: Some(caches.root().join("absent")),
    };
    let r = query(&missing, "DemoPlayer", Some("Apple"), None, false).unwrap();
    assert_eq!(r["reasonCode"], "mod_cache_directory_unavailable");
    let r = query(&Client::default(), "DemoPlayer", Some("Apple"), None, false).unwrap();
    assert_eq!(r["reasonCode"], "collector_not_configured");
}
/// A directory link: a junction on Windows, where symlinks need a privilege.
fn link_directory(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    assert!(
        std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap()
            .status
            .success()
    );
}
fn link_file(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    return std::os::unix::fs::symlink(target, link);
    #[cfg(windows)]
    return std::os::windows::fs::symlink_file(target, link);
}
#[test]
fn links_oversized_files_and_non_files_are_rejected() {
    let caches = Caches::new();
    let outside = tempfile::tempdir().unwrap();
    let (api, moved) = (caches.root().join("skyblockapi"), outside.path());
    // The path separators must be native for mklink.
    let ocean = caches
        .root()
        .join("skyocean")
        .join("data")
        .join(DASHED)
        .join("Apple");
    std::fs::rename(&ocean, moved.join("Apple")).unwrap();
    link_directory(&moved.join("Apple"), &ocean);
    std::fs::remove_file(api.join("hotm.json")).unwrap();
    std::fs::create_dir(api.join("hotm.json")).unwrap();
    let large = std::fs::File::create(api.join("powder.json")).unwrap();
    large.set_len(16 * 1024 * 1024 + 1).unwrap();
    drop(large);
    touch(&api.join("powder.json"), 1000);
    let mut rejected = vec!["skyblockapi:hotm", "skyblockapi:powder"];
    std::fs::rename(api.join("forge.json"), moved.join("forge.json")).unwrap();
    match link_file(&moved.join("forge.json"), &api.join("forge.json")) {
        Ok(()) => rejected.push("skyblockapi:forge"),
        Err(e) => eprintln!("File symlinks need a Windows privilege, checked junctions only: {e}"),
    }
    let r = query(&caches.client, "DemoPlayer", Some("Apple"), None, false).unwrap();
    assert!(
        obj(&r["observations"])
            .keys()
            .all(|k| !k.starts_with("skyocean:"))
    );
    for key in rejected {
        assert!(r["observations"].get(key).is_none());
        assert_eq!(
            r["unavailableObservations"][key]["reasonCode"],
            "local_mod_cache_unreadable_or_out_of_range"
        );
    }
    let link = moved.join("config");
    link_directory(caches.root(), &link);
    // A trailing separator must not make the link a directory of its own.
    let reason = |dir: &Path, suffix: &str| {
        let mut dir = dir.as_os_str().to_owned();
        dir.push(suffix);
        let client = Client {
            path: None,
            minecraft_config_dir: Some(dir.into()),
        };
        query(&client, "DemoPlayer", Some("Apple"), None, false).unwrap()["reasonCode"].clone()
    };
    for suffix in ["", "/", "//", "\\", "/\\"] {
        assert_eq!(
            reason(&link, suffix),
            "mod_cache_directory_unavailable",
            "{suffix:?}"
        );
        assert_eq!(
            reason(caches.root(), suffix),
            "local_mod_cache_observations",
            "{suffix:?}"
        );
    }
    // A filesystem root stays a directory, here without any caches.
    assert_eq!(reason(Path::new("/"), ""), "no_matching_player_and_profile");
    std::fs::rename(&api, moved.join("skyblockapi")).unwrap();
    link_directory(&moved.join("skyblockapi"), &api);
    let r = query(&caches.client, UUID, Some("Apple"), None, false).unwrap();
    assert_eq!(r["status"], "unavailable");
}
#[test]
fn collector_observations_are_merged_and_win() {
    let caches = Caches::new();
    let path = caches.root().join("collector.json");
    let write = |exported: i64| {
        let snapshot = json!({"schemaVersion":1,"collectorVersion":"0.3.6","exportedAt":exported,"activeProfile":format!("{UUID}:apple"),"observedNow":["cookie"],"profiles":[{"uuid":UUID,"playerName":"DemoPlayer","profileName":"Apple","observations":{"cookie":{"observedAt":now(),"readFrom":"tab_display","values":{"active":true,"remainingSecondsAtObservation":3600}},"skyblockapi:effects":{"observedAt":now(),"readFrom":"tab_display","values":{"active":false}}}}]});
        std::fs::write(&path, snapshot.to_string()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
    };
    let client = Client {
        path: Some(path.clone()),
        ..caches.client.clone()
    };
    let get = |profile, live| query(&client, "DemoPlayer", profile, Some("stats"), live).unwrap();
    write(now());
    let r = get(None, false);
    assert_eq!(
        obj(&r["observations"]).keys().collect::<Vec<_>>(),
        ["cookie", "skyblockapi:effects", "skyblockapi:profiles"]
    );
    assert_eq!(r["reasonCode"], "owner_visible_observations");
    assert_eq!(r["collectorVersion"], "0.3.6");
    assert_eq!(r["observations"]["cookie"]["currentStateVerified"], true);
    assert_eq!(r["fields"][0]["source"], "client_observation");
    // The collector's own rows are exactly those it reports without caches.
    let alone = Client {
        path: Some(path.clone()),
        minecraft_config_dir: None,
    };
    let alone = query(&alone, "DemoPlayer", None, Some("stats"), false).unwrap();
    assert_eq!(
        obj(&alone["observations"]).keys().collect::<Vec<_>>(),
        ["cookie"]
    );
    assert_eq!(r["observations"]["cookie"], alone["observations"]["cookie"]);
    assert_eq!(
        r["observations"]["skyblockapi:effects"]["source"],
        "skyblockapi_cache"
    );
    for (i, field) in arr(&alone["fields"]).iter().enumerate() {
        assert_eq!(&r["fields"][i], field);
    }
    assert_eq!(
        arr(&r["fields"]).last().unwrap()["source"],
        "skyblockapi_cache"
    );
    let live = get(None, true);
    assert_eq!(
        obj(&live["observations"]).keys().collect::<Vec<_>>(),
        ["cookie"]
    );
    assert_eq!(
        live["unavailableObservations"]["skyblockapi:effects"]["reasonCode"],
        "local_mod_cache_not_live_verified"
    );
    // A disconnected collector still names the active profile, without values.
    write(now() - 60000);
    let old = get(None, true);
    assert_eq!(
        old["reasonCode"],
        "collector_not_connected_or_export_too_old"
    );
    assert_eq!(old["exportedAt"], iso(now() - 60000));
    assert!(old["unavailableObservations"]["skyblockapi:effects"].is_object());
    // Caches stand alone when the collector snapshot is unusable.
    std::fs::write(&path, "invalid").unwrap();
    let alone = get(Some("Apple"), false);
    assert_eq!(alone["reasonCode"], "local_mod_cache_observations");
    assert_eq!(
        alone["collectorReasonCode"],
        "missing_or_invalid_private_snapshot"
    );
}
#[test]
fn malformed_player_caches_never_panic() {
    let caches = Caches::new();
    for content in [
        r#"{"@skyblockapi:data":[]}"#,
        r#"{"@skyblockapi:data":"x"}"#,
        r#"{"@skyblockapi:data":5}"#,
        r#"{"@skyblockapi:data":null}"#,
        r#""x""#,
        "5",
    ] {
        put(
            caches.root(),
            "skyblockapi/player_cache.json",
            content,
            60000,
        );
        let get =
            |player| query(&caches.client, player, Some("Apple"), Some("stats"), false).unwrap();
        assert_eq!(
            get("DemoPlayer")["reasonCode"],
            "no_matching_player_and_profile",
            "{content}"
        );
        let r = get(UUID);
        assert_eq!(r["reasonCode"], "local_mod_cache_observations", "{content}");
        assert_eq!(r["player"], json!({"uuid":UUID,"name":null}), "{content}");
    }
}
#[test]
fn a_large_observation_leaves_fields_for_later_ones() {
    let caches = Caches::new();
    let slots = (0..3000)
        .map(|i| json!({"item_stack":{"id":"minecraft:stone","count":1},"slot":i,"pos":[i,2,3]}))
        .collect::<Vec<_>>();
    put(
        caches.root(),
        &format!("skyocean/data/{DASHED}/Apple/chests.json"),
        &json!({"@skyocean:data":slots}).to_string(),
        60000,
    );
    let r = query(
        &caches.client,
        "DemoPlayer",
        Some("Apple"),
        Some("storage"),
        false,
    )
    .unwrap();
    let chests = &r["fieldCoverage"]["skyocean:chests"];
    assert_eq!(chests["returned"], 2000);
    assert_eq!(chests["truncated"], true);
    assert_eq!(chests["completeGameFieldEnumeration"], false);
    for key in ["skyocean:inventory", "skyocean:sack_of_sacks"] {
        let later = &r["fieldCoverage"][key];
        assert!(later["returned"].as_u64().unwrap() > 0, "{key}");
        assert_eq!(later["truncated"], false, "{key}");
    }
    let total = obj(&r["fieldCoverage"])
        .values()
        .map(|c| c["returned"].as_u64().unwrap())
        .sum::<u64>();
    assert_eq!(r["pagination"]["fields"]["total"], total);
}
/// The demo service with the invented caches as those of its own profile.
struct Demo {
    dir: tempfile::TempDir,
    service: Arc<Service>,
    diagnostics: Arc<Diagnostics>,
}
impl Demo {
    fn new(collector: Option<Value>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let id = format!(
            "{}-{}-{}-{}-{}",
            &DEMO_UUID[..8],
            &DEMO_UUID[8..12],
            &DEMO_UUID[12..16],
            &DEMO_UUID[16..20],
            &DEMO_UUID[20..]
        );
        let config = dir.path().join("config");
        for f in FIXTURE["files"].as_array().unwrap() {
            let own = |s: &str| s.replace(DASHED, &id).replace("Apple", "Strawberry");
            let file = config.join(own(f["path"].as_str().unwrap()));
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, own(&f["content"].to_string())).unwrap();
        }
        let path = collector.map(|snapshot| {
            let path = dir.path().join("collector.json");
            std::fs::write(&path, snapshot.to_string()).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
            }
            path
        });
        let diagnostics = Arc::new(Diagnostics::new(Some(dir.path().join("log/usage.jsonl"))));
        let service = Service::new(
            Upstream::new("demo", String::new(), None, 30, diagnostics.clone()).unwrap(),
            Cache::open(Path::new(":memory:")).unwrap(),
            Client {
                path,
                minecraft_config_dir: Some(config),
            },
        );
        Self {
            dir,
            service,
            diagnostics,
        }
    }
    async fn query(&self, section: Option<&str>) -> Value {
        self.service
            .query("DemoPlayer", Some("Strawberry"), section, "cached", 0, 50)
            .await
            .unwrap()
    }
    /// The client files opened since the last call.
    fn files_read(&self) -> u64 {
        let log = self.dir.path().join("log/usage.jsonl");
        let _ = std::fs::remove_file(&log);
        self.diagnostics.resource();
        std::fs::read_to_string(log)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap())
            .filter(|row| row["stage"] == "client_file_read")
            .map(|row| row["calls"].as_u64().unwrap())
            .sum()
    }
}
fn keys(v: &Value) -> Vec<String> {
    obj(v).keys().cloned().collect()
}
#[tokio::test]
async fn service_sections_read_only_the_caches_they_report() {
    let demo = Demo::new(None);
    let overview = demo.query(None).await["summary"]["clientObservations"].take();
    assert_eq!(
        keys(&overview["observations"]),
        [
            "effects",
            "currency",
            "community_center",
            "profiles",
            "hotm",
            "powder",
            "forge",
            "hotf",
            "whisper",
            "skill",
            "slayer",
            "election"
        ]
        .map(|name| format!("skyblockapi:{name}"))
    );
    assert_eq!(overview["unavailableObservations"], json!({}));
    // Those and the player cache, which names the owner.
    assert_eq!(demo.files_read(), 13);
    let section =
        async |name| demo.query(Some(name)).await["result"]["data"]["clientObservations"].take();
    let dailies = section("dailies").await;
    assert_eq!(keys(&dailies["observations"]), ["skyblockapi:forge"]);
    assert_eq!(demo.files_read(), 3);
    let storage = section("storage").await;
    assert!(storage["observations"]["skyocean:chests"].is_object());
    assert!(storage["observations"]["skyblockapi:player_storage"].is_object());
    assert!(demo.files_read() > 3);
    let contract = section("data_contract").await;
    assert_eq!(contract["reasonCode"], "collector_not_configured");
    assert_eq!(contract["observations"], json!({}));
    assert_eq!(demo.files_read(), 0);
    // A direct read still returns every matching cache, off the async workers.
    let direct = Server {
        service: demo.service.clone(),
    }
    .execute(
        "skyblock_client_context",
        json!({"player":"DemoPlayer","profile":"Strawberry"}),
    )
    .await
    .unwrap();
    assert!(direct["observations"]["skyocean:chests"].is_object());
    assert!(direct["observations"]["skyblockapi:effects"].is_object());
    assert!(demo.files_read() > 13);
}
#[test]
fn poll_schedules_never_read_mod_caches() {
    let demo = Demo::new(None);
    let error = demo
        .service
        .poll_schedule("DemoPlayer", "Strawberry", "list", None, None, None)
        .unwrap_err();
    assert_eq!(error.code, "SCHEDULE_IDENTITY_REQUIRED");
    assert_eq!(demo.files_read(), 0);
}
#[tokio::test]
async fn service_dailies_keep_every_collector_observation() {
    let t = blockcontext::types::now();
    let facts = json!({"facts":[{"slot":10,"displayName":"Daily","fields":[{"label":"Remaining Charges","value":2,"maximum":null,"unit":null}]}],"observedSlots":54,"completeSystem":false});
    let demo = Demo::new(Some(
        json!({"schemaVersion":1,"collectorVersion":"0.3.6","exportedAt":t,"activeProfile":format!("{DEMO_UUID}:strawberry"),"observedNow":["mining"],"profiles":[{"uuid":DEMO_UUID,"playerName":"DemoPlayer","profileName":"Strawberry","observations":{"mining":{"observedAt":t,"readFrom":"opened_menu","values":facts}}}]}),
    ));
    let mut r = demo.query(Some("dailies")).await;
    let data = r["result"]["data"].take();
    assert_eq!(
        keys(&data["clientObservations"]["observations"]),
        ["mining", "skyblockapi:forge"]
    );
    assert_eq!(
        data["currentObservedActivities"][0]["activityId"],
        "mining.remaining_charges"
    );
}
