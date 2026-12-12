# Oracle VPS deployment — 2026-10-11

## Installed

The user-selected Oracle VPS runs Ubuntu 24.04.4 on x86-64 with approximately 1 GB RAM and 2 GB swap. Its pre-existing services already use ports 443 and 8443. BlockContext uses loopback ports and OpenAI's supported outbound tunnel; no new public port or firewall rule was added.

- `/opt/blockcontext/app`: compiled application and pinned production dependencies.
- `/opt/blockcontext/runtime`: official Node.js **24.21.0** LTS, verified against the release SHA-256 list.
- `/opt/blockcontext/tunnel`: official OpenAI tunnel-client **0.0.16**, verified against GitHub's published SHA-256 digest.
- `/etc/blockcontext/hypixel.env`: private Hypixel configuration, root-owned `600`.
- `/var/lib/blockcontext/cache.sqlite`: latest-value cache owned by the dedicated `blockcontext` service user.
- `blockcontext.service`: enabled at boot, loopback `127.0.0.1:3008/mcp`, two simultaneous requests, 384 MB hard memory limit and bounded CPU use.
- `blockcontext-tunnel.service`: enabled at boot and verified active/ready using the user-approved 30-day, tunnel-only runtime credential. It runs as a different user, so the tunnel process cannot read BlockContext's Hypixel credential or cache.

The runtime key is restricted to **Tunnels Read + Use** and expires **November 10, 2026**, as shown in Platform. Credentials were saved locally with `600` permissions and transferred to the root-owned private service file over verified SSH. The service explicitly selects JSON logging, with raw payload logging disabled. ChatGPT shows the personal BlockContext plugin as connected. Real overview and paginated accessory follow-up requests passed, with matching live data and cached timestamps. See `TUNNEL-VALIDATION.json`.

The five-second inventory-worker deadline includes module startup on the small VPS. Compressed/decompressed byte bounds, 64 MB worker heap limit and process resource restrictions remain active. A first cold profile check missed armor; focused inventory tests and live bounded decoder checks were run before extending the deadline and discarding the incomplete cache.

## Validation

The final remote result is recorded in [ORACLE-VALIDATION.json](ORACLE-VALIDATION.json). Validation uses the official MCP client through temporary SSH forwarding to the real Oracle service, not a synthetic fixture. Nine section follow-ups and a repeated overview reused the same retrieval timestamp and reported a fresh cache result. A further overview after restarting the service confirmed persistent cache reuse. The latest 0.6.1 release has 42 installed application/data/documentation files matching the tested build; temporary deployment/credential copies were removed.

The five inventory tests also passed directly on Oracle under its service CPU/memory limits. No public MCP endpoint or ChatGPT connection is claimed by an SSH-only check.

## Private OpenAI tunnel setup

1. Open [Platform tunnel settings](https://platform.openai.com/settings/organization/tunnels) in your personal Platform organization. Create a tunnel named **BlockContext**, associate the intended ChatGPT account/workspace, and retain its tunnel ID.
2. Create a **runtime** API key for a principal with **Tunnels Read + Use**. Use [runtime key settings](https://platform.openai.com/settings/organization/api-keys). An admin key is unnecessary for the daemon.
3. Fill the ignored local `/home/chasem/Projects/BlockContext/.env.tunnel` with `CONTROL_PLANE_TUNNEL_ID` and `CONTROL_PLANE_API_KEY`. The optional organization ID can stay blank unless required for organization selection. Never paste keys into chat.
4. The assistant can use `deploy/configure-tunnel.py` to transfer the private file over verified SSH, run the official tunnel client's checks, and enable the tunnel service only after validation. Failed diagnostics remain in a private host file.
5. Verify `blockcontext-tunnel.service` is running **and** its loopback readiness endpoint `http://127.0.0.1:3009/readyz` reports ready. A running process by itself is insufficient.
6. While the tunnel is running, add/select the personal custom MCP connection in ChatGPT. Verify discovery of all four BlockContext tools and an actual profile question and section follow-up. Account/workspace association and tunnel access must match.

The helper accepts `--host`, `--identity` (the existing SSH private-key path), and an optional `--env` private-file path. It never passes a runtime API key in process arguments or logs. SSH host-key checking stays enabled.

OpenAI describes the access and permission model in [Secure MCP Tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). This private development route is separate from any future public plugin publication. A future public private endpoint would need its own HTTPS/OAuth integration.

## Replace the Hypixel development key

The current key expires **October 13, 2026 at 12:45:46 Adelaide time** (user-supplied timestamp, interpreted as UTC+10:30). Its verified budget is **300 requests per five minutes**. Configure approved Personal-application access for ongoing operation; the development key is temporary.

Updating the local `.env` does not automatically change the VPS. After editing privately, transfer the new configuration through verified SSH, retain root-owned `600` permissions at `/etc/blockcontext/hypixel.env`, and restart `blockcontext.service`. Keep the absolute cache path and concurrency setting in the deployed configuration. The known-expiry guard prevents authenticated requests after the configured deadline.

## Operations

Health checks inspect service availability without polling player profiles. Player snapshots refresh only when a tool request requires it. No background player poll or reminder job was installed. Version 0.6.1 uses profile namespace v9, auction namespace v7 and Bazaar namespace v5. Obsolete profile rows are removed during migration; market snapshots are retained. Bundles include fixtures recursively and their MIT license. The tunnel starts the backend through Wants/After dependencies and remains running during backend updates; its readiness and a cached tool call were verified after a backend restart. Source-only rollback copies are retained at `/opt/blockcontext/previous-0.1.0`, `/opt/blockcontext/previous-0.2.0` and `/opt/blockcontext/previous-0.3.0`; they contain no credentials or player-cache data.

Use system service status and loopback health/readiness checks for troubleshooting. Keep credential-bearing environment files, decoder/raw profile data and private tunnel diagnostics out of Git, public reports and chat. Normal logs contain startup/service information rather than raw player or credential dumps.

The operational checkout remains local at `/home/chasem/Projects/BlockContext`. A separately audited public source subset is published at https://github.com/SpinGiantCRM/BlockContext. Private configuration, tunnel identifiers, operational evidence and player cache files were excluded. Each public installation uses its own infrastructure and registered Hypixel access.

## Personal application submitted

The BlockContext Personal application was submitted on October 11, 2026 at 14:12:58 Adelaide time with the public source repository URL and self-hosting model. The portal reports review pending and a quota of 300 requests per five minutes. A bounded test of the issued key returned HTTP 403. The new configuration is saved privately in local `.env.hypixel-pending` and root-owned `600` `/etc/blockcontext/hypixel-pending.env`; it is not active. Do not replace the working development credential until approval and a successful direct access check. The development-key expiry guard remains in place.

## Operational diagnostics, 11 October 2026

The private 0.4.0 runtime now includes opt-in operational diagnostics (revision 1). All 75 tests pass locally and on Oracle with 384 MiB / one CPU limits; the final diagnostic categorization passed three focused Oracle checks. The public v0.4.0 release remains unchanged. No cache namespace, key, quota, tunnel or listening address changed.

`/etc/systemd/system/blockcontext.service.d/20-diagnostics.conf` enables `BLOCKCONTEXT_LOG_PATH=/var/log/blockcontext/usage.jsonl` and adds that directory to writable paths. Ownership is blockcontext: directory 0700, files 0600. Daily / 1 MiB rotation retains 13 archives, approximately 14 MiB / up to 14 days. `sudo /usr/local/bin/blockcontext-report --hours 24` reads private measurements. See [LOGGING.md](LOGGING.md) for fields, exclusions and retention.

Source-only rollback is `/opt/blockcontext/previous-0.4.0-before-logging`. Restore its runtime files and remove the diagnostic drop-in, then reload systemd and restart only the backend to disable the patch. Persistent caches, credential files and tunnel stay in place. The deployment manifest now covers 41 application files.

## Real-use feedback update: 0.5.1

Auction listings expose exact Wither blade scroll sets and pet level, XP, underlying rarity, held item and skin. New exact scroll-set and pet-level filters retain unknown variant coverage. Pets and Catacombs/classes use pinned MIT NEU XP data. Modern armor/equipment loadouts are decoded in bounded workers, personal and shared bank balances are separate, and fieldCoverage explains missing storage and progression data. The private runtime still collects only allowlisted operational logging.

All 84 tests passed locally and on Oracle under the 384 MiB/100% CPU limits; 31 relevant tests passed after the final coverage refinements. Public portability CI passed on Linux, Windows and macOS. Actual live MCP checks recovered 24 wardrobe items and four equipment-loadout items for Strawberry, converted seven pet levels, returned Catacombs level 16 and recognised Watermelon personal bank availability. Backpacks and Strawberry bank fields remain unexposed. Both new auction filters were called through the installed ChatGPT connection after tool refresh. See FEEDBACK-VALIDATION.json for evidence.

Source-only rollback including the prior logging patch is `/opt/blockcontext/previous-0.4.0-with-logging`. Restore its runtime files and keep the diagnostic drop-in, credentials, cache directory and tunnel in place. The current public self-hosted release is v0.6.1; archives exclude all private operations records, cache data, credentials and deployment identifiers.

The 0.5.1 reliability patch was verified with 92 tests, live retry recovery and a consistent 46/46-page auction scan. Source-only rollback: `/opt/blockcontext/previous-0.5.0`. Logging revision 3 adds bounded retry/recovery/failure counts and distinguishes upstream response-body timeouts.

## Cookie and potion effects: 0.6.0

Stats now expose API-reported cookie activity and bounded active/paused potion effect snapshots. Unknown data is not inferred from empty effects. Dedicated God Potion status and remaining-time fields remain unknown. Saved duration ticks are not converted into a wall-clock expiry. Details support existing pagination; overview returns up to ten effects from each list.

All 99 tests passed locally, in Linux/Windows/macOS CI and on Oracle under its resource limits. Live installed MCP checks returned the new fields. All 42 deployment files match the manifest; both health endpoints return HTTP 200. Logging audit found no credential, identity or query leaks. Source-only rollback is `/opt/blockcontext/previous-0.5.1`.

Strawberry bank investigation: both profile endpoints omit the shared banking object and member personal bank field. The user confirms both in-game sharing settings enabled. Watermelon personal bank is returned using the same key. No specific cause or unavailable-balance value has been inferred. Huntaxe investigation is pending a saved post-absorption snapshot; its absence from exposed inventory is not proof of ownership or universal API support.

## Explicit Huntaxe coverage: 0.6.1

The equipment section now returns `huntaxeStoredWeapon` as unavailable with a null weapon and `no_verified_public_api_field`, plus matching fieldCoverage. The same result applies to missing, empty and unverified toolkit objects; no weapon ownership or empty-slot claim is inferred. 100 tests passed locally and on the resource-limited Oracle host. Source-only rollback is `/opt/blockcontext/previous-0.6.0`. Profile cache is v9; auction and Bazaar namespaces remain unchanged.

After the user switched lobbies following absorption, a changed raw inventory snapshot exposed Nex Titanum (`NEX_TITANUM`) in carried slot 0 and Silva Dominus in the Ender Chest. Neither item had an absorbed-weapon attribute, and `member.foraging.hunting_toolkit` was still `{}`. Both bank fields remained omitted. The user confirms the absorbed weapon is a Fabled Hyper Cleaver; this is user-reported context and is not stored as API equipment.

Coflnet reference code (SkyPlayerState commit 3628ae74d99e5a857b74ecbe642b5158a495cf8d, Services/Listener/WeaponInHuntaxeListener.cs) obtains `WeaponInHuntaxe` from a mod-collected chest/menu event, not a Hypixel public profile field. No third-party extraction service or mod collection was added.
