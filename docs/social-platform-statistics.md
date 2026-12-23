# Social platform statistics setup

The Statistics page currently supports three platforms: **Twitch, YouTube and Kick**. Each server can add multiple channels, refresh their statistics, and remove profiles. Values are retrieved from the platforms' APIs; failed requests and missing credentials are shown as clear status messages rather than fabricated numbers.

## Railway environment variables

Set credentials in Railway service Variables, not in Discord messages, source files, or the dashboard.

| Platform | Variables | Notes |
| --- | --- | --- |
| Twitch | `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` | App token supports channel lookup and live status/viewers. |
| Twitch follower total | `TWITCH_USER_ACCESS_TOKEN`, `TWITCH_USER_ID` | Optional. Follower totals require the broadcaster's authorised user token with `moderator:read:followers`; the configured user ID must match that broadcaster. |
| YouTube | `YOUTUBE_API_KEY` | Enable YouTube Data API v3 in Google Cloud. Public channel subscriber count, views and video count are returned. Subscriber counts may be rounded by YouTube. |
| Kick | `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` | Requires a Kick developer application and API access. Returns channel followers and live status/viewers where available. |

## Important limitations

- Credentials are configured centrally through Railway Variables. This feature does not yet provide a self-service OAuth connection flow for these platforms.
- Twitch live status and viewer count can be read with an app token. Follower totals require the broadcaster's authorised user token and the required scope.
- YouTube public channel statistics require a valid API key and available YouTube Data API quota.
- Kick data availability depends on the developer application's API access and current rate limits.
- Social platform statistics are separate from existing Discord live-channel counters and do not change Free/Premium/Pro counter limits or pricing.
- Previously saved profiles for other platforms are retained in storage, but only Twitch, YouTube and Kick can be newly added through the current dashboard.

## Adding profiles

Open a server's Dashboard → Statistics → Social platform statistics. Select Twitch, YouTube or Kick, enter the channel/account handle, and choose **Add social profile**. Use **Refresh all** to request fresh provider values. Profiles with missing credentials or permissions display the provider/setup error instead of a made-up metric.
