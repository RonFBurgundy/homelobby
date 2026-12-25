export class TrackseerrForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackseerrForbiddenError';
  }
}

export class TrackseerrHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'TrackseerrHttpError';
    this.status = status;
  }
}

export const TRACKSEERR_UNLINKED_MESSAGE = 'Music features need a linked Plex account';

/** Thrown before any upstream call when a user without a Plex identity hits a per-user TrackSeerr action. */
export class TrackseerrUnlinkedError extends TrackseerrHttpError {
  constructor() {
    super(409, TRACKSEERR_UNLINKED_MESSAGE);
    this.name = 'TrackseerrUnlinkedError';
  }
}

export class TrackseerrAuthRequiredError extends TrackseerrHttpError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'TrackseerrAuthRequiredError';
  }
}

export const TRACKSEERR_UNKNOWN_USER_DETAIL = 'Unknown user in X-Api-User';

/** The signed-in user has never signed in to TrackSeerr, so no account exists yet. */
export class TrackseerrAccountMissingError extends TrackseerrAuthRequiredError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = 'TrackseerrAccountMissingError';
  }
}

/** Only the internal secret is configured, so no admin API key is available to create accounts. */
export class TrackseerrProvisioningUnavailableError extends Error {
  constructor() {
    super('TrackSeerr API key not configured; cannot create accounts');
    this.name = 'TrackseerrProvisioningUnavailableError';
  }
}
