# Changelog

All notable changes to Home Lobby are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

Each release has up to four groups: **Added**, **Changed**, **Fixed** and
**Removed**. Write entries for users, not developers: say what changed in the
app, in one line each. New entries go under `[Unreleased]`; on release, that
heading becomes the version and date.

## [Unreleased]

### Added

- The Stats page now shows everything you've done in one history: what you watched, requested, downloaded, bookmarked, saved and added to your watchlist, across every connected service, with filters by type and service.
- Admins open Stats to a server-wide view with totals by type, service and person, and can pick anyone to see their page the way they see it.
- A Setup section on Stats shows which onboarding steps you've finished or dismissed, which services your account is linked to, and whether you've added an e-reader, a webhook or an authenticator app. Admins get a table of this for everyone.
- Audiobook, comic and podcast downloads are now recorded per person, like ebook downloads already were.
- Author pages show a photo and short biography where Hardcover or Open Library has one, with the books you own first and the rest available to request.
- "Series" in book and audiobook windows opens a page for that series, with what's in your library and what you can request.
- People: search an actor, director, author, narrator or music artist in Discover and they show up in a People row. Their page has a photo and bio where available, then what's in your library first and what you can request. Cast in movie and TV windows, authors, narrators and "More by" all open it.
- Windows stack: opening a person from a movie, or a movie from a person, opens on top, and Back or the X takes you back to where you were.

### Changed

- Stats is now available to everyone, even without a watch-stats service set up.
- Anything that can't be undone, like cancelling a request or deleting a playlist, now takes a second tap to confirm, the same way Seerr does it. Pop-up confirmations are gone.
- Admins can cancel anyone's music or book request until it arrives, and AudioBookRequest requests are now removed there too. Books already sent to Shelfmark, or sent to AudioBookRequest as a manual request, can't be cancelled from Home Lobby.
- The Requests page and request windows show Cancel exactly when the server allows it, including approved and in-progress requests. If a download has already started, it tells you cancelling only removes the request.
- Every title window can now cancel your request, including right after you make it and when opened from the Requests page with View title. Music rows on the Requests page can now be opened too.
- Movie, TV, music and book windows opened from Discover or Search now show what you have already requested and let you cancel it.

### Fixed

- Saving a book works again. It used to fail with "Unknown collect kind", and saved books now show on the Books page Saved tab. Old book bookmarks are moved over automatically.
- Saved tabs on the Books, Audiobooks, Comics and Podcasts pages update as soon as you save something from its window.
- Reporting an issue from a Seerr request now files it against the right title. Comic issue and podcast episode reports now open from the Issues page.
- Long titles and long author lists no longer make saves, requests, issue reports or e-reader sends fail.
- Book request buttons hold their place while the library check runs, so an open menu no longer closes on you.
- Customising Discover is no longer limited to 30 rows.
- Requesting an audiobook someone already asked for in AudioBookRequest keeps their note.
- Home Lobby admins who aren't TrackSeerr admins are no longer offered music cancels that TrackSeerr would refuse.
- Albums and artists under Recently requested now open the right page.
- Cancelling an audiobook that someone had already requested in AudioBookRequest itself only removes it from Home Lobby.
- Cancelling a book request that changes while you cancel it now says so instead of removing it.
- Older approved book requests that may already have been sent for download can no longer be cancelled.
- Cancelling a request now removes it from the Recently requested row on Discover without reloading the page.
- The Request button on albums in an artist's window works wherever you open it from, shows Requested afterwards, and tells you if the request fails.
- When a confirm button is too small to fit "Are you sure?", it now says "Sure?" instead of getting cut off.
- Admins cancelling someone else's pending movie or TV request on the Requests page no longer fails. Ombi no longer lets people delete their own declined requests.
- A request still waiting for approval can be cancelled even when part of the title, or a copy in another quality, is already in the library.
- Request buttons with extra options now keep the second-tap confirm for anything that can't be undone.
- Errors when requesting from an artist page now show a message, and "Request all missing" keeps going past an album that fails.
- The Music page no longer tells someone whose account isn't linked to TrackSeerr to set server settings. It asks them to contact the server admin instead.
- Requesting something that's already been requested now says so, instead of showing a generic error. Quota and permission refusals show the reason too.
- Watch history no longer fails for people with a stream in progress.
- Recommendations stop asking Tautulli about removed library items again and again.
- Books and audiobooks found by searching Discover can be opened and requested again.
- Saved books and saved audiobooks open when clicked.
- The movie Request button switches to requested after you request, so it can't be pressed twice.
- Books with several authors listed together are split into separate authors.
- Request buttons for books, audiobooks and music can't send the same request twice, switch to requested after you request (also when the server says it was already requested), and don't vanish once something is requested.
- Adding an e-reader with a blank label now says what's wrong instead of doing nothing, and the send-to-e-reader form labels work with screen readers.

## [0.1.5] - 2026-12-29

### Added

- The listening history import now also takes YouTube Music history from Google Takeout, using the same file picker as Spotify, with a new guide on getting the export.
- The taste map has a new Timeline view: drag through your history three months at a time and watch old genres come back and current ones fade. Genres and artists shrink and dim by how much you listened in each stretch, the way TrackSeerr does, and older stretches show their own top picks at full brightness instead of going dark.

### Changed

- The taste map's All time view is now called Lifetime. It sizes every genre by how much you've played it, and the time scrubber has moved to Timeline.

### Fixed

- The Account page no longer reloads itself over and over, which made the refresh button flicker and could use up your request allowance so other pages refused to load.
- Reloading the page after hitting the request limit now shows the app instead of a raw error message.

## [0.1.4] - 2026-12-27

### Changed
- The taste map's time scrubber is easier to read: quarterly month labels, a dotted rail with the current month marked, a large month read-out while scrubbing, and room for labels on phones.

## [0.1.3] - 2026-12-27

### Added
- On the All time taste map, a scrubber along the right edge moves through the months: genres and artists grow and fade to show what you listened to in the 12 months ending at each month. Works with touch, mouse and keyboard.

### Changed
- Updated dependencies and CI actions.

## [0.1.2] - 2026-12-27

### Fixed
- Reporting a problem from the Issues page offers the season and episode for TV shows again.
- Book issues reported from a request's window no longer open an unrelated library book.

## [0.1.1] - 2026-12-27

### Added
- Import your Spotify listening history from the ZIP Spotify emails you (Account data or Extended streaming history). It's read on your device and only the list of plays is sent; you can also send the plays to your ListenBrainz. Find it in Account → Music.
- Spotify history guide: how to ask Spotify for your data and import it.

### Changed
- Runs on Node 26 (Node 20 is no longer supported upstream).
- Updated dependencies, CI actions and the container base image.

## [0.1.0] - 2026-12-26

The first release.

### Added
- Sign in with Plex, Jellyfin (password or Quick Connect), Emby, or any OpenID Connect provider such as Authentik, Authelia, Keycloak or Pocket ID. Accounts link only by a verified email.
- Optional authenticator-app codes with recovery codes; admins can require them for admin accounts.
- Discover: one home page with All, Movies, TV, Music, Books and Audiobooks views, Recently Requested, "Because you watched", new comics and podcast episodes, live search, and rows each person can reorder or hide.
- One title window for every integration, with the same tools everywhere: request (with Seerr's request options, season picker and 4K), report an issue, watchlist, copy link and open in the app.
- Requests for movies and TV through Seerr (Overseerr, Jellyseerr) or Ombi, music through TrackSeerr, and ebooks and audiobooks through Shelfmark or AudioBookRequest. Admins pick which app handles each type, with fallback.
- My Requests for every integration, with an admin view of everyone's requests.
- Watchlist: Plex users see and edit their real Plex watchlist; everyone else gets a Home Lobby list. Old Seerr watchlists carry over.
- Ebooks from Calibre-Web, audiobooks and podcasts from Audiobookshelf, comics and manga from Komga or Kavita, and music from Navidrome, all downloadable through Home Lobby.
- Send to Kindle and Kobo by email, with editable e-readers.
- Missing-volume rows for book and audiobook series you have started (needs Shelfmark 1.9 or later).
- Issues page for every integration: each issue shows the real title, cover and season/episode, and opens that title's window. Reported music tracks open their album with the track highlighted; request issues open the request.
- Plex "Report an issue" reports sync into the Issues page every 5 minutes. Admins get a notification for each new one and resolve it in Home Lobby; reporters see their own.
- Notifications when a request is approved, ready or declined, plus personal Discord, Slack or ntfy webhooks and delivery through Apprise and email.
- Guides for getting started, reporting a problem, Kindle, Kobo, audiobook players, comic readers, music apps, authenticator apps and Jellyfin Quick Connect, plus launchpad cards for the Plex, Jellyfin, Emby and Navidrome apps.
- Launchpad with live status lights, announcements, Uptime Kuma incident banners, watch stats from Tautulli or Jellystat, and server upgrade goals.
- Feature switches for everyone or per person, and launchpad links limited to chosen people.
- App name, logo and colour theme editable from the admin panel.
- Forward-auth gate so Home Lobby's sign-in can protect other web apps.
- Hardened single container: non-root, read-only, no Docker socket, no shell commands, signed cookies, CSRF protection, rate limiting and a strict content security policy.
- Production refuses to start with a missing, short or placeholder `SESSION_SECRET`.
- Turning off or resetting an authenticator app signs out that user's other sessions.
- Admins see a warning when OpenID Connect lets anyone register with no allowed groups set.
- Dependabot keeps dependencies, CI actions and the base image up to date.
