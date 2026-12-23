# Social platform statistics setup

The Statistics page now supports adding official-platform profiles for Twitch, YouTube, Reddit, Instagram, TikTok, X and Kick. Each server can store up to 20 profiles. The dashboard calls the provider API on refresh and displays only metrics returned by that provider. API failures and permission gaps are displayed as status messages; previously verified values are retained and marked as needing attention.

## Railway environment variables

Set credentials in Railway's service Variables, not in Discord messages, source files, or the dashboard.

| Platform | Variables | Notes |
| --- | --- | --- |
| YouTube | `YOUTUBE_API_KEY` | Google Cloud project with YouTube Data API v3 enabled. Public channel subscriber count, views and video count are returned. Subscriber counts are rounded by YouTube. |
| Reddit | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT` | Optional for the public JSON lookup; OAuth credentials are preferred for API access and rate limits. |
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | App token supports channel lookup and live status/viewers. |
| Twitch follower total | `TWITCH_USER_ACCESS_TOKEN`, `TWITCH_USER_ID` | Optional. Must be the broadcaster's user token with `moderator:read:followers`; `TWITCH_USER_ID` must be that broadcaster's Twitch user ID. A general app token cannot read the follower total. |
| Instagram | `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_BUSINESS_ACCOUNT_ID` | Requires an eligible Instagram Professional account connected to Meta and the required Instagram Graph API permissions. |
| TikTok | `TIKTOK_ACCESS_TOKEN` | Requires an authorised TikTok account and the Display API `user.info.stats` permission. |
| X | `X_BEARER_TOKEN` | Requires an X developer project with API access to user lookup and public metrics. |
| Kick | `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` | Requires a Kick developer application and API access. |

## Important limitations

- OAuth tokens must be valid and have the required scopes. This first implementation accepts provider credentials through Railway Variables; it does not yet provide a self-service OAuth consent screen or token refresh workflow.
- Twitch follower totals are only returned when the configured user token belongs to the broadcaster and has the required scope. Otherwise live status and viewer count can still be shown.
- Instagram metrics require a Professional account with the relevant Meta permissions; arbitrary personal profiles are not supported.
- TikTok metrics require the user to authorise the app and grant the statistics scope.
- X and Kick access depends on the developer application's current API entitlements and rate limits.
- Social profile statistics are separate from the existing Discord live-channel counters and do not change Free/Premium/Pro counter limits or pricing.

## Adding profiles

Open a server's Dashboard → Statistics → Social platform statistics. Select a platform, enter the channel/account handle or subreddit name, and choose **Add social profile**. Use **Refresh all** to request fresh provider values. A profile with missing credentials or permissions will show the exact provider/setup error instead of a fabricated metric.
