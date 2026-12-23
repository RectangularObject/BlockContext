//! Read-only projections of the JSON caches that the SkyBlockAPI and SkyOcean
//! client mods keep in the local Minecraft config directory. The mods write
//! them on game events and menu visits, so every value is dated evidence and
//! never verified current state. Mirrored by `src/mod-caches.ts`.
use crate::{inventory::item_details, progression::pet_progress, types::*};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    io::Read as _,
    path::{Path, PathBuf},
    sync::LazyLock,
};
const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_AGE: i64 = 365 * 86400000;
const MAX_FUTURE: i64 = 60000;
const MAX_TIME: i64 = 253402300799999;
const MAX_SAFE: f64 = 9007199254740991.;
static PROFILE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("^[A-Za-z][A-Za-z ]{0,31}$").unwrap());
static DASHED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$").unwrap());
static EMBEDDED_UUID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new("(?i)[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}").unwrap()
});
static KEY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("^[A-Za-z0-9_:.+'&()/,! -]{1,96}$").unwrap());
static IDENTIFIER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("^[A-Za-z0-9_:.+;/-]{1,96}$").unwrap());
static FOOTER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new("^(?:a )?(COMMON|UNCOMMON|RARE|EPIC|LEGENDARY|MYTHIC|DIVINE|SPECIAL|VERY SPECIAL)(?: DUNGEON)?(?: ([A-Z ]{1,32}?))?(?: a)?$").unwrap()
});
static SHARD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("^attribute:([A-Za-z][0-9]{1,4})$").unwrap());
static PLAYER: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[A-Za-z0-9_]{1,16}$").unwrap());

pub const WARNINGS: [&str; 2] = [
    "Local mod cache observations are disk snapshots written on game events or menu visits. Their observedAt is the cache file modification time, individual entries can be older, and none is verified current state.",
    "Cached cookie, God Potion, forge and election times are as recorded, never counted down. Missing cache files, profiles or fields do not mean zero, locked or empty storage.",
];
/// An owner and profile; `uuid` is undashed.
#[derive(Clone)]
pub struct Identity {
    pub uuid: String,
    pub name: Option<String>,
    pub profile: String,
}
pub struct Row {
    pub key: String,
    pub source: String,
    pub cache_file: String,
    pub scope: &'static str,
    pub mtime: i64,
    pub values: Value,
}
pub struct Rejection {
    pub key: String,
    pub source: String,
    pub cache_file: String,
}
pub struct ModCaches {
    pub identity: Identity,
    pub rows: Vec<Row>,
    pub rejected: Vec<Rejection>,
}
/// Which cache files a query reads, apart from its collector section.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Scope {
    /// The files of the requested section, or all without one.
    #[default]
    Requested,
    /// The files of this section, whatever the collector reports.
    Section(&'static str),
    /// The small files behind a profile overview, without item containers.
    Overview,
    /// No files at all.
    Off,
}
/// Caches of [`Scope::Overview`], all of them from SkyBlockAPI.
const OVERVIEW: [&str; 12] = [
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
    "election",
];
impl Scope {
    fn reads(self, cache: &Cache, requested: Option<&str>) -> bool {
        let section = match self {
            Self::Requested => requested,
            Self::Section(section) => Some(section),
            Self::Overview => return !cache.ocean && OVERVIEW.contains(&cache.name),
            Self::Off => return false,
        };
        section.is_none_or(|s| s == "api_fields" || s == "systems" || cache.sections.contains(&s))
    }
}
pub struct Request<'a> {
    pub player: &'a str,
    pub profile: Option<&'a str>,
    pub section: Option<&'a str>,
    pub scope: Scope,
    pub live: bool,
    pub now: i64,
    pub identity: Option<&'a Identity>,
}
struct Context<'a> {
    profile: &'a str,
    mtime: i64,
}

// Safe scalars. Absent or invalid values are null, never zero.
fn num(v: &Value) -> Option<f64> {
    n(v).filter(|n| n.abs() <= MAX_SAFE)
}
fn int(v: &Value) -> Option<i64> {
    num(v).filter(|n| n.fract() == 0.).map(|n| n as i64)
}
fn flag(v: &Value) -> Option<bool> {
    v.as_bool().or_else(|| match int(v) {
        Some(1) => Some(true),
        Some(0) => Some(false),
        _ => None,
    })
}
fn time(v: &Value) -> Option<i64> {
    int(v).filter(|t| (1..=MAX_TIME).contains(t))
}
/// `trim` as JavaScript does it, which also strips byte order marks.
fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
fn clean(s: String, max: usize) -> String {
    text(&Value::String(s), max).unwrap_or_default()
}
fn safe_text(s: String) -> Option<String> {
    Some(clean(s, 96)).filter(|s| !s.is_empty() && !EMBEDDED_UUID.is_match(s))
}
fn string(v: &Value) -> Option<String> {
    safe_text(v.as_str()?.to_owned())
}
fn ident(v: &Value) -> Option<&str> {
    v.as_str()
        .filter(|s| IDENTIFIER.is_match(s) && !EMBEDDED_UUID.is_match(s))
}
fn safe_key(k: &str) -> bool {
    KEY.is_match(k) && !EMBEDDED_UUID.is_match(k)
}
/// The mods write a one-element list as its bare element.
fn list(v: &Value) -> Option<Vec<&Value>> {
    match v {
        Value::Array(a) => Some(a.iter().collect()),
        Value::Object(o) if o.is_empty() => Some(vec![]),
        Value::Object(_) => Some(vec![v]),
        _ => None,
    }
}
fn objects(v: &Value) -> Option<Vec<&Value>> {
    list(v).map(|a| a.into_iter().filter(|v| v.is_object()).collect())
}
fn entries(v: &Value) -> impl Iterator<Item = (&String, &Value)> {
    v.as_object().into_iter().flatten()
}
fn map_of(v: &Value, project: impl Fn(&Value) -> Value) -> Value {
    if !v.is_object() {
        return Value::Null;
    }
    Value::Object(
        entries(v)
            .filter(|(k, _)| safe_key(k))
            .take(512)
            .map(|(k, v)| (k.clone(), project(v)))
            .filter(|(_, v)| !v.is_null())
            .collect(),
    )
}
/// Integral floats as integers, as JavaScript writes them.
fn canonical(v: &mut Value) {
    match v {
        Value::Number(x) if x.is_f64() => {
            if let Some(i) = int(v) {
                *v = json!(i);
            }
        }
        Value::Array(a) => a.iter_mut().for_each(canonical),
        Value::Object(o) => o.values_mut().for_each(canonical),
        _ => {}
    }
}

fn flatten(v: &Value, depth: usize, out: &mut String) {
    if depth > 16 {
        return;
    }
    match v {
        Value::String(s) => out.push_str(s),
        Value::Array(a) => a.iter().for_each(|v| flatten(v, depth + 1, out)),
        Value::Object(_) => {
            out.push_str(v["text"].as_str().or(v[""].as_str()).unwrap_or(""));
            flatten(&v["extra"], depth + 1, out);
        }
        _ => {}
    }
}
/// Text of a component, which older versions store as JSON text.
fn component(v: &Value) -> String {
    let parsed = v
        .as_str()
        .filter(|s| s.starts_with(['{', '"']))
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .filter(|v| v.is_string() || v.is_object());
    let mut out = String::new();
    flatten(parsed.as_ref().unwrap_or(v), 0, &mut out);
    out
}
fn pet(raw: &Value) -> Value {
    let v = match raw.as_str() {
        Some(s) if s.len() > 8192 => return Value::Null,
        Some(s) => Cow::Owned(serde_json::from_str(s).unwrap_or(Value::Null)),
        None => Cow::Borrowed(raw),
    };
    if !v.is_object() {
        return Value::Null;
    }
    let (kind, tier, xp) = (
        json!(ident(&v["type"])),
        json!(ident(&v["tier"])),
        json!(num(&v["exp"])),
    );
    json!({"type":kind,"tier":tier,"experience":xp,"heldItem":ident(&v["heldItem"]),"candiesUsed":int(&v["candyUsed"]),"skin":ident(&v["skin"]),"progression":pet_progress(&kind,&tier,&xp)})
}
/// Allowlisted facts of a data-component item stack; `None` for an empty slot.
/// Lore, skull profiles, timestamps and owner fields never leave this function.
pub fn project_stack(stack: &Value) -> Option<Value> {
    let data = &stack["components"]["minecraft:custom_data"];
    let minecraft_id = ident(&stack["id"]);
    let id = ident(&data["id"]).or(minecraft_id)?;
    let count = if has(stack, "count") {
        int(&stack["count"])
    } else {
        Some(1)
    };
    if id == "minecraft:air" || count == Some(0) {
        return None;
    }
    let lore = stack["components"]["minecraft:lore"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|line| trim(&clean(component(line), 512)).to_owned())
        .collect::<Vec<_>>();
    let footer = lore.iter().rev().find_map(|line| FOOTER.captures(line));
    // Only the inputs of the wanted details, so nothing else can be reported.
    let inputs = entries(data)
        .filter(|(k, v)| num(v).is_some() || *k == "uuid" || *k == "gems")
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<Map<_, _>>();
    let details = item_details(&Value::Object(inputs), &json!(lore));
    let (donated, bound) = (flag(&data["donated_museum"]), flag(&data["soulbound"]));
    let soulbound = if donated == Some(true) || bound == Some(true) {
        Some(true)
    } else {
        donated.or(bound)
    };
    let reforge = ident(&data["modifier"]).filter(|s| re("^[A-Za-z0-9_]{1,64}$", s));
    let mut out = json!({"id":id,"minecraftId":minecraft_id,"count":count,"name":safe_text(component(&stack["components"]["minecraft:custom_name"])),"reforge":reforge,"enchantments":numeric_map(&data["enchantments"],128),"rarityUpgrade":num(&data["rarity_upgrades"]),"dungeonUpgradeLevel":num(&data["upgrade_level"]).or(num(&data["dungeon_item_level"])),"gems":details["gems"],"upgrades":details["upgrades"],"soulbound":soulbound,"instanceId":details["instanceId"],"rarity":footer.as_ref().and_then(|c|c.get(1)).map(|m|m.as_str()),"loreCategory":footer.as_ref().and_then(|c|c.get(2)).map(|m|trim(m.as_str())).filter(|s|!s.is_empty()),"storedWeapon":details["storedWeapon"]});
    if id == "PET" {
        out["pet"] = pet(&data["petInfo"]);
    }
    Some(out)
}
fn stacks(v: &Value, place: impl Fn(usize) -> Value) -> Vec<Value> {
    list(v)
        .unwrap_or_default()
        .into_iter()
        .enumerate()
        .filter_map(|(slot, stack)| Some(merge(project_stack(stack)?, place(slot))))
        .collect()
}
fn slot_map(v: &Value) -> Value {
    map_of(v, |v| json!(project_stack(v)))
}
fn balances(v: &Value) -> Value {
    let amounts = |v: &Value| map_of(v, |v| json!(num(v)));
    let total = amounts(&v["total"]);
    let loadouts = objects(&v["loadouts"]).map(|a| {
        a.into_iter()
            .map(
                |l| json!({"name":string(&l["name"]),"currencySpent":amounts(&l["currencySpent"])}),
            )
            .collect::<Vec<_>>()
    });
    let mut available = Map::new();
    for (i, l) in loadouts.iter().flatten().enumerate() {
        let name = l["name"]
            .as_str()
            .filter(|s| safe_key(s) && !available.contains_key(*s))
            .map_or_else(|| format!("loadout_{}", i + 1), str::to_owned);
        let remaining = entries(&total)
            .map(|(currency, amount)| {
                // An unreported amount spent stays unknown, unless there is
                // nothing to spend.
                let amount = n(amount).unwrap_or(0.);
                let spent = n(&l["currencySpent"][currency]).or((amount == 0.).then_some(0.));
                (
                    currency.clone(),
                    json!(spent.map(|spent| (amount - spent).max(0.))),
                )
            })
            .collect::<Map<_, _>>();
        available.insert(name, Value::Object(remaining));
    }
    let available = (total.is_object() && loadouts.is_some()).then_some(available);
    json!({"currentLoadoutName":string(&v["currentLoadoutName"]),"loadouts":loadouts,"total":total,"availableByLoadout":available})
}
fn tree(v: &Value) -> Value {
    let perk = |p: &Value| {
        if !p.is_object() {
            return Value::Null;
        }
        json!({"level":int(&p["level"]),"unlocked":p["unlocked"].as_bool(),"disabled":p["disabled"].as_bool()})
    };
    json!({"tier":int(&v["tier"]),"maxTokens":int(&v["maxTokens"]),"currentLoadoutName":string(&v["currentLoadoutName"]),"loadouts":objects(&v["loadouts"]).map(|a|a.into_iter().map(|l|json!({"name":string(&l["name"]),"tokensSpent":int(&l["tokensSpent"]),"perks":map_of(&l["perks"],perk)})).collect::<Vec<_>>())})
}
fn tunings(v: &Value) -> Value {
    json!(objects(v).map(|a| {
        a.into_iter()
            .map(|t| json!({"stat":ident(&t["stat"]),"value":num(&t["value"])}))
            .collect::<Vec<_>>()
    }))
}
fn position(v: &Value) -> Option<Value> {
    let a = v.as_array().filter(|a| a.len() == 3)?;
    Some(json!(a.iter().map(int).collect::<Option<Vec<_>>>()?))
}
fn identifiers(v: &Value) -> Option<Vec<&str>> {
    list(v).map(|a| a.into_iter().filter_map(ident).collect())
}
fn official(v: &Value) -> Value {
    if !v.is_object() {
        return Value::Null;
    }
    json!({"id":ident(&v["id"]),"perks":identifiers(&v["perks"])})
}
fn seconds(ms: i64) -> i64 {
    ms.div_euclid(1000).max(0)
}

type Project = fn(&Value, &Context) -> Option<Value>;
struct Cache {
    ocean: bool,
    name: &'static str,
    file: &'static str,
    scope: &'static str,
    sections: &'static [&'static str],
    project: Project,
}
const fn api(name: &'static str, sections: &'static [&'static str], project: Project) -> Cache {
    Cache {
        ocean: false,
        name,
        file: name,
        scope: "member",
        sections,
        project,
    }
}
const fn ocean(name: &'static str, sections: &'static [&'static str], project: Project) -> Cache {
    Cache {
        ocean: true,
        ..api(name, sections, project)
    }
}
static CACHES: [Cache; 29] = [
    api("effects", &["stats"], effects),
    api("currency", &["currencies"], currency),
    Cache {
        scope: "account",
        ..api(
            "community_center",
            &["currencies", "profile_upgrades"],
            |v, c| {
                Some(
                    json!({"rank":ident(&v["rank"]),"gems":num(&v["gems"]),"bitsAvailable":num(own(&v["bitsAvailable"],c.profile))}),
                )
            },
        )
    },
    Cache {
        scope: "account",
        ..api("profiles", &["stats"], |v, c| {
            let get = |k: &str| own(&v[k], c.profile);
            Some(
                json!({"profileType":ident(get("profileType")),"sbLevel":num(get("sbLevel")),"sbLevelProgress":num(get("sbLevelProgress")),"coop":get("coop").as_bool()}),
            )
        })
    },
    api("hotm", &["mining"], |v, _| {
        let rotating = |p: &Value| {
            if !p.is_object() {
                return Value::Null;
            }
            json!({"buff":ident(&p["buff"]),"detectionDate":ident(&p["detectionDate"])})
        };
        Some(merge(
            tree(v),
            json!({"rotatingPerks":map_of(&v["rotatingPerks"],rotating)}),
        ))
    }),
    api("powder", &["mining"], |v, _| Some(balances(v))),
    api("forge", &["mining", "dailies"], forge),
    Cache {
        file: "crystal_data",
        ..api("crystals", &["mining"], |v, _| {
            Some(json!({"crystals":map_of(&v["crystals"],|v|json!(ident(v)))}))
        })
    },
    api("hotf", &["foraging"], |v, _| Some(tree(v))),
    api("whisper", &["foraging"], |v, _| Some(balances(v))),
    Cache {
        file: "attribute_data",
        ..api("attributes", &["hunting"], attributes)
    },
    api("maxwell", &["accessories"], maxwell),
    api(
        "personal_compactor",
        &["accessories", "equipment"],
        |v, _| {
            Some(
                json!({"sackThreshold":map_of(&v["sack_threshold"],|v|v.as_bool().map_or_else(||json!(num(v)),|b|json!(b))),"items":map_of(&v["items"],|m|map_of(m,|v|json!(v.as_bool())))}),
            )
        },
    ),
    api("equipment", &["equipment", "storage", "rift"], |v, _| {
        Some(json!({"slots":slot_map(&v["slots"]),"riftSlots":slot_map(&v["riftSlots"])}))
    }),
    api("loadout", &["equipment", "storage"], loadout),
    api(
        "player_storage",
        &["equipment", "storage", "rift"],
        player_storage,
    ),
    api("sacks", &["equipment", "storage"], sacks),
    api("quiver", &["equipment"], |v, _| {
        Some(json!({"current":ident(&v["current"]),"arrows":map_of(&v["arrows"],|v|json!(num(v)))}))
    }),
    api("museum", &["museum", "storage"], museum),
    api("skill", &["skills"], |v, _| {
        Some(json!({"exp":map_of(&v["exp"],|v|json!(num(v)))}))
    }),
    api("slayer", &["slayers"], |v, _| {
        let boss = |s: &Value| {
            if !s.is_object() {
                return Value::Null;
            }
            json!({"xp":num(&s["xp"]),"meterXp":num(&s["meterXp"])})
        };
        Some(json!({"slayers":map_of(&v["slayers"],boss)}))
    }),
    api("plots", &["garden"], |v, _| {
        let plots = objects(v.get("data").unwrap_or(v)).unwrap_or_default();
        Some(
            json!({"entries":plots.into_iter().map(|p|json!({"id":int(&p["id"]),"name":string(&p["name"]),"pestCount":num(&p["pest"]["pest"]),"pestInaccurate":p["pest"]["inaccurate"].as_bool(),"isGreenhouse":p["isGreenhouse"].as_bool(),"locked":p["locked"].as_bool()})).collect::<Vec<_>>()}),
        )
    }),
    api("trophy_fish", &["fishing"], |v, _| {
        let tiers = |f: &Value| {
            if f.is_object() {
                map_of(f, |v| json!(num(v)))
            } else {
                json!(num(f))
            }
        };
        Some(json!({"data":map_of(&v["data"],tiers)}))
    }),
    Cache {
        scope: "public",
        ..api("election", &["events"], |v, _| {
            let next = time(&v["next_mayor_time"]);
            Some(
                json!({"mayor":official(&v["mayor"]),"minister":official(&v["minister"]),"nextMayorTimeMs":next,"nextMayorAt":next.map(iso)}),
            )
        })
    },
    ocean("chests", &["storage", "equipment"], chests),
    ocean("inventory", &["equipment", "storage", "rift"], inventory),
    ocean("sack_of_sacks", &["equipment", "storage"], |v, _| {
        list(v)?;
        Some(json!({"items":stacks(v,|slot|json!({"slot":slot}))}))
    }),
    ocean(
        "galatea_items",
        &["hunting", "equipment", "foraging"],
        |v, _| {
            let items = &v["toolkitItems"];
            v.is_object().then(
                || json!({"items":list(items).map(|_|stacks(items,|slot|json!({"slot":slot})))}),
            )
        },
    ),
    ocean("minions", &["minions"], |v, _| {
        let entries = objects(v)?
            .into_iter()
            .map(|m| json!({"partId":ident(&m["partId"]),"maxUnlock":int(&m["maxUnlock"])}))
            .collect::<Vec<_>>();
        Some(json!({"entries":entries}))
    }),
];
fn effects(v: &Value, c: &Context) -> Option<Value> {
    let raw = &v["boosterCookieExpireTime"];
    let expiry = time(raw);
    // Zero and negative times are sentinels for no cookie.
    let active = expiry
        .map(|t| t > c.mtime)
        .or_else(|| num(raw).filter(|t| *t <= 0.).map(|_| false));
    let potion = int(&v["godPotionDuration"]).filter(|ms| *ms >= 0);
    Some(
        json!({"boosterCookieActiveAtObservation":active,"boosterCookieExpireTimeMs":expiry,"boosterCookieExpireAt":expiry.map(iso),"boosterCookieRemainingSecondsAtObservation":expiry.map(|t|seconds(t-c.mtime)),"godPotionDurationMs":potion,"godPotionRemainingSecondsAtObservation":potion.map(seconds)}),
    )
}
fn currency(v: &Value, _: &Context) -> Option<Value> {
    let mut out = json!({"purse":num(&v["purse"]),"purseType":ident(&v["purseType"])});
    for k in [
        "personalBank",
        "coopBank",
        "motes",
        "bits",
        "gems",
        "brass",
        "sowdust",
        "northStars",
        "soulflow",
        "kernels",
    ] {
        out[k] = json!(num(&v[k]));
    }
    Some(out)
}
fn forge(v: &Value, _: &Context) -> Option<Value> {
    let mut jobs = entries(v)
        .filter(|(slot, _)| re("^[0-9]{1,3}$", slot))
        .filter_map(|(slot, job)| Some((slot.parse::<u32>().ok()?, job)))
        .collect::<Vec<_>>();
    jobs.sort_by_key(|(slot, _)| *slot);
    Some(
        json!({"entries":jobs.into_iter().map(|(slot,job)|{let expiry=time(&job["expiryTime"]);json!({"slot":slot,"skyBlockId":ident(&job["skyBlockId"]),"expiryTimeMs":expiry,"expiryAt":expiry.map(iso)})}).collect::<Vec<_>>()}),
    )
}
fn attributes(v: &Value, _: &Context) -> Option<Value> {
    let rows = entries(v)
        .filter(|(_, x)| x.is_object())
        .filter_map(|(id, x)| {
            let id = json!(id);
            let id = ident(&id)?;
            let shard = SHARD.captures(id).map(|c| c[1].to_uppercase());
            Some(json!({"id":id,"shardId":shard,"owned":num(&x["owned"]),"syphoned":num(&x["syphoned"]),"rarity":ident(&x["rarity"]),"lastUpdated":time(&x["lastUpdated"])}))
        })
        .collect::<Vec<_>>();
    Some(json!({"entries":rows}))
}
fn maxwell(v: &Value, _: &Context) -> Option<Value> {
    let items = v["accessories"].as_object().map(|o| {
        o.iter()
            .filter(|(family, _)| safe_key(family))
            .filter_map(|(family, stack)| {
                Some(merge(project_stack(stack)?, json!({"family":family})))
            })
            .collect::<Vec<_>>()
    });
    let templates = objects(&v["tuning_templates"]).map(|a| a.into_iter().map(|t|json!({"index":int(&t["index"]),"locked":t["locked"].as_bool(),"tunings":tunings(&t["tunings"])})).collect::<Vec<_>>());
    Some(
        json!({"power":ident(&v["power"]),"accessoryPower":num(&v["accessory_power"]),"unlockedPowers":identifiers(&v["unlocked_power"]),"tunings":tunings(&v["tunings"]),"tuningTemplates":templates,"accessoryCount":items.as_ref().map(Vec::len),"items":items}),
    )
}
fn loadout(v: &Value, _: &Context) -> Option<Value> {
    let mut items = vec![];
    let mut count = |kind: &str| {
        let sets = objects(&v[kind]["slots"])?;
        let mut filled = 0;
        for set in sets {
            let id = int(&set["id"]);
            let found = stacks(
                &set["slots"],
                |slot| json!({"loadoutKind":kind,"setId":id,"slot":slot}),
            );
            filled += usize::from(!found.is_empty());
            items.extend(found);
        }
        Some(filled)
    };
    let (armor, equipment) = (count("armor"), count("equipment"));
    Some(
        json!({"armorCurrentSlot":int(&v["armor"]["currentSlot"]),"equipmentCurrentSlot":int(&v["equipment"]["currentSlot"]),"armorSetCount":armor,"equipmentSetCount":equipment,"items":items}),
    )
}
fn player_storage(v: &Value, _: &Context) -> Option<Value> {
    let groups = [
        ("normal", "enderchest", list(&v["normal"]["enderchests"])),
        ("normal", "backpack", list(&v["normal"]["backpacks"])),
        ("rift", "enderchest", list(&v["rift"])),
    ];
    let (mut items, mut containers) = (vec![], vec![]);
    for (realm, kind, pages) in &groups {
        for page in pages.iter().flatten().filter(|p| p.is_object()) {
            let index = int(&page["index"]);
            let found = stacks(
                &page["items"],
                |slot| json!({"realm":realm,"containerType":kind,"containerIndex":index,"slot":slot}),
            );
            containers.push(json!({"realm":realm,"containerType":kind,"containerIndex":index,"itemCount":found.len(),"lastUpdated":time(&page["lastUpdate"])}));
            items.extend(found);
        }
    }
    let count = |i: usize| groups[i].2.as_ref().map(Vec::len);
    Some(
        json!({"enderchestPageCount":count(0),"backpackCount":count(1),"riftEnderchestPageCount":count(2),"containers":containers,"items":items}),
    )
}
fn sacks(v: &Value, _: &Context) -> Option<Value> {
    let tracked = objects(&v["items"]);
    let owned = list(&v["ownedSacks"]).map(|_| stacks(&v["ownedSacks"], |_| json!({})));
    let rows = tracked.as_ref().map(|a| {
        a.iter()
            .filter_map(|x| {
                let id = ident(&x["id"])?;
                let amount = num(&x["amount"]).filter(|n| *n > 0.)?;
                Some(json!({"id":id,"amount":amount,"lastUpdated":time(&x["lastUpdated"])}))
            })
            .collect::<Vec<_>>()
    });
    Some(
        json!({"totalTrackedItems":tracked.map(|a|a.len()),"nonZeroItemCount":rows.as_ref().map(Vec::len),"entries":rows,"ownedSackCount":owned.as_ref().map(Vec::len),"ownedSacks":owned}),
    )
}
fn museum(v: &Value, _: &Context) -> Option<Value> {
    let (mut items, mut counts, mut listed) = (vec![], Map::new(), Map::new());
    // An entry without an item is listed by the museum but not itemized.
    for (category, all) in entries(&v["categories"])
        .filter(|(k, _)| safe_key(k))
        .take(64)
    {
        let (before, mut total) = (items.len(), 0);
        for (key, entry) in entries(all).filter(|(k, _)| safe_key(k)) {
            total += 1;
            let several = list(&entry["items"]).unwrap_or_default();
            for stack in std::iter::once(&entry["item"]).chain(several) {
                if let Some(item) = project_stack(stack) {
                    items.push(merge(item, json!({"category":category,"museumKey":key})));
                }
            }
        }
        counts.insert(category.clone(), json!(items.len() - before));
        listed.insert(category.clone(), json!(total));
    }
    Some(
        json!({"milestone":int(&v["milestone"]),"categoryCounts":counts,"categoryEntryCounts":listed,"items":items}),
    )
}
fn chests(v: &Value, _: &Context) -> Option<Value> {
    let all = list(v)?;
    let positions = all
        .iter()
        .filter_map(|s| position(&s["pos"]))
        .map(|p| p.to_string())
        .collect::<HashSet<_>>();
    let items = all
        .iter()
        .filter_map(|s| {
            Some(merge(
                project_stack(&s["item_stack"])?,
                json!({"slot":int(&s["slot"]),"pos":position(&s["pos"]),"pos2":position(&s["pos2"])}),
            ))
        })
        .collect::<Vec<_>>();
    Some(
        json!({"totalSlotsObserved":all.len(),"nonEmptyItemCount":items.len(),"chestCount":positions.len(),"items":items}),
    )
}
fn inventory(v: &Value, _: &Context) -> Option<Value> {
    if !v.is_object() {
        return None;
    }
    let mut items = vec![];
    for (key, realm) in [("NORMAL", "normal"), ("RIFT", "rift")] {
        for container in ["inventory", "armour"] {
            let held = &v[key][container];
            // Armour is keyed by its slot name.
            if held.is_object() && !has(held, "id") {
                items.extend(entries(held).filter(|(slot, _)| safe_key(slot)).filter_map(
                    |(slot, stack)| {
                        Some(merge(
                            project_stack(stack)?,
                            json!({"realm":realm,"container":container,"slot":slot}),
                        ))
                    },
                ));
            } else {
                items.extend(stacks(
                    held,
                    |slot| json!({"realm":realm,"container":container,"slot":slot}),
                ));
            }
        }
    }
    Some(json!({"items":items}))
}

/// The one of `names` that names `profile`, in its stored casing.
fn profile_key<'a>(
    names: impl Iterator<Item = &'a String> + Clone,
    profile: &str,
) -> Option<&'a str> {
    if let Some(exact) = names.clone().find(|k| *k == profile) {
        return Some(exact);
    }
    let mut matches = names.filter(|k| PROFILE.is_match(k) && k.eq_ignore_ascii_case(profile));
    matches
        .next()
        .filter(|_| matches.next().is_none())
        .map(String::as_str)
}
fn own<'a>(v: &'a Value, profile: &str) -> &'a Value {
    v.as_object()
        .and_then(|o| profile_key(o.keys(), profile).and_then(|k| o.get(k)))
        .unwrap_or(&Value::Null)
}
/// The configured directory without trailing separators, as `lstat` follows a
/// link that is written with one. Filesystem roots stay as they are.
fn without_trailing_separators(root: &Path) -> Cow<'_, Path> {
    let Some(text) = root.to_str() else {
        return Cow::Owned(root.components().collect());
    };
    let trimmed = text.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() || cfg!(windows) && trimmed.ends_with(':') {
        return Cow::Borrowed(root);
    }
    Cow::Borrowed(Path::new(trimmed))
}
fn real_directory(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.is_symlink())
}
enum Cached {
    Data(Value, i64),
    Missing,
    Rejected,
}
fn read_cache(path: &Path, envelope: &str, now: i64) -> Cached {
    let _span = crate::diagnostics::current_span("client_file_read");
    let read = || -> std::io::Result<Option<(Value, i64)>> {
        if !std::fs::symlink_metadata(path)?.is_file() {
            return Ok(None);
        }
        let mut options = std::fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        #[cfg(windows)]
        {
            // FILE_FLAG_OPEN_REPARSE_POINT opens a link itself, which is then
            // not a regular file.
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(0x0020_0000);
        }
        let file = options.open(path)?;
        let info = file.metadata()?;
        let mtime = info
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .ok()
            .and_then(|d| i64::try_from(d.as_millis()).ok());
        let Some(mtime) = mtime.filter(|t| *t <= now + MAX_FUTURE && now - *t <= MAX_AGE) else {
            return Ok(None);
        };
        if !info.is_file() || info.len() > MAX_BYTES {
            return Ok(None);
        }
        let mut blob = Vec::with_capacity(info.len() as usize + 1);
        file.take(info.len() + 1).read_to_end(&mut blob)?;
        if blob.len() as u64 > info.len() {
            return Ok(None);
        }
        crate::diagnostics::current_count("client_snapshot_bytes", blob.len() as u64);
        Ok(serde_json::from_slice::<Value>(&blob)
            .ok()
            .and_then(|mut v| v.get_mut(envelope).map(Value::take))
            .map(|data| (data, mtime)))
    };
    match read() {
        Ok(Some((data, mtime))) => Cached::Data(data, mtime),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Cached::Missing,
        _ => Cached::Rejected,
    }
}
struct Owner {
    id: String,
    ocean: Option<PathBuf>,
    directories: Vec<String>,
    names: Vec<String>,
}
fn player_name(v: &Value) -> Option<&str> {
    v["name"].as_str().filter(|s| PLAYER.is_match(s))
}
/// Dated cache rows of one owner and profile, reading only files of the
/// requested scope, or the reason code when there are none.
pub fn load(
    root: &Path,
    request: &Request,
) -> Result<std::result::Result<ModCaches, &'static str>> {
    const NO_MATCH: &str = "no_matching_player_and_profile";
    let now = request.now;
    let root = &*without_trailing_separators(root);
    if !real_directory(root) {
        return Ok(Err("mod_cache_directory_unavailable"));
    }
    let api_dir = Some(root.join("skyblockapi")).filter(|p| real_directory(p));
    let ocean_data = Some(root.join("skyocean"))
        .filter(|p| real_directory(p))
        .map(|p| p.join("data"))
        .filter(|p| real_directory(p));
    let read_api = |file: &str| {
        api_dir.as_ref().map_or(Cached::Missing, |dir| {
            read_cache(&dir.join(format!("{file}.json")), "@skyblockapi:data", now)
        })
    };
    let read_players = || match read_api("player_cache") {
        Cached::Data(mut data, _) => data
            .get_mut("players")
            .map(Value::take)
            .unwrap_or(Value::Null),
        _ => Value::Null,
    };
    // Other players of player_cache.json are compared here and never returned.
    let mut players = None;
    let known_uuid = request
        .identity
        .map(|i| i.uuid.clone())
        .or_else(|| uuid(request.player));
    let candidates = match known_uuid.filter(|id| id.len() == 32 && id.is_ascii()) {
        Some(id) => vec![format!(
            "{}-{}-{}-{}-{}",
            &id[..8],
            &id[8..12],
            &id[12..16],
            &id[16..20],
            &id[20..]
        )],
        None => entries(players.insert(read_players()))
            .filter(|(k, v)| {
                DASHED.is_match(k)
                    && player_name(v).is_some_and(|s| s.eq_ignore_ascii_case(request.player))
            })
            .map(|(k, _)| k.clone())
            .collect(),
    };
    let mut reads = HashMap::new();
    if !candidates.is_empty() {
        reads.insert("profiles", read_api("profiles"));
    }
    let mut owners = vec![];
    for id in candidates {
        let mut names: Vec<String> = match reads.get("profiles") {
            Some(Cached::Data(data, _)) => entries(&data[&id]["profileType"])
                .map(|(k, _)| k.clone())
                .filter(|k| PROFILE.is_match(k))
                .collect(),
            _ => vec![],
        };
        let ocean = ocean_data
            .as_ref()
            .map(|p| p.join(&id))
            .filter(|p| real_directory(p));
        let mut directories = ocean
            .as_ref()
            .and_then(|p| std::fs::read_dir(p).ok())
            .into_iter()
            .flatten()
            .flatten()
            .filter(|d| d.file_type().is_ok_and(|t| t.is_dir() && !t.is_symlink()))
            .filter_map(|d| d.file_name().into_string().ok())
            .filter(|s| PROFILE.is_match(s))
            .collect::<Vec<_>>();
        directories.sort();
        for name in &directories {
            if !names.iter().any(|k| k.eq_ignore_ascii_case(name)) {
                names.push(name.clone());
            }
        }
        owners.push(Owner {
            id,
            ocean,
            directories,
            names,
        });
    }
    if owners.len() > 1 {
        owners.retain(|o| !o.names.is_empty());
    }
    let [owner] = owners.as_slice() else {
        return Ok(Err(NO_MATCH));
    };
    let requested = request
        .identity
        .map(|i| i.profile.as_str())
        .or(request.profile);
    if requested.is_none() && owner.names.len() > 1 {
        return Err(AppError::new(
            "PROFILE_REQUIRED",
            "Choose an exact profile name from your collected game data.",
        ));
    }
    let profile = match requested {
        Some(name) => Some(profile_key(owner.names.iter(), name).unwrap_or(name)),
        None => owner.names.first().map(String::as_str),
    };
    let Some(profile) = profile.filter(|p| PROFILE.is_match(p)) else {
        return Ok(Err(NO_MATCH));
    };
    let mut known = owner.names.iter().any(|k| k == profile);
    let ocean_profile = owner
        .ocean
        .as_ref()
        .zip(profile_key(owner.directories.iter(), profile))
        .map(|(dir, name)| dir.join(name))
        .filter(|p| real_directory(p));
    let (mut rows, mut rejected) = (vec![], vec![]);
    for cache in &CACHES {
        if !request.scope.reads(cache, request.section) {
            continue;
        }
        let file = cache.file;
        let read = if cache.ocean {
            let Some(dir) = &ocean_profile else {
                continue;
            };
            read_cache(&dir.join(format!("{file}.json")), "@skyocean:data", now)
        } else {
            reads.remove(file).unwrap_or_else(|| read_api(file))
        };
        let source = if cache.ocean {
            "skyocean"
        } else {
            "skyblockapi"
        };
        let (key, cache_file, source) = (
            format!("{source}:{}", cache.name),
            format!("{source}/{file}.json"),
            format!("{source}_cache"),
        );
        let (data, mtime) = match read {
            Cached::Missing => continue,
            Cached::Rejected => {
                rejected.push(Rejection {
                    key,
                    source,
                    cache_file,
                });
                continue;
            }
            Cached::Data(data, mtime) => (data, mtime),
        };
        let wrapped;
        let value = if cache.ocean || cache.scope == "public" {
            &data
        } else if cache.scope == "account" {
            let value = &data[&owner.id];
            known |= entries(value).any(|(_, m)| {
                m.as_object()
                    .is_some_and(|o| profile_key(o.keys(), profile).is_some())
            });
            value
        } else {
            let value = own(&data[&owner.id], profile);
            known |= !value.is_null();
            if value.is_array() {
                wrapped = json!({"data":value});
                &wrapped
            } else {
                value
            }
        };
        if !cache.ocean && !value.is_object() {
            continue;
        }
        // Live requests only need to know that dated evidence exists.
        let values = if request.live {
            Some(json!({}))
        } else {
            (cache.project)(value, &Context { profile, mtime })
        };
        if let Some(mut values) = values {
            canonical(&mut values);
            rows.push(Row {
                key,
                source,
                cache_file,
                scope: cache.scope,
                mtime,
                values,
            });
        }
    }
    if !known {
        return Ok(Err(NO_MATCH));
    }
    let name = request.identity.and_then(|i| i.name.clone()).or_else(|| {
        let players = players.unwrap_or_else(read_players);
        player_name(&players[&owner.id]).map(str::to_owned)
    });
    Ok(Ok(ModCaches {
        identity: Identity {
            uuid: owner.id.replace('-', ""),
            name,
            profile: profile.to_owned(),
        },
        rows,
        rejected,
    }))
}
/// Field-map input without unknown values, which must not read as API nulls.
pub fn known_values(v: &Value) -> Value {
    match v {
        Value::Array(a) => Value::Array(a.iter().map(known_values).collect()),
        Value::Object(o) => Value::Object(
            o.iter()
                .filter(|(k, v)| {
                    let unlisted = ["enchantments", "upgrades", "gems"].contains(&k.as_str())
                        && v.as_object().is_some_and(Map::is_empty);
                    !v.is_null() && !unlisted
                })
                .map(|(k, v)| (k.clone(), known_values(v)))
                .collect(),
        ),
        _ => v.clone(),
    }
}
