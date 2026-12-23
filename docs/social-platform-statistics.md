# Social platform statistics setup

The Statistics page supports **Twitch, YouTube and Kick**. Social counters are paid and counted individually per server: **Free: 0**, **Premium: up to 5**, **Pro: up to 10**. Creating a social counter also creates a Discord voice channel, which is renamed with the latest value every five minutes. The bot needs **Manage Channels** permission.

Administrators select a platform, enter a creator/channel username, choose one statistic, and optionally name the counter. Each selected statistic is a separate counter; the same creator can have multiple counters.

## Available statistics

| Platform | Counters |
| --- | --- |
| Twitch | Followers (with broadcaster/moderator authorisation), live status, live viewers |
| YouTube | Subscribers, total views, video count |
| Kick | Active subscribers, live status, live viewers |

Twitch follower counters can be created like other counters. To populate the follower total, configure TWITCH_USER_ACCESS_TOKEN and TWITCH_USER_ID for a broadcaster-authorised Twitch user token with the moderator:read:followers scope. The token's user must be the broadcaster or a moderator of the tracked channel. One configured token only authorises channels where that account has the required role. App credentials continue to provide live status and live-viewer data for public channels.

## Railway credentials

| Platform | Variables | Notes |
| --- | --- | --- |
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | App token supports channel lookup and live status/viewers. |
| YouTube | `YOUTUBE_API_KEY` | Enable YouTube Data API v3; public channel statistics are subject to quota. |
| Kick | `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` | Requires an approved Kick developer application and API access. The official channel API exposes active subscriber totals; it does not currently expose a follower total. |

Credentials are configured centrally in Railway Variables. This feature does not yet provide self-service OAuth. Missing credentials or API errors are shown instead of fabricated values. Existing Discord server-stat counter limits and pricing are unchanged. Legacy saved social profiles are retained.

## Adding counters

Open Dashboard → Statistics → Social platform statistics. Choose a platform, enter the username, select a statistic, optionally set a display name, and click **Create social counter**. Each new social counter is validated against its provider before a Discord voice channel is created. Refresh counters to retrieve current API values. Kick's official API exposes active subscribers rather than followers, so the Kick counter is labelled **Active subscribers**; it does not use unofficial website endpoints.
