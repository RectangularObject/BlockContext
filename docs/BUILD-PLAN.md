# BlockContext build plan — refreshed 2026-10-11

## Objective

Connect ChatGPT to direct, normalized Hypixel SkyBlock data so a player can ask useful progression questions about any accessible profile, starting with Z3L0R / Strawberry. Keep the backend general-purpose for SkyBlock players; the named player is a test case. Conclave support is optional later work and is not a prerequisite.

## Architecture

ChatGPT → read-only MCP tools → profile service → request-driven latest-value cache → fixed Mojang/Hypixel adapters.

No backend language model, SkyAssist crawler, generic API proxy, gameplay action, background player refresh, or player-history database is required. No raw arbitrary upstream URL or API endpoint is accepted as a tool parameter.

## Milestone 1 — local foundation

Implemented:

- Pinned TypeScript MCP server/client SDK v2 dependencies and strict compilation.
- Synthetic fixtures explicitly distinguished from real profile data.
- Persistent latest-only SQLite cache, shared in-flight fetches, stale metadata, failure cooldowns and bounded storage.
- Direct Hypixel profile adapter and Minecraft identity resolver, with private backend-only API key usage.
- Profile overview and paginated section tools with read-only annotations and structured output schemas.
- Bounded inventory decoding isolated from the request thread.
- Loopback Streamable HTTP, health endpoint and an actual MCP-client smoke tool.
- Functional tests for transport, cache, normalization, rate limits, decoder bounds, and local HTTP controls.

## Milestone 2 — live profile validation

Completed with the user's private development key. The real Strawberry profile, current inventory/minion field shapes, 300-request quota, and zero-network cached follow-ups were verified. See the validation record. The original verification steps were:

1. Verify key acceptance with one bounded profile request.
2. Verify real Strawberry profile selection and coverage. The fixture UUID must never be treated as a real profile ID.
3. Inspect current returned field shapes and adjust the normalizer based on real responses, preserving unknown/disabled fields.
4. Verify actual inventory decoding, profile currencies, pets, slayers and dungeon mappings.
5. Confirm a repeated overview and detail query use the same cached snapshot.
6. Record only sanitized results/coverage and request counts; never record credentials or raw response dumps in Git.
7. Characterize headers, assigned quota and any conditional-request support. Do not assume a free change probe exists or that HTTP validators are supported.

## Milestone 3 — connect ChatGPT

The user selected their Oracle VPS. Deploy the loopback MCP service and official OpenAI Secure MCP Tunnel client with separate service users, restricted credential files and resource limits. Associate the tunnel's personal Platform organization with the intended ChatGPT account/workspace, and grant runtime access through Tunnels Read + Use. This managed private tunnel provides the selected access boundary. It is now ready and representative real ChatGPT overview/section calls are verified; see `TUNNEL-VALIDATION.json`.

If a public private endpoint is introduced later, use standards-compliant OAuth with protected-resource discovery, PKCE, intended-audience/scope checks and compatible client registration; do not invent a bespoke OAuth implementation or assume ChatGPT provides a field for a static bearer token.

Do not expose the current unauthenticated loopback prototype to the Internet. Update host/origin guards for the actual endpoint when adding the selected deployment/authentication layer.

Install the personal custom MCP plugin, verify tool discovery, and test in a new ChatGPT conversation:

> Check Z3L0R's Strawberry profile. Identify progression bottlenecks and explain which conclusions are limited by missing or stale data.

Then test follow-up section requests, ambiguity, unavailable API data, throttling and recovery. Real end-to-end ChatGPT verification is required before calling this milestone complete. Personal testing is distinct from any later public-directory submission.

## Milestone 4 — expand only after the live flow works

Version 0.2.0 is deployed: exact-ID accessory duplicate/location checks, selected power/tuning, fractional skill progress and current catalog maxima, item categories/rarities, Ender Chest/vault/wardrobe decoding and sack pagination. The live modern item upgrade field is corrected. Tool follow-ups, both profiles and backend restart persistence passed through the connected plugin.

Version 0.3.0 implements accessory upgrade-family/alias rules and calculated magical power, Farming/Taming/Runecrafting caps, shared Garden progression and timestamped Bazaar depth/NPC quotes. Foraging personal unlock gates remain unknown when the API cannot establish them. Version 0.4.0 adds backpack container context, player-specific Greenhouse mutation progress, and active BIN listing quotes with complete/partial auction scan coverage. Full owned-item variant valuation and live Greenhouse growth remain unsupported. Add domain-specific progression facts and tested calculations where needed. ChatGPT's general game knowledge should not be presented as a verified current mechanic or price.

Keep profile overview/section tools; a separate market quote tool avoids making a profile read fetch prices and has a much shorter freshness policy. The public release model is a free self-hosted package. Each operator supplies their own infrastructure, Hypixel application and credentials. Standard stdio and Streamable HTTP support MCP clients independently of OpenAI; the existing Oracle instance/tunnel stay private. Optional UI, public repository publication, monetization and Conclave support are separate milestones.

## Current upstream requirements

Hypixel requires registered applications for authenticated endpoint projects. Its policy last updated September 30, 2026 allows Personal applications for non-monetized public projects. Production is required for monetization, team management or requesting increased limits; default limits are the same and Production approval does not automatically increase them. Development keys are for testing, not ongoing service operation.

Continuous player polling for histories/session tracking and API proxy services for third-party developers remain prohibited. The service must use caching and clearly state its lack of Hypixel affiliation. Inactive applications can be disabled under the portal's current inactivity rules; do not add player-polling jobs simply to keep a key alive.

## Sources reviewed

- [Hypixel API policy](https://developer.hypixel.net/policies/)
- [Hypixel API reference](https://api.hypixel.net/)
- [ChatGPT custom MCP setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- [Plugin connection testing](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- [OpenAI Secure MCP Tunnels](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
- [OAuth integration](https://developers.openai.com/plugins/build/auth)
- [Official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

The signed-in account's custom MCP setup form was inspected on October 11, 2026. Account eligibility was confirmed. The personal BlockContext MCP plugin was subsequently created and connected, with live profile and accessory follow-up validation.
