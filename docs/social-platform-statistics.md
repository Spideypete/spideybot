# Social platform statistics setup

The Statistics page supports **Twitch, YouTube and Kick**. Social counters are paid and counted individually per server: **Free: 0**, **Premium: up to 5**, **Pro: up to 10**.

Administrators select a platform, enter a creator/channel username, choose one statistic, and optionally name the counter. Each selected statistic is a separate counter; the same creator can have multiple counters.

## Available statistics

| Platform | Counters |
| --- | --- |
| Twitch | Live status, live viewers |
| YouTube | Subscribers, total views, video count |
| Kick | Followers, live status, live viewers |

Twitch follower totals are not offered yet. Twitch requires a broadcaster-authorised user token with the follower-read permission; app credentials alone cannot retrieve follower totals for arbitrary streamers. This does not prevent Twitch live-status or live-viewer counters.

## Railway credentials

| Platform | Variables | Notes |
| --- | --- | --- |
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | App token supports channel lookup and live status/viewers. |
| YouTube | `YOUTUBE_API_KEY` | Enable YouTube Data API v3; public channel statistics are subject to quota. |
| Kick | `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` | Requires an approved Kick developer application and API access. |

Credentials are configured centrally in Railway Variables. This feature does not yet provide self-service OAuth. Missing credentials or API errors are shown instead of fabricated values. Existing Discord server-stat counter limits and pricing are unchanged. Legacy saved social profiles are retained.

## Adding counters

Open Dashboard → Statistics → Social platform statistics. Choose a platform, enter the username, select a statistic, optionally set a display name, and click **Create social counter**. Refresh counters to retrieve current API values.
