export interface DirectoryUser {
  readonly externalId: string;
  readonly username: string;
  readonly email: string | null;
  readonly thumb: string | null;
  readonly source: string;
}

export interface UserDirectoryAdapter {
  readonly source: string;
  listUsers(): Promise<readonly DirectoryUser[]>;
}

export interface UserDirectoryLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface UserDirectoryRegistry {
  register(adapter: UserDirectoryAdapter): void;
  listAdapters(): readonly UserDirectoryAdapter[];
  listUsers(): Promise<DirectoryUser[]>;
}
