# Validation — 2026-10-11

## Local checks

- Strict TypeScript compilation and all **32 tests pass** on deployment runtime Node.js 24.21.0. Earlier local checks also passed on Node.js 26.11.1.
- Official MCP v2 client initializes over actual loopback HTTP, discovers both tools and receives their structured outputs.
- Cache tests cover persistence, singleflight, snapshot age from upstream retrieval, expiry crossed during refresh, failure cooldowns and latest-value replacement.
- Profile tests cover selection/ambiguity, unknown versus zero, current skill resource tables including Hunting, current crafted-generator field mapping and detail pagination.
- Real gzipped NBT is decoded in bounded workers. Corrupt encoding, compressed/decompressed size bounds and inherited parent launch flags/credentials are covered.
- HTTP tests cover host/origin rejection, body bounds, malformed JSON and allowed methods.
- Upstream tests cover private key isolation, removal of co-op records/transactions, remaining-budget reserve, shared 429 cooldown, configurable 300-request local budget and known development-key expiry.
- Production dependency audit reports **zero known vulnerabilities** at validation time. No dependency changes since the full clean audit.
- `.env`, `.env.tunnel` and cache files are ignored by Git. Private local credential files have `600` permissions.

## Real Hypixel validation

The supplied development key was accepted. Authenticated responses report **300 requests per five minutes**. Its user-provided expiry is October 13, 2026 at 12:45:46, interpreted in the client's Adelaide timezone (UTC+10:30).

The official MCP client received Z3L0R's real Strawberry profile on October 11, 2026 at 12:48:58 Adelaide. The selected profile UUID is `ab05a2ddfd6044c596b8e84f03d91f13`; it is distinct from the synthetic fixture UUID.

- Live armor: 4 items; equipment: 4 items; carried inventory: 27 items; accessory bag: 38 items.
- Pets: 7; collections: 52; crafted generator unlocks: 43.
- Skills, accessories and minions remain partially covered because custom skill caps, current effective magical power and placed minions are outside the verified data contract.
- Nine section follow-ups and a repeated overview made **zero further network requests** after the initial snapshot.
- The bounded investigation used three authenticated profile requests: first check, field/decoder diagnosis, corrected validation. Subsequent VPS validation is recorded separately.
- Profile responses did not supply ETag/Last-Modified on the observed request; no assumption of a free conditional change probe is made.
- Normal live startup was independently verified with the official MCP client.

Sanitized evidence is in [LIVE-VALIDATION.json](LIVE-VALIDATION.json). Credentials and raw response dumps are excluded.

## Oracle verification

- The enabled Oracle service returned the real Strawberry profile through the official MCP client, including 4 armor items, 4 equipment items, 27 carried items, 38 accessories, and 43 crafted generators.
- Nine section requests and a repeated overview reused the same fresh snapshot. An additional overview after a service restart proved cache persistence on the deployed host.
- All 15 deployed application files match the tested local build. Credential files are root-owned `600`, the cache directory is owned by the dedicated service user with `700`, and the listener is loopback-only.
- Five focused inventory tests passed directly on Oracle under service resource limits. The initial armor miss prompted a bounded live decoder check, a five-second startup-inclusive worker deadline and removal of the incomplete cache.
- Oracle checks used three authenticated profile fetches: first check, bounded decoder diagnosis, corrected validation. Section/restart follow-ups reused cached data.
- Temporary deployment bundles and private key copies were removed on both hosts. The intended local and service credential files remain protected.

See [ORACLE-VALIDATION.json](ORACLE-VALIDATION.json) and [the deployment runbook](ORACLE-DEPLOYMENT.md).

## OpenAI tunnel and ChatGPT verification

- A BlockContext tunnel was created in the personal Platform organization and associated with the intended ChatGPT workspace.
- The user approved a **30-day** runtime key with only **Tunnels Read + Use**. Platform lists it active/restricted, expiring **November 10, 2026**. The key was stored privately and transferred through verified SSH, never displayed in chat.
- Official tunnel-client checks passed. After setting the required explicit JSON log format, the Oracle tunnel daemon is enabled at boot, active/running, reports `ready` at `/readyz`, and showed zero automatic restarts after correction.
- ChatGPT lists the personal BlockContext plugin as connected. A real overview question returned the correct live Strawberry UUID, level 48, four armor and four equipment items, and 43 crafted generator unlocks.
- A real `accessories` section follow-up returned the correct first five accessories, total 38, `hasMore: true`, a fresh cache and the same retrieval time. These names/counts match the actual Oracle cached snapshot.
- ChatGPT preserved the coverage caveats and did not confuse highest recorded magical power with current calculated power.

Sanitized proof is in [TUNNEL-VALIDATION.json](TUNNEL-VALIDATION.json). The [live test conversation](https://chatgpt.com/c/6acaf735-dcbc-83ec-8e7d-50770ac21683) remains available in the user's account.

## Later work

- Broader ChatGPT recovery/negative-prompt evaluation and player-specific fixtures.
- Other bags, full Foraging unlock inference, live Greenhouse growth and full owned-item auction valuation remain later features. Backpacks, Greenhouse mutation progress and active BIN listing quotes were added in 0.4.0. Ender Chest, vault, wardrobe and sacks were added in 0.2.0; accessory calculations, supported custom caps, Garden and Bazaar/NPC quotes were added in 0.3.0.

Live profile validation is complete. ChatGPT connection and representative live calls are verified. The current Hypixel credential remains a temporary development key; the project is not claimed to be production-ready.

## Version 0.2.0 refinement

- 39 tests pass on the deployed Node 24.21.0 runtime; production dependency audit reports zero vulnerabilities. Added cases cover cumulative skill progress, malformed tables, exact-ID accessory diagnostics, upgraded rarity versus catalog base rarity, storage pagination, catalog credential isolation, explicit expiry timezone and modern item stars.
- Actual connected BlockContext tools returned Strawberry's 68 Ender Chest items, an empty vault, six sack counters and unavailable wardrobe. Late pagination returned the final three Ender Chest items and retained storage warnings. The first overview, two details and Watermelon reused one timestamp.
- Foraging is read from the current resource table (maximum 57); player-specific caps remain unknown. Highest recorded MP stays separate from unknown current MP. Nine carried items could not be classified; the identified accessory count does not claim complete coverage.
- Boots, leggings and chestplate now report the current `upgrade_level: 1`. The legacy dungeon field remains a fallback.
- All 17 application files match the release manifest. Both services are active/enabled. Changing the tunnel's dependency from Requires to Wants keeps it running during backend updates; restart persistence and a real connected overview were verified after that change.
- Sanitized evidence is in [REFINEMENT-VALIDATION.json](REFINEMENT-VALIDATION.json).

Research used the [official API documentation](https://api.hypixel.net/), live skills/items resources and bounded live profile responses. Existing official-wiki links now redirect to Hypixel's [July 2026 closure announcement](https://hypixel.net/threads/end-of-the-official-hypixel-wiki-july-2026.6112020/); they were not treated as a current mechanics reference.

## Version 0.3.0 domain expansion

- 54 tests pass on Node 24.21.0, including duplicate/upgrade/alias accessory suppression, Hegemony/Abicase/Prism bonuses, missing and ambiguous data, personal cap gates, Garden incremental thresholds and official crop aliases, separate Garden timestamps, Bazaar asks/bids and quantity depth, bounded stale prices, minimized rank requests and real MCP calls to all three tools. The production dependency audit reports zero vulnerabilities.
- Oracle discovery exposes three read-only tools and the Garden section. All 24 application/data files match the release manifest. The bundled MIT notice and pinned data source metadata are included. A source-only 0.2.0 rollback copy is retained.
- The real Strawberry snapshot calculates **199 MP**, suppressing Intimidation Talisman and Potion Affinity Talisman because higher tiers are in the bag. The API historical maximum remains **187** and is reported separately. The calculated total has not been independently read from the in-game stat display.
- Farming/Taming caps are 50 for this snapshot; rank metadata establishes Runecrafting cap 25. Foraging level below 50 can be established; personal unlocks above the guaranteed minimum remain unknown, with current catalog maximum 57.
- Strawberry Garden is level 1, XP 10/70 toward level 2, with one unlocked plot. Wheat counter 73 yields milestone 1 and seven more Wheat to milestone 2. Composter values are saved fields, not forecasts.
- Fresh WHEAT quantity-64 quotes pass with full visible depth, NPC values and gross-fee warnings; a follow-up reuses the exact market timestamp. Both player profiles and section follow-ups reuse the profile snapshot. Dynamic prices are evidence at retrieval time, not enduring promises.

Sanitized evidence is in [DOMAIN-VALIDATION.json](DOMAIN-VALIDATION.json). Current mechanics were checked against official API responses/docs and pinned MIT game-data tables; no code was copied from AGPL calculators.

- Refreshed the personal ChatGPT plugin tool schema and tested accessories, skills, Garden and `skyblock_market_quote` in the existing live conversation. ChatGPT reported the calculated 199 versus historical 187 MP, supported caps and unknown Foraging gates, Garden/Wheat progress, complete quantity-64 gross market quotes and distinct timestamps. All caveats were preserved. Profile and Garden timestamps survived an Oracle backend restart and the tunnel remained ready.

## Version 0.4.0 portability and expansion

- 72 tests pass with zero production dependency vulnerabilities. The self-hosted archive and a fresh public checkout both install and pass the full check independently. Standard stdio and Streamable HTTP clients discover four read-only tools.
- 13 new feature tests pass directly on the constrained Oracle host. All 35 installed files match the deployment manifest. A restart retains the profile retrieval timestamp and cached equipment; the tunnel stays ready.
- Actual gzip NBT tests cover backpack origins, corruption, missing/empty data, size/container bounds and pagination. Greenhouse tests cover unknown/empty/malformed lists, pending analysis, shared-Garden failures and co-op member isolation. Positive live data is unavailable on the current two profiles.
- A complete live auction scan covers 47 pages and 46,032 auction records in 28.5 seconds on Oracle. A filtered follow-up reuses the cache. Fixture tests prevent partial/changed/corrupt scans from claiming global lowest prices, and distinguish item stacks and variants.
- The refreshed private ChatGPT plugin successfully uses equipment, Garden and auction tools. It reports missing backpack/mutation data as unknown and distinguishes BIN asking prices from completed sales/owned-item values.
- The public self-hosted repository excludes private operational configuration and data. Other users use their own infrastructure and Hypixel access. The Personal application is submitted and pending review; its issued key is stored privately but is not active because its access test returned HTTP 403.

See [the 0.4.0 validation record](EXPANSION-VALIDATION.json).

Final v0.4.0 portability CI: all 72 tests pass on Linux, Windows and macOS at commit `a07387ae950b839053a90d05bb9b255d35358381` ([run](https://github.com/SpinGiantCRM/BlockContext/actions/runs/38109612122)). The published [self-hosted release](https://github.com/SpinGiantCRM/BlockContext/releases/tag/v0.4.0) asset was downloaded anonymously and its SHA-256 matched `345d4e9b0509e8654f3e25966f54a8c780a44eb9d68ba5efd61a79169371f486`.
